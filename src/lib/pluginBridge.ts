import type {
  ApiProfile,
  AppSettings,
  CharacterCard,
  ChatMessage,
  ChatSession,
  LorebookEntry,
  RegexScript,
  Worldbook,
} from '../types/tavern';
import { scanLorebook } from './lorebook';
import { streamChatCompletion, fetchAvailableModels } from './llmClient';
import { substituteMacros, type MacroContext } from './macros';
import type { ExtensionPromptInjection } from './promptBuilder';
import { stripThoughtTags } from './unspokenThoughts';

export interface STMessage {
  name: string;
  is_user: boolean;
  is_system: boolean;
  mes: string;
  swipes?: string[];
  send_date?: string;
  swipe_id?: number;
  extra?: Record<string, unknown>;
  __ptMsgId?: string;
}

export interface STWorldInfoEntry {
  world?: string;
  comment?: string;
  content?: string;
  order?: number;
  position?: number;
  depth?: number;
}

export interface STBaiBaiBookHostApi {
  openBook: (page?: string) => void;
  closeBook: () => void;
  toggleBook: () => void;
  isOpen: () => boolean;
  getSettings?: () => {
    autoSummaryEnabled?: boolean;
    vector?: { enabled?: boolean };
    excludedChars?: string[];
  };
  getEngineState?: () => {
    running?: boolean;
    task?: string;
    lastError?: string;
  };
  getDerivedMeta?: () => {
    hasLeaf?: boolean;
    leaves?: Array<{ msgIndex: number; text: string }>;
    pendingFloors?: number[];
    latestStoryTime?: string;
    rev?: number;
  };
  recomputeDerived?: () => void;
  refreshInjection?: () => void;
}

export interface BuiltinPluginDescriptor {
  id: string;
  name: string;
  version: string;
  author: string;
  summary: string;
  tags: string[];
}

export const BUILTIN_PLUGINS: BuiltinPluginDescriptor[] = [
  {
    id: 'st-baibai-book',
    name: '柏宝书 · 长期记忆引擎',
    version: '1.3.7',
    author: '柏柏',
    summary:
      '自动摘要与多层压缩森林、故事时间线锚点、物品/场景/NPC/生活档案与认知隔离台账、自定义变量树以及浏览器本地向量记忆召回。',
    tags: ['长期记忆', '自动摘要', '状态台账', '向量召回'],
  },
  {
    id: 'pt-story-inspiration',
    name: '灵感推演',
    version: '4.21.5',
    author: 'Catty (Galaxy Tool 移植)',
    summary:
      '包含「剧情灵感」与「我怎么回」三路推演、单条微调与直接发送，支持跟随主模型或独立第二 API 及省量/均衡/质量三档预算。',
    tags: ['剧情灵感', '我怎么回', '独立API', '三档预算'],
  },
  {
    id: 'pt-unspoken-thoughts',
    name: '未说出口的想法',
    version: '6.10.0',
    author: 'strawberrykitty (Pocket Tavern 移植)',
    summary:
      '为角色与玩家自动生成并收纳「未说出口的内心想法」，支持按回复版本切换与重骰想法、我的消息想法、角色档案与 6 步构建助手以及想法日志导入导出。',
    tags: ['内心独白', '多版本重骰', '我的想法', '想法日志'],
  },
];

export interface PluginHostCallbacks {
  onCommitChat: (chat: ChatSession, switchActive?: boolean) => Promise<void>;
  onCommitSettings: (extensionSettings: Record<string, unknown>) => Promise<void>;
  onShowToast: (message: string) => void;
  onAppendInput: (text: string) => boolean;
  onReloadChatView: () => void;
}

interface HostState {
  cards: CharacterCard[];
  activeCard: CharacterCard | null;
  activeChat: ChatSession | null;
  worldbooks: Worldbook[];
  settings: AppSettings;
  activeApi: ApiProfile | null;
  callbacks: PluginHostCallbacks | null;
}

const hostState: HostState = {
  cards: [],
  activeCard: null,
  activeChat: null,
  worldbooks: [],
  settings: {
    userName: '旅人',
    userPersona: '',
    proxyAccessPassword: '',
    activeApiId: '',
    apiProfiles: [],
    activePresetId: '',
    presets: [],
    globalVariables: {},
    extensionSettings: {},
  },
  activeApi: null,
  callbacks: null,
};

export const ST_EVENT_TYPES = {
  CHAT_CHANGED: 'chat_id_changed',
  USER_MESSAGE_RENDERED: 'user_message_rendered',
  CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
  MESSAGE_SENT: 'message_sent',
  GENERATION_STARTED: 'generation_started',
  GENERATION_ENDED: 'generation_ended',
  MESSAGE_SWIPED: 'message_swiped',
  MESSAGE_DELETED: 'message_deleted',
  MESSAGE_EDITED: 'message_edited',
  MESSAGE_UPDATED: 'message_updated',
} as const;

type EventHandler = (...args: unknown[]) => void;
const eventListeners = new Map<string, Set<EventHandler>>();

export const stEventSource = {
  on(event: string, handler: EventHandler) {
    if (!event) return;
    let set = eventListeners.get(event);
    if (!set) {
      set = new Set();
      eventListeners.set(event, set);
    }
    set.add(handler);
  },
  off(event: string, handler: EventHandler) {
    eventListeners.get(event)?.delete(handler);
  },
  async emit(event: string, ...args: unknown[]) {
    const set = eventListeners.get(event);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        await fn(...args);
      } catch (e) {
        console.error(`[PluginBridge] 事件回调异常 (${event}):`, e);
      }
    }
  },
};

const extensionPromptStore = new Map<string, ExtensionPromptInjection>();
const extensionPromptsRaw: Record<string, Record<string, unknown>> = {};

let stChatBuffer: STMessage[] = [];
let stChatMetadataBuffer: Record<string, unknown> = {};
let stExtensionSettingsBuffer: Record<string, unknown> = {};
let activeTargetChatSnapshot: ChatSession | null = null;
let lastSyncedChatId = '';
let lastSyncedCharId = '';
let carryoverPending = false;

let metadataSaveTimer: ReturnType<typeof setTimeout> | null = null;
let settingsSaveTimer: ReturnType<typeof setTimeout> | null = null;

function deepClone<T>(v: T): T {
  if (v === undefined || v === null) return v;
  try {
    return JSON.parse(JSON.stringify(v)) as T;
  } catch {
    return v;
  }
}

function getActiveSwipeContent(m: ChatMessage): string {
  if (Array.isArray(m.swipes) && m.swipes.length > 0) {
    const idx = Math.min(Math.max(0, m.swipeId || 0), m.swipes.length - 1);
    return m.swipes[idx] ?? m.content ?? '';
  }
  return m.content ?? '';
}

function toSTMessage(m: ChatMessage, userName: string, cardName: string): STMessage {
  const activeText = stripThoughtTags(getActiveSwipeContent(m));
  const swipes =
    Array.isArray(m.swipes) && m.swipes.length > 0
      ? m.swipes.map((s) => stripThoughtTags(s))
      : [activeText];
  const stMsg: STMessage = {
    name: m.name || (m.role === 'user' ? userName : cardName),
    is_user: m.role === 'user',
    is_system: Boolean(m.isHidden),
    mes: activeText,
    swipes,
    send_date: new Date(m.timestamp || Date.now()).toISOString(),
    swipe_id: m.swipeId ?? 0,
    extra: m.extra ? deepClone(m.extra) : {},
  };
  Object.defineProperty(stMsg, '__ptMsgId', {
    value: m.id,
    enumerable: false,
    configurable: true,
    writable: true,
  });
  return stMsg;
}

function fromSTMessages(stMessages: STMessage[], baseMessages: ChatMessage[], cardName: string): ChatMessage[] {
  const byId = new Map(baseMessages.map((m) => [m.id, m]));
  return stMessages.map((sm) => {
    const existing = sm.__ptMsgId ? byId.get(sm.__ptMsgId) : undefined;
    const swipes = Array.isArray(sm.swipes) && sm.swipes.length > 0 ? [...sm.swipes] : [sm.mes ?? ''];
    const swipeId = typeof sm.swipe_id === 'number' ? Math.max(0, Math.min(swipes.length - 1, sm.swipe_id)) : 0;
    const content = swipes[swipeId] ?? sm.mes ?? '';
    const isNativeSystem = Boolean(sm.is_system && sm.extra?.type);
    const role: ChatMessage['role'] = sm.is_user
      ? 'user'
      : isNativeSystem
        ? 'system'
        : existing?.role || 'assistant';

    if (existing) {
      return {
        ...existing,
        name: sm.name || existing.name,
        role,
        content,
        swipes,
        swipeId,
        isHidden: Boolean(sm.is_system),
        extra: sm.extra ? deepClone(sm.extra) : undefined,
      };
    }

    return {
      id: crypto.randomUUID(),
      role,
      name: sm.name || (sm.is_user ? hostState.settings.userName : cardName),
      content,
      swipes,
      swipeId,
      timestamp: Date.now(),
      isHidden: Boolean(sm.is_system),
      extra: sm.extra ? deepClone(sm.extra) : undefined,
    };
  });
}

function getLatestMvuStat(messages: ChatMessage[]): Record<string, unknown> | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.mvuData?.stat_data) return messages[i].mvuData!.stat_data;
  }
  return undefined;
}

function buildMacroCtx(): MacroContext {
  const chat = activeTargetChatSnapshot ?? hostState.activeChat;
  const msgs = chat?.messages ?? [];
  let lastUserMessage = '';
  let lastCharMessage = '';
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (!lastUserMessage && msgs[i].role === 'user') lastUserMessage = getActiveSwipeContent(msgs[i]);
    if (!lastCharMessage && msgs[i].role === 'assistant') lastCharMessage = getActiveSwipeContent(msgs[i]);
    if (lastUserMessage && lastCharMessage) break;
  }
  return {
    userName: hostState.settings.userName || '旅人',
    charName: hostState.activeCard?.name || '角色',
    userPersona: hostState.settings.userPersona || '',
    lastUserMessage,
    lastCharMessage,
    chatVariables: { ...(chat?.chatVariables ?? {}) },
    globalVariables: { ...(hostState.settings.globalVariables ?? {}) },
    mvuStatData: getLatestMvuStat(msgs),
  };
}

function resolveTaggedLoreEntries(): Array<LorebookEntry & { __world?: string }> {
  const card = hostState.activeCard;
  const chat = activeTargetChatSnapshot ?? hostState.activeChat;
  const out: Array<LorebookEntry & { __world?: string }> = [];
  if (card?.character_book?.entries) {
    const worldName = card.character_book.name || card.name || '角色世界书';
    for (const e of card.character_book.entries) {
      out.push({ ...e, __world: worldName });
    }
  }
  const attachedIds = chat?.attachedWorldbookIds ?? card?.attachedWorldbookIds ?? [];
  for (const wb of hostState.worldbooks) {
    if (attachedIds.includes(wb.id)) {
      for (const e of wb.entries || []) {
        out.push({ ...e, __world: wb.name });
      }
    }
  }
  return out;
}

function mapPlacementToStPosition(entry: LorebookEntry): number {
  const extPos = entry.extensions?.position;
  if (typeof extPos === 'number') return extPos;
  if (entry.position === 'before_char' || entry.position === 0) return 0;
  if (entry.position === 'after_char' || entry.position === 1) return 1;
  if (entry.position === 'at_depth' || entry.position === 4) return 4;
  return 1;
}

async function fetchWithProxyFallback(
  targetUrl: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }
): Promise<Response> {
  try {
    return await fetch(targetUrl, init);
  } catch (err) {
    if (init.signal?.aborted) throw err;
    const proxyHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (hostState.settings.proxyAccessPassword) {
      proxyHeaders['x-access-password'] = hostState.settings.proxyAccessPassword;
    }
    let parsedBody: unknown = undefined;
    if (typeof init.body === 'string' && init.body.length > 0) {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = init.body;
      }
    }
    return fetch('/.netlify/functions/proxy', {
      method: 'POST',
      headers: proxyHeaders,
      body: JSON.stringify({
        targetUrl,
        method: init.method || 'POST',
        headers: init.headers || {},
        body: parsedBody,
      }),
      signal: init.signal,
    });
  }
}

async function readOpenAiSse(resp: Response): Promise<string> {
  const reader = resp.body?.getReader();
  if (!reader) {
    const json = await resp.json().catch(() => null);
    return (
      json?.choices?.[0]?.message?.content ??
      json?.choices?.[0]?.text ??
      json?.content ??
      ''
    ).trim();
  }
  const decoder = new TextDecoder();
  let buf = '';
  let out = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || !line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        const json = JSON.parse(payload);
        if (json?.error) {
          throw new Error(json.error.message || '副 API 返回错误');
        }
        const delta =
          json?.choices?.[0]?.delta?.content ??
          json?.choices?.[0]?.message?.content ??
          json?.choices?.[0]?.text;
        if (typeof delta === 'string') out += delta;
      } catch (e) {
        if (e instanceof Error && e.message && !e.message.includes('JSON')) throw e;
      }
    }
  }
  return out.trim();
}

function normalizeChannelEndpoint(baseUrl: string): string {
  const u = baseUrl.trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(u)) return u;
  if (/\/v1$/i.test(u)) return `${u}/chat/completions`;
  if (/^https?:\/\/[^/?#]+$/i.test(u)) return `${u}/v1/chat/completions`;
  return `${u}/chat/completions`;
}

async function commitChatToHost(switchActive = false): Promise<void> {
  const target = activeTargetChatSnapshot ?? hostState.activeChat;
  if (!target || !hostState.callbacks) return;
  const cardName = hostState.activeCard?.name || '角色';
  const nextMessages = fromSTMessages(stChatBuffer, target.messages, cardName);
  const nextChat: ChatSession = {
    ...target,
    messages: nextMessages,
    chatMetadata: deepClone(stChatMetadataBuffer),
    updatedAt: Date.now(),
  };
  activeTargetChatSnapshot = nextChat;
  // 刷新 stChatBuffer 中的 __ptMsgId，保证新增消息也有稳定 id
  stChatBuffer.forEach((sm, idx) => {
    if (nextMessages[idx]) {
      Object.defineProperty(sm, '__ptMsgId', {
        value: nextMessages[idx].id,
        enumerable: false,
        configurable: true,
        writable: true,
      });
    }
  });
  await hostState.callbacks.onCommitChat(nextChat, switchActive);
}

function createSTContextObject() {
  return {
    ptIsPocketTavern: true,
    get chat() {
      return stChatBuffer;
    },
    get chatMetadata() {
      return stChatMetadataBuffer;
    },
    get extensionSettings() {
      return stExtensionSettingsBuffer;
    },
    get extensionPrompts() {
      return extensionPromptsRaw;
    },
    get name1() {
      return hostState.settings.userName || '旅人';
    },
    get name2() {
      return hostState.activeCard?.name || '角色';
    },
    get characters() {
      return hostState.cards.map((c) => ({
        name: c.name,
        avatar: c.id,
        description: c.description,
        personality: c.personality,
        scenario: c.scenario,
      }));
    },
    get characterId() {
      if (!hostState.activeCard) return undefined;
      const idx = hostState.cards.findIndex((c) => c.id === hostState.activeCard?.id);
      return idx >= 0 ? idx : undefined;
    },
    groupId: undefined as string | undefined,
    get maxContext() {
      return hostState.activeApi?.contextLimit || 60000;
    },
    getCurrentChatId() {
      return (activeTargetChatSnapshot ?? hostState.activeChat)?.id || '';
    },
    getRequestHeaders() {
      return { 'Content-Type': 'application/json' };
    },
    async saveChat() {
      await commitChatToHost(false);
    },
    async saveMetadata() {
      await commitChatToHost(false);
    },
    saveMetadataDebounced() {
      if (metadataSaveTimer) clearTimeout(metadataSaveTimer);
      metadataSaveTimer = setTimeout(() => {
        metadataSaveTimer = null;
        void commitChatToHost(false);
      }, 250);
    },
    saveSettingsDebounced() {
      if (settingsSaveTimer) clearTimeout(settingsSaveTimer);
      settingsSaveTimer = setTimeout(() => {
        settingsSaveTimer = null;
        void hostState.callbacks?.onCommitSettings(deepClone(stExtensionSettingsBuffer));
      }, 250);
    },
    async reloadCurrentChat() {
      const wasCarryover = carryoverPending;
      carryoverPending = false;
      await commitChatToHost(wasCarryover);
      if (wasCarryover) {
        await stEventSource.emit(ST_EVENT_TYPES.CHAT_CHANGED, (activeTargetChatSnapshot ?? hostState.activeChat)?.id || '');
      }
      hostState.callbacks?.onReloadChatView();
    },
    eventSource: stEventSource,
    eventTypes: ST_EVENT_TYPES,
    setExtensionPrompt(
      key: string,
      value: string,
      _position: number,
      depth: number,
      _scan?: boolean,
      role?: number
    ) {
      const mappedRole: 'system' | 'user' | 'assistant' =
        role === 1 ? 'user' : role === 2 ? 'assistant' : 'system';
      if (!value || !value.trim()) {
        extensionPromptStore.delete(key);
        delete extensionPromptsRaw[key];
      } else {
        extensionPromptStore.set(key, {
          key,
          content: value,
          depth: Number.isFinite(depth) ? depth : 0,
          role: mappedRole,
          order: key.includes('history') ? 8800 : key.includes('vector') ? 8900 : 9100,
        });
        extensionPromptsRaw[key] = { value, position: _position, depth, role };
      }
    },
    async executeSlashCommandsWithOptions(command: string) {
      const raw = String(command || '').trim();
      if (!raw) return '';
      const segments = raw.split(/\s*\|\s*/);
      let changed = false;

      for (const seg of segments) {
        const hideMatch = seg.match(/^\/(hide|unhide)\s+(\d+)(?:-(\d+))?/i);
        if (hideMatch) {
          const isHide = hideMatch[1].toLowerCase() === 'hide';
          const start = Number(hideMatch[2]);
          const end = hideMatch[3] !== undefined ? Number(hideMatch[3]) : start;
          for (let i = Math.max(0, start); i <= Math.min(stChatBuffer.length - 1, end); i++) {
            if (stChatBuffer[i]) {
              stChatBuffer[i].is_system = isHide;
              changed = true;
            }
          }
          continue;
        }

        const sendAsMatch = seg.match(/^\/sendas\s+(?:name=(?:"([^"]*)"|'([^']*)'|(\S+))\s+)?([\s\S]*)$/i);
        if (sendAsMatch) {
          const sender = (sendAsMatch[1] ?? sendAsMatch[2] ?? sendAsMatch[3] ?? '系统').trim();
          const body = (sendAsMatch[4] ?? '').replace(/\{\{newline\}\}/gi, '\n').trim();
          if (body) {
            stChatBuffer.push({
              name: sender,
              is_user: false,
              is_system: false,
              mes: body,
              swipes: [body],
              swipe_id: 0,
              send_date: new Date().toISOString(),
              extra: {},
            });
            changed = true;
          }
          continue;
        }

        const sysMatch = seg.match(/^\/sys\s+([\s\S]*)$/i);
        if (sysMatch) {
          hostState.callbacks?.onShowToast(sysMatch[1].trim());
        }
      }

      if (changed) {
        await commitChatToHost(false);
      }
      return '';
    },
    substituteParams(content: string) {
      return substituteMacros(content || '', buildMacroCtx());
    },
    getWorldInfoNames() {
      const names = new Set<string>();
      const card = hostState.activeCard;
      const chat = activeTargetChatSnapshot ?? hostState.activeChat;
      if (card?.character_book?.entries?.length) {
        names.add(card.character_book.name || card.name || '角色世界书');
      }
      const attachedIds = chat?.attachedWorldbookIds ?? card?.attachedWorldbookIds ?? [];
      for (const wb of hostState.worldbooks) {
        if (attachedIds.includes(wb.id)) names.add(wb.name);
      }
      return [...names];
    },
    async getWorldInfoPrompt(chatTexts: string[]) {
      const entries = resolveTaggedLoreEntries();
      const result = scanLorebook(entries, chatTexts.join('\n'), buildMacroCtx());
      const byDepth = new Map<string, { depth: number; role: number; entries: string[] }>();
      for (const item of result.atDepth) {
        const roleNum = item.role === 'user' ? 1 : item.role === 'assistant' ? 2 : 0;
        const k = `${item.depth}:${roleNum}`;
        const bucket = byDepth.get(k) ?? { depth: item.depth, role: roleNum, entries: [] };
        bucket.entries.push(item.content);
        byDepth.set(k, bucket);
      }
      return {
        worldInfoBefore: result.beforeChar.join('\n\n'),
        worldInfoAfter: result.afterChar.join('\n\n'),
        worldInfoDepth: [...byDepth.values()],
      };
    },
    async ptCheckWorldInfo(chatTexts: string[]) {
      const entries = resolveTaggedLoreEntries();
      const macroCtx = buildMacroCtx();
      const result = scanLorebook(entries, chatTexts.join('\n'), macroCtx);
      const activated = new Set<STWorldInfoEntry>();
      for (const raw of result.rawActivated ?? []) {
        const content = substituteMacros(raw.content || '', macroCtx).trim();
        if (!content) continue;
        activated.add({
          world: (raw as LorebookEntry & { __world?: string }).__world || '',
          comment: raw.comment || '',
          content,
          order: raw.insertion_order ?? 100,
          position: mapPlacementToStPosition(raw),
          depth: typeof raw.extensions?.depth === 'number' ? raw.extensions.depth : 4,
        });
      }
      return { allActivatedEntries: activated };
    },
    async generateRaw(params: {
      prompt: Array<{ role: string; content: string }> | string;
      responseLength?: number | null;
      systemPrompt?: string;
    }) {
      const api = hostState.activeApi;
      if (!api || !api.apiKey.trim() || !api.baseUrl.trim() || !api.model.trim()) {
        throw new Error('当前未配置主对话接口，请先在设置中配置并选择一个可用接口');
      }
      const promptMsgs: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];
      if (params.systemPrompt?.trim()) {
        promptMsgs.push({ role: 'system', content: params.systemPrompt.trim() });
      }
      if (typeof params.prompt === 'string') {
        promptMsgs.push({ role: 'user', content: params.prompt });
      } else if (Array.isArray(params.prompt)) {
        for (const m of params.prompt) {
          const role = m.role === 'assistant' ? 'assistant' : m.role === 'system' ? 'system' : 'user';
          promptMsgs.push({ role, content: String(m.content ?? '') });
        }
      }
      const safeMaxTokens = Math.max(api.maxTokens || 4096, 4096);
      const profile: ApiProfile = {
        ...api,
        stream: false,
        maxTokens: params.responseLength ? Math.min(safeMaxTokens, params.responseLength) : safeMaxTokens,
      };
      return await new Promise<string>((resolve, reject) => {
        streamChatCompletion(profile, promptMsgs, hostState.settings.proxyAccessPassword, {
          onToken: () => {},
          onDone: (text) => resolve(text),
          onError: (err) => reject(err),
        });
      });
    },
    async ptChannelCompletion(
      channel: {
        url: string;
        key: string;
        model: string;
        temperature: number;
        maxTokens: number;
        timeoutSec: number;
        stream: boolean;
        excludeParams: string[];
        reasoningEffort: string;
      },
      messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
      signal?: AbortSignal
    ) {
      const endpoint = normalizeChannelEndpoint(channel.url);
      const body: Record<string, unknown> = {
        model: channel.model,
        messages,
        temperature: channel.temperature ?? 1.0,
        max_tokens: channel.maxTokens ?? 8192,
        stream: Boolean(channel.stream),
      };
      if (channel.reasoningEffort?.trim()) {
        body.reasoning_effort = channel.reasoningEffort.trim();
      }
      for (const p of channel.excludeParams ?? []) {
        const k = p.trim();
        if (k) delete body[k];
      }
      const resp = await fetchWithProxyFallback(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${channel.key || ''}`,
        },
        body: JSON.stringify(body),
        signal,
      });
      if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        throw new Error(`副 API 请求失败 (${resp.status}): ${text.slice(0, 300)}`);
      }
      if (channel.stream) {
        const content = await readOpenAiSse(resp);
        if (!content) throw new Error('副 API 返回空内容');
        return content;
      }
      const data = await resp.json();
      if (data?.error) throw new Error(data.error.message || '副 API 返回错误');
      const content = (
        data?.choices?.[0]?.message?.content ??
        data?.choices?.[0]?.text ??
        data?.content ??
        ''
      ).trim();
      if (!content) throw new Error('副 API 返回空内容');
      return content;
    },
    async ptFetchModels(channel: { url: string; key: string; timeoutSec?: number }) {
      const profile: ApiProfile = {
        id: 'bbs-temp',
        name: 'temp',
        kind: 'openai-chat',
        baseUrl: channel.url,
        apiKey: channel.key,
        model: 'temp',
        useProxy: false,
        stream: false,
        temperature: 1,
        topP: 1,
        maxTokens: 2048,
        contextLimit: 32000,
        geminiDisableSafety: false,
      };
      try {
        return await fetchAvailableModels(profile, hostState.settings.proxyAccessPassword);
      } catch {
        return await fetchAvailableModels(
          { ...profile, useProxy: true },
          hostState.settings.proxyAccessPassword
        );
      }
    },
    ptProxyFetch: fetchWithProxyFallback,
    ptToast(message: string, _type: 'info' | 'success' | 'warning' | 'error') {
      hostState.callbacks?.onShowToast(message);
    },
    ptAppendChatInput(text: string) {
      return hostState.callbacks?.onAppendInput(text) ?? false;
    },
    async ptDoNewChat() {
      const card = hostState.activeCard;
      if (!card) throw new Error('当前无可用角色卡');
      const greeting = card.first_mes?.trim();
      const firstMsg: ChatMessage[] = greeting
        ? [
            {
              id: crypto.randomUUID(),
              role: 'assistant',
              name: card.name,
              content: greeting,
              swipes: [greeting, ...(card.alternate_greetings || []).filter(Boolean)],
              swipeId: 0,
              timestamp: Date.now(),
            },
          ]
        : [];
      const now = Date.now();
      const newChat: ChatSession = {
        id: crypto.randomUUID(),
        cardId: card.id,
        title: `继承对话 ${new Date(now).toLocaleString('zh-CN', {
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })}`,
        messages: firstMsg,
        chatVariables: {},
        attachedWorldbookIds: card.attachedWorldbookIds ? [...card.attachedWorldbookIds] : [],
        chatMetadata: {},
        createdAt: now,
        updatedAt: now,
      };
      carryoverPending = true;
      activeTargetChatSnapshot = newChat;
      stChatBuffer = newChat.messages.map((m) =>
        toSTMessage(m, hostState.settings.userName || '旅人', card.name)
      );
      stChatMetadataBuffer = {};
      lastSyncedChatId = newChat.id;
    },
  };
}

const stContextSingleton = createSTContextObject();

export function ensureSillyTavernGlobal(): void {
  const win = window as unknown as { SillyTavern?: { getContext: () => unknown } };
  if (!win.SillyTavern) {
    win.SillyTavern = {
      getContext: () => stContextSingleton,
    };
  }
}

export function syncPluginHostState(next: HostState): void {
  ensureSillyTavernGlobal();
  hostState.cards = next.cards;
  hostState.activeCard = next.activeCard;
  hostState.activeChat = next.activeChat;
  hostState.worldbooks = next.worldbooks;
  hostState.settings = next.settings;
  hostState.activeApi = next.activeApi;
  hostState.callbacks = next.callbacks;

  if (carryoverPending) return;

  // 仅在 extensionSettings 引用真正由外部重载时才同步（避免打断插件内部写缓冲）
  if (next.settings.extensionSettings && typeof next.settings.extensionSettings === 'object') {
    const incoming = next.settings.extensionSettings;
    for (const key of Object.keys(incoming)) {
      if (
        !(key in stExtensionSettingsBuffer) ||
        key === 'pt_story_inspiration' ||
        key === 'pt_unspoken_thoughts'
      ) {
        stExtensionSettingsBuffer[key] = deepClone(incoming[key]);
      }
    }
  }

  const nextChatId = next.activeChat?.id || '';
  const nextCardId = next.activeCard?.id || '';
  const chatChanged = nextChatId !== lastSyncedChatId || nextCardId !== lastSyncedCharId;

  activeTargetChatSnapshot = next.activeChat;
  const userName = next.settings.userName || '旅人';
  const cardName = next.activeCard?.name || '角色';

  stChatBuffer = (next.activeChat?.messages ?? []).map((m) => toSTMessage(m, userName, cardName));
  stChatMetadataBuffer = next.activeChat?.chatMetadata
    ? deepClone(next.activeChat.chatMetadata)
    : {};

  if (chatChanged) {
    lastSyncedChatId = nextChatId;
    lastSyncedCharId = nextCardId;
    void stEventSource.emit(ST_EVENT_TYPES.CHAT_CHANGED, nextChatId);
  }
}

export function getExtensionPrompts(): ExtensionPromptInjection[] {
  return [...extensionPromptStore.values()];
}

export function getExtensionRegexScripts(): RegexScript[] {
  const raw = stExtensionSettingsBuffer.regex;
  if (!Array.isArray(raw)) return [];
  const out: RegexScript[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.findRegex !== 'string') continue;
    out.push({
      id: String(r.id ?? crypto.randomUUID()),
      scriptName: String(r.scriptName ?? '扩展正则'),
      findRegex: r.findRegex,
      replaceString: String(r.replaceString ?? ''),
      trimStrings: Array.isArray(r.trimStrings) ? (r.trimStrings as string[]) : [],
      placement: Array.isArray(r.placement) ? (r.placement as number[]) : [1, 2],
      disabled: Boolean(r.disabled),
      markdownOnly: Boolean(r.markdownOnly),
      promptOnly: Boolean(r.promptOnly),
      runOnEdit: Boolean(r.runOnEdit),
      substituteRegex: typeof r.substituteRegex === 'number' ? r.substituteRegex : 0,
      minDepth: typeof r.minDepth === 'number' ? r.minDepth : null,
      maxDepth: typeof r.maxDepth === 'number' ? r.maxDepth : null,
    });
  }
  return out;
}

export async function runGenerationInterceptors(
  type: 'normal' | 'regenerate' | 'swipe' | 'continue'
): Promise<boolean> {
  const g = globalThis as unknown as {
    bbs_generateInterceptor?: (
      chat: unknown,
      contextSize: number,
      abort: (immediately: boolean) => void,
      type?: string
    ) => Promise<void>;
  };
  if (typeof g.bbs_generateInterceptor !== 'function') return false;
  let aborted = false;
  await g.bbs_generateInterceptor(
    stChatBuffer,
    hostState.activeApi?.contextLimit || 60000,
    (immediately: boolean) => {
      if (immediately) aborted = true;
    },
    type
  );
  return aborted;
}

export function getBaibaiBookHostApi(): STBaiBaiBookHostApi | null {
  return (
    (globalThis as unknown as { STBaiBaiBookHost?: STBaiBaiBookHostApi }).STBaiBaiBookHost ?? null
  );
}

let pluginLoadPromise: Promise<void> | null = null;
export function loadBuiltinPlugins(): Promise<void> {
  if (pluginLoadPromise) return pluginLoadPromise;
  ensureSillyTavernGlobal();
  pluginLoadPromise = (async () => {
    try {
      const url = new URL('/plugins/baibai-book/index.js', window.location.origin).href;
      await import(/* @vite-ignore */ url);
    } catch (e) {
      console.error('[PluginBridge] 加载柏宝书插件失败:', e);
    }
  })();
  return pluginLoadPromise;
}
