import type {
  ApiProfile,
  AppSettings,
  CharacterCard,
  ChatMessage,
  ChatSession,
  LorebookEntry,
  PresetProfile,
  Worldbook,
} from '../types/tavern';
import { fetchAvailableModels, streamChatCompletion } from './llmClient';
import { substituteMacros, type MacroContext } from './macros';

export type InspirationMode = 'plot' | 'reply';
export type InspirationLang = 'zh' | 'en';
export type TokenBudgetMode = 'saver' | 'balanced' | 'quality';
export type BackgroundApiMode = 'follow' | 'custom';
export type ApiProviderId = 'openai' | 'gemini' | 'anthropic' | 'deepseek' | 'xai' | 'custom';

export interface ApiProviderProfile {
  apiBaseUrl: string;
  apiKey: string;
  apiModel: string;
}

export interface InspirationSettings {
  lang: InspirationLang;
  apiMode: BackgroundApiMode;
  apiProvider: ApiProviderId;
  apiBaseUrl: string;
  apiKey: string;
  apiModel: string;
  apiTimeoutSeconds: number;
  apiProfiles: Record<ApiProviderId, ApiProviderProfile>;
  tokenMode: TokenBudgetMode;
}

export interface InspirationItem {
  id: string;
  title: string;
  body: string;
  routeKind: string;
  loading?: boolean;
  error?: string;
}

export interface ChatInspirationStore {
  version: 1;
  lastMode: InspirationMode;
  plot: InspirationItem[];
  reply: InspirationItem[];
  guidance: {
    plot: string;
    reply: string;
  };
  updatedAt: number;
}

export interface InspirationHostContext {
  card: CharacterCard | null;
  chat: ChatSession | null;
  preset: PresetProfile | null;
  worldbooks: Worldbook[];
  settings: AppSettings;
  activeApi: ApiProfile | null;
}

export const INSPIRATION_EXT_KEY = 'pt_story_inspiration';
export const INSPIRATION_CHAT_META_KEY = 'pt_story_inspiration';

export const API_PROVIDERS: Record<ApiProviderId, { label: string; baseUrl: string }> = {
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  gemini: {
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
  },
  anthropic: { label: 'Anthropic Claude', baseUrl: 'https://api.anthropic.com/v1' },
  deepseek: { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com' },
  xai: { label: 'xAI Grok', baseUrl: 'https://api.x.ai/v1' },
  custom: { label: '自定义', baseUrl: '' },
};

function defaultProfile(provider: ApiProviderId): ApiProviderProfile {
  return {
    apiBaseUrl: API_PROVIDERS[provider]?.baseUrl || '',
    apiKey: '',
    apiModel: '',
  };
}

export function createDefaultInspirationSettings(): InspirationSettings {
  const profiles = {} as Record<ApiProviderId, ApiProviderProfile>;
  (Object.keys(API_PROVIDERS) as ApiProviderId[]).forEach((k) => {
    profiles[k] = defaultProfile(k);
  });
  return {
    lang: 'zh',
    apiMode: 'follow',
    apiProvider: 'openai',
    apiBaseUrl: API_PROVIDERS.openai.baseUrl,
    apiKey: '',
    apiModel: '',
    apiTimeoutSeconds: 180,
    apiProfiles: profiles,
    tokenMode: 'balanced',
  };
}

export function normalizeInspirationSettings(raw: unknown): InspirationSettings {
  const base = createDefaultInspirationSettings();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  const provider: ApiProviderId =
    typeof r.apiProvider === 'string' && r.apiProvider in API_PROVIDERS
      ? (r.apiProvider as ApiProviderId)
      : 'openai';

  const rawProfiles =
    r.apiProfiles && typeof r.apiProfiles === 'object'
      ? (r.apiProfiles as Record<string, unknown>)
      : {};
  const profiles = { ...base.apiProfiles };
  (Object.keys(API_PROVIDERS) as ApiProviderId[]).forEach((k) => {
    const p = rawProfiles[k];
    if (p && typeof p === 'object') {
      const pr = p as Record<string, unknown>;
      profiles[k] = {
        apiBaseUrl:
          typeof pr.apiBaseUrl === 'string' ? pr.apiBaseUrl.trim() : API_PROVIDERS[k].baseUrl,
        apiKey: typeof pr.apiKey === 'string' ? pr.apiKey.trim() : '',
        apiModel: typeof pr.apiModel === 'string' ? pr.apiModel.trim() : '',
      };
    }
  });

  if (!rawProfiles[provider]) {
    profiles[provider] = {
      apiBaseUrl:
        typeof r.apiBaseUrl === 'string'
          ? r.apiBaseUrl.trim()
          : API_PROVIDERS[provider].baseUrl,
      apiKey: typeof r.apiKey === 'string' ? r.apiKey.trim() : '',
      apiModel: typeof r.apiModel === 'string' ? r.apiModel.trim() : '',
    };
  }

  const active = profiles[provider];
  const timeoutRaw = Number(r.apiTimeoutSeconds);
  const timeoutSec =
    Number.isFinite(timeoutRaw) && timeoutRaw >= 0
      ? Math.min(1200, Math.round(timeoutRaw))
      : 180;

  return {
    lang: r.lang === 'en' ? 'en' : 'zh',
    apiMode: r.apiMode === 'custom' ? 'custom' : 'follow',
    apiProvider: provider,
    apiBaseUrl: active.apiBaseUrl,
    apiKey: active.apiKey,
    apiModel: active.apiModel,
    apiTimeoutSeconds: timeoutSec,
    apiProfiles: profiles,
    tokenMode:
      r.tokenMode === 'saver' || r.tokenMode === 'quality' ? r.tokenMode : 'balanced',
  };
}

export function readInspirationSettings(appSettings: AppSettings): InspirationSettings {
  return normalizeInspirationSettings(appSettings.extensionSettings?.[INSPIRATION_EXT_KEY]);
}

export function writeInspirationSettingsPatch(
  cfg: InspirationSettings,
  patch: Partial<InspirationSettings>
): InspirationSettings {
  const nextProvider: ApiProviderId =
    patch.apiProvider && patch.apiProvider in API_PROVIDERS
      ? patch.apiProvider
      : cfg.apiProvider;

  const profiles: Record<ApiProviderId, ApiProviderProfile> = JSON.parse(
    JSON.stringify(cfg.apiProfiles)
  );
  const target = { ...(profiles[nextProvider] || defaultProfile(nextProvider)) };
  if (nextProvider === cfg.apiProvider) {
    target.apiBaseUrl = cfg.apiBaseUrl;
    target.apiKey = cfg.apiKey;
    target.apiModel = cfg.apiModel;
  }
  if (patch.apiBaseUrl !== undefined) target.apiBaseUrl = patch.apiBaseUrl.trim();
  if (patch.apiKey !== undefined) target.apiKey = patch.apiKey.trim();
  if (patch.apiModel !== undefined) target.apiModel = patch.apiModel.trim();
  profiles[nextProvider] = target;

  return normalizeInspirationSettings({
    ...cfg,
    ...patch,
    apiProvider: nextProvider,
    apiBaseUrl: target.apiBaseUrl,
    apiKey: target.apiKey,
    apiModel: target.apiModel,
    apiProfiles: profiles,
  });
}

export function readChatInspirationStore(chat: ChatSession | null): ChatInspirationStore {
  const empty: ChatInspirationStore = {
    version: 1,
    lastMode: 'plot',
    plot: [],
    reply: [],
    guidance: { plot: '', reply: '' },
    updatedAt: 0,
  };
  if (!chat?.chatMetadata) return empty;
  const raw = chat.chatMetadata[INSPIRATION_CHAT_META_KEY];
  if (!raw || typeof raw !== 'object') return empty;
  const r = raw as Record<string, unknown>;
  const normalizeList = (arr: unknown): InspirationItem[] =>
    Array.isArray(arr)
      ? arr
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          .slice(0, 3)
          .map((x, idx) => ({
            id: typeof x.id === 'string' ? x.id : `idea-${idx}`,
            title: typeof x.title === 'string' ? x.title : `选项 ${idx + 1}`,
            body: typeof x.body === 'string' ? x.body : '',
            routeKind: typeof x.routeKind === 'string' ? x.routeKind : '',
          }))
      : [];
  const g = r.guidance && typeof r.guidance === 'object' ? (r.guidance as Record<string, unknown>) : {};
  return {
    version: 1,
    lastMode: r.lastMode === 'reply' ? 'reply' : 'plot',
    plot: normalizeList(r.plot),
    reply: normalizeList(r.reply),
    guidance: {
      plot: typeof g.plot === 'string' ? g.plot.slice(0, 2400) : '',
      reply: typeof g.reply === 'string' ? g.reply.slice(0, 2400) : '',
    },
    updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : 0,
  };
}

/* ============ 估算 Token 与三档预算（源自 GalaxyTool 4.21.5） ============ */

export function approximateTokens(text: string): number {
  const s = String(text || '');
  if (!s) return 0;
  let cjk = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) > 0x2e7f) cjk++;
  }
  const rest = s.length - cjk;
  return Math.ceil(cjk * 1.45 + rest * 0.35);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function shortText(text: string, maxChars: number): string {
  const s = String(text || '').trim();
  return s.length <= maxChars ? s : `${s.slice(0, Math.max(0, maxChars - 1))}…`;
}

export function inspirationTaskBudget(
  mode: InspirationMode,
  tokenMode: TokenBudgetMode,
  prompt: string
): number {
  const inputTokens = approximateTokens(prompt);
  const cap = (v: number, min: number, max: number) => clamp(Math.round(v), min, max);
  if (mode === 'reply') {
    if (tokenMode === 'saver') return cap(inputTokens * 0.38 + 1900, 3000, 6500);
    if (tokenMode === 'quality') return cap(inputTokens * 0.72 + 3600, 6500, 14000);
    return cap(inputTokens * 0.55 + 2600, 4500, 9000);
  }
  if (tokenMode === 'saver') return 2200;
  if (tokenMode === 'quality') return 4800;
  return 3200;
}

/* ============ 相关性打分筛选与上下文构建 ============ */

function stripHiddenReasoning(value: string): string {
  return String(value || '')
    .replace(/\r\n?/g, '\n')
    .replace(
      /<\s*(?:think|thinking|analysis|reasoning|thought)\b[^>]*>[\s\S]*?<\s*\/\s*(?:think|thinking|analysis|reasoning|thought)\s*>/gi,
      ''
    )
    .replace(/<\s*(?:think|thinking|analysis|reasoning|thought)\b[^>]*>[\s\S]*$/gi, '')
    .replace(/<\s*\/?\s*(?:think|thinking|analysis|reasoning|thought)\b[^>]*>/gi, '')
    .replace(/<StatusPlaceHolderImpl\s*\/>/gi, '')
    .replace(/<OpeningPlaceHolder\s*\/>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function activeMessageText(m: ChatMessage): string {
  if (Array.isArray(m.swipes) && m.swipes.length > 0) {
    const idx = Math.min(Math.max(0, m.swipeId || 0), m.swipes.length - 1);
    return m.swipes[idx] ?? m.content ?? '';
  }
  return m.content ?? '';
}

const STOP_WORDS = new Set([
  '这个', '那个', '一个', '一种', '一些', '这样', '那样', '什么', '怎么', '还是', '已经',
  '可以', '没有', '不是', '就是', '然后', '因为', '所以', '但是', '如果', '现在', '时候',
  '这里', '那里', '一下', '用户', '角色', '人物', '剧情', '当前', '最近', '内容', '需要',
  '应该', '继续', '开始', '我们', '你们', '他们', '她们', 'the', 'and', 'that', 'this',
  'with', 'from', 'have', 'has', 'was', 'were', 'will', 'would', 'could', 'should',
  'user', 'character', 'current', 'recent',
]);

function extractRelevantTerms(value: string): Array<{ term: string; weight: number }> {
  const text = String(value || '')
    .slice(-9000)
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\{\{[^}]+\}\}/g, ' ');
  const seen = new Map<string, { weight: number; rank: number }>();
  const len = Math.max(1, text.length);

  const add = (term: string, weight: number, pos: number) => {
    const t = term.trim();
    if (t.length < 2 || STOP_WORDS.has(t)) return;
    const recency = Math.max(0, Math.min(1, pos / len));
    const rank = weight + recency * 0.9;
    const old = seen.get(t);
    if (!old || old.rank < rank) seen.set(t, { weight, rank });
  };

  const latin = /[a-z0-9][a-z0-9_'’-]{1,}/g;
  let m: RegExpExecArray | null;
  while ((m = latin.exec(text))) add(m[0], m[0].length >= 6 ? 2.2 : 1.35, m.index);

  const han = /[\u3400-\u9fff]{2,}/g;
  while ((m = han.exec(text))) {
    const seq = m[0];
    for (let i = 0; i < seq.length - 1; i++) {
      add(seq.slice(i, i + 2), 0.75, m.index + i);
      if (i + 3 <= seq.length) add(seq.slice(i, i + 3), 1.35, m.index + i);
    }
  }

  return [...seen.entries()]
    .sort((a, b) => b[1].rank - a[1].rank || b[0].length - a[0].length)
    .slice(0, 500)
    .map(([term, v]) => ({ term, weight: v.weight }));
}

function stableHash(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

interface CandidateItem {
  type: 'preset' | 'lore';
  name: string;
  bookName: string;
  content: string;
  keywords: string[];
  secondaryKeywords: string[];
  constant?: boolean;
}

function scoreCandidate(
  item: CandidateItem,
  queryLower: string,
  terms: Array<{ term: string; weight: number }>
): number {
  const hay = `${item.name}\n${item.bookName}\n${item.content}`.toLowerCase();
  let score = item.type === 'preset' ? 1 : 0;
  for (const row of terms) {
    if (hay.includes(row.term)) score += row.weight * (row.term.length >= 3 ? 1.45 : 1);
  }
  for (const k of item.keywords) {
    const kl = k.trim().toLowerCase();
    if (kl && queryLower.includes(kl)) score += 28 + Math.min(12, kl.length);
  }
  for (const k of item.secondaryKeywords) {
    const kl = k.trim().toLowerCase();
    if (kl && queryLower.includes(kl)) score += 14 + Math.min(8, kl.length);
  }
  if (item.constant) score += 8;
  if (item.name && queryLower.includes(item.name.toLowerCase())) score += 12;
  if (item.bookName && queryLower.includes(item.bookName.toLowerCase())) score += 5;
  if (
    item.type === 'preset' &&
    /(?:第一人称|第二人称|称呼|视角|文风|写作|叙事|回复|角色扮演|格式|输出|禁止|规则|system|roleplay|pov|style|writing|narrative|format|response)/i.test(
      `${item.name} ${item.content}`
    )
  ) {
    score += 2.5;
  }
  return score;
}

function buildMacroCtx(host: InspirationHostContext): MacroContext {
  const msgs = (host.chat?.messages || []).filter((m) => !m.isHidden);
  let lastUserMessage = '';
  let lastCharMessage = '';
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (!lastUserMessage && msgs[i].role === 'user') lastUserMessage = activeMessageText(msgs[i]);
    if (!lastCharMessage && msgs[i].role === 'assistant') lastCharMessage = activeMessageText(msgs[i]);
    if (lastUserMessage && lastCharMessage) break;
  }
  return {
    userName: host.settings.userName || '旅人',
    charName: host.card?.name || '角色',
    userPersona: host.settings.userPersona || '',
    lastUserMessage,
    lastCharMessage,
    chatVariables: { ...(host.chat?.chatVariables ?? {}) },
    globalVariables: { ...(host.settings.globalVariables ?? {}) },
  };
}

function collectLoreCandidates(
  host: InspirationHostContext,
  macroCtx: MacroContext
): CandidateItem[] {
  const card = host.card;
  const attachedIds = host.chat?.attachedWorldbookIds ?? card?.attachedWorldbookIds ?? [];
  const items: CandidateItem[] = [];

  const pushEntries = (entries: LorebookEntry[] | undefined, bookName: string) => {
    for (const e of entries || []) {
      if (!e.enabled) continue;
      if ((e.comment || '').toLowerCase().includes('[initvar]')) continue;
      const content = substituteMacros(e.content || '', macroCtx).trim();
      if (!content) continue;
      items.push({
        type: 'lore',
        name: e.comment || e.keys?.[0] || `条目#${e.id}`,
        bookName,
        content,
        keywords: e.keys || [],
        secondaryKeywords: e.secondary_keys || [],
        constant: e.constant,
      });
    }
  };

  if (card?.character_book?.entries) {
    pushEntries(card.character_book.entries, card.character_book.name || card.name || '角色世界书');
  }
  for (const wb of host.worldbooks) {
    if (attachedIds.includes(wb.id)) pushEntries(wb.entries, wb.name);
  }
  return items;
}

function collectPresetCandidates(
  preset: PresetProfile | null,
  macroCtx: MacroContext
): CandidateItem[] {
  if (!preset) return [];
  const out: CandidateItem[] = [];
  if (preset.isSillyTavernPreset && preset.prompts?.length) {
    for (const p of preset.prompts) {
      if (!p.enabled || p.marker) continue;
      const content = substituteMacros(p.content || '', macroCtx).trim();
      if (!content) continue;
      out.push({
        type: 'preset',
        name: p.name || p.identifier,
        bookName: preset.name,
        content,
        keywords: [],
        secondaryKeywords: [],
      });
    }
  } else {
    if (preset.systemPrompt?.trim()) {
      out.push({
        type: 'preset',
        name: 'System Prompt',
        bookName: preset.name,
        content: substituteMacros(preset.systemPrompt, macroCtx).trim(),
        keywords: [],
        secondaryKeywords: [],
      });
    }
    if (preset.postHistoryPrompt?.trim()) {
      out.push({
        type: 'preset',
        name: 'Post History',
        bookName: preset.name,
        content: substituteMacros(preset.postHistoryPrompt, macroCtx).trim(),
        keywords: [],
        secondaryKeywords: [],
      });
    }
  }
  return out;
}

export function buildInspirationMaterial(
  host: InspirationHostContext,
  tokenMode: TokenBudgetMode,
  lang: InspirationLang
): { identity: string; scene: string } {
  const en = lang === 'en';
  const L = (zh: string, enStr: string) => (en ? enStr : zh);
  const card = host.card;
  const chat = host.chat;
  if (!card || !chat) {
    throw new Error(L('请先选择或打开一个角色对话。', 'Open a character conversation first.'));
  }

  const macroCtx = buildMacroCtx(host);

  // 1. 提取最近 10 条可见消息作为近期剧情
  const sceneBudget = tokenMode === 'saver' ? 2200 : tokenMode === 'quality' ? 4200 : 3200;
  const visible = chat.messages.filter(
    (m) => !m.isHidden && (m.role === 'user' || m.role === 'assistant')
  );
  const recent = visible.slice(-10);
  const sceneParts: string[] = [];
  let sceneUsed = 0;

  for (let i = recent.length - 1; i >= 0; i--) {
    const m = recent[i];
    const body = stripHiddenReasoning(substituteMacros(activeMessageText(m), macroCtx));
    if (!body) continue;
    const speaker =
      m.role === 'user' ? host.settings.userName || L('用户', 'User') : card.name || L('角色', 'Character');
    const block = en ? `[${speaker}]\n${body}` : `【${speaker}】\n${body}`;
    const cost = approximateTokens(block);
    if (sceneParts.length > 0 && sceneUsed + cost > sceneBudget) break;
    sceneParts.unshift(block);
    sceneUsed += cost;
  }

  const scene = sceneParts.join('\n\n').trim();
  if (!scene) {
    throw new Error(L('当前聊天还没有足够内容。', 'There is not enough recent chat content yet.'));
  }

  // 2. 构建身份、预设规则与相关世界书（受 tokenMode 预算控制）
  const idBudget = tokenMode === 'saver' ? 1600 : tokenMode === 'quality' ? 3800 : 2500;
  const idParts: string[] = [];
  let idUsed = 0;
  const addIdPart = (label: string, value: string) => {
    const v = value.trim();
    if (!v) return;
    const text = `${en ? `[${label}]` : `【${label}】`}\n${v}`;
    const cost = approximateTokens(text);
    if (idParts.length > 0 && idUsed + cost > idBudget) return;
    idParts.push(text);
    idUsed += cost;
  };

  const userName = host.settings.userName || L('用户', 'User');
  const userPersona = host.settings.userPersona
    ? shortText(substituteMacros(host.settings.userPersona, macroCtx), tokenMode === 'saver' ? 520 : 1200)
    : '';
  addIdPart(
    L('用户身份', 'User persona'),
    `${L('姓名：', 'Name: ')}${userName}${userPersona ? `\n${userPersona}` : ''}`
  );
  addIdPart(L('角色姓名', 'Character names'), card.name);

  const profileBits = [
    card.description ? substituteMacros(card.description, macroCtx) : '',
    card.personality ? `${L('性格：', 'Personality: ')}${substituteMacros(card.personality, macroCtx)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  if (profileBits) {
    addIdPart(
      L('人物设定与关系', 'Character settings and relationships'),
      shortText(profileBits, tokenMode === 'saver' ? 760 : 1700)
    );
  }
  if (card.scenario?.trim()) {
    addIdPart(
      L('当前关系 / 场景设定', 'Current relationship / scenario'),
      shortText(substituteMacros(card.scenario, macroCtx), tokenMode === 'saver' ? 720 : 1500)
    );
  }

  const query = `${scene.slice(-9000)}\n${card.scenario || ''}`;
  const queryLower = query.toLowerCase();
  const terms = extractRelevantTerms(query);

  const presetPool = collectPresetCandidates(host.preset, macroCtx);
  const presetLimit = tokenMode === 'saver' ? 2 : 4;
  const presetChars = tokenMode === 'saver' ? 420 : 700;
  const selectedPresets = presetPool
    .map((item) => ({
      item,
      score: scoreCandidate(item, queryLower, terms),
      tie: stableHash(`${item.name}|${item.content}`),
    }))
    .sort((a, b) => b.score - a.score || a.tie - b.tie)
    .slice(0, presetLimit)
    .map((r) => shortText(r.item.content, presetChars));
  if (selectedPresets.length) {
    addIdPart(L('当前预设中的相关规则', 'Relevant preset rules'), selectedPresets.join('\n\n'));
  }

  const lorePool = collectLoreCandidates(host, macroCtx);
  const loreBookLimit = tokenMode === 'saver' ? 1 : 3;
  const loreChars = tokenMode === 'saver' ? 520 : 900;
  const byBook = new Map<string, { name: string; score: number; rows: Array<{ item: CandidateItem; score: number; tie: number }> }>();
  for (const item of lorePool) {
    const score = scoreCandidate(item, queryLower, terms);
    const group = byBook.get(item.bookName) ?? { name: item.bookName, score: 0, rows: [] };
    group.rows.push({ item, score, tie: stableHash(`${item.name}|${item.content}`) });
    if (score > group.score) group.score = score;
    byBook.set(item.bookName, group);
  }
  const loreTexts = [...byBook.values()]
    .filter((g) => g.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, loreBookLimit)
    .map((g) => {
      g.rows.sort((a, b) => b.score - a.score || a.tie - b.tie);
      const head = en ? `[LOREBOOK: ${g.name}]` : `【世界书：${g.name}】`;
      const parts = [head];
      let remaining = loreChars - head.length - 1;
      for (const row of g.rows) {
        if (row.score <= 0 || remaining <= 24) continue;
        const entryText = `${en ? `[ENTRY: ${row.item.name}]` : `【${row.item.name}】`}\n${row.item.content}`;
        const clipped = shortText(entryText, remaining);
        if (!clipped) continue;
        parts.push(clipped);
        remaining -= clipped.length + 2;
        if (clipped.length < entryText.length) break;
      }
      return parts.length > 1 ? parts.join('\n\n') : '';
    })
    .filter(Boolean);

  if (loreTexts.length) {
    addIdPart(L('当前世界设定参考', 'Current world-setting references'), loreTexts.join('\n\n'));
  }

  return { identity: idParts.join('\n\n'), scene };
}

/* ============ 提示词与解析器 ============ */

export interface RouteDef {
  kind: string;
  name: string;
  instruction: string;
}

export function getRoutes(mode: InspirationMode, lang: InspirationLang): RouteDef[] {
  if (lang === 'en') {
    return mode === 'reply'
      ? [
          {
            kind: 'reply-natural',
            name: 'Reply 1',
            instruction: 'Choose the most natural in-character response to this exact moment.',
          },
          {
            kind: 'reply-stance',
            name: 'Reply 2',
            instruction:
              'Take a meaningfully different stance without turning the character into someone else.',
          },
          {
            kind: 'reply-subtext',
            name: 'Reply 3',
            instruction:
              'Use a less obvious but still believable response with some subtext or unfinished tension.',
          },
        ]
      : [
          {
            kind: 'progress',
            name: 'Plot progression',
            instruction:
              'Fulfill the user’s current request through a concrete event, task, decision point, discovery, or consequence that clearly moves an existing plot thread forward.',
          },
          {
            kind: 'relationship',
            name: 'Relationship shift',
            instruction:
              'Fulfill the same user request through interaction that changes distance, trust, dependence, jealousy, tension, cooperation, or mutual understanding. It must still be a playable event, not relationship analysis.',
          },
          {
            kind: 'turn',
            name: 'Turn / foreshadowing',
            instruction:
              'Fulfill the same user request through a believable complication, reveal, reversal, clue, delayed consequence, or foreshadowing beat. Do not force danger or melodrama when the request does not support it.',
          },
        ];
  }

  return mode === 'reply'
    ? [
        {
          kind: 'reply-natural',
          name: '回应一',
          instruction: '顺着眼前这一幕，写最自然、最像这个人物会说出口的一种回应。',
        },
        {
          kind: 'reply-stance',
          name: '回应二',
          instruction: '换一个明显不同的态度或分寸，但不能为了不同就让人物性格变掉。',
        },
        {
          kind: 'reply-subtext',
          name: '回应三',
          instruction: '给一个不那么直白、带一点潜台词或没说尽的回应，但仍要真实可用。',
        },
      ]
    : [
        {
          kind: 'progress',
          name: '剧情推进',
          instruction:
            '优先满足用户这次写下的剧情要求，用一个具体事件、任务、决定节点、发现或后果，把当前已有剧情线明确往前推。',
        },
        {
          kind: 'relationship',
          name: '关系变化',
          instruction:
            '仍然满足同一个用户要求，但把落点放在人物互动与关系变化上，例如距离、信任、依赖、吃醋、紧张、合作或理解发生变化；必须仍是一件可实际发生的剧情事件，不要写成关系分析。',
        },
        {
          kind: 'turn',
          name: '转折 / 伏笔',
          instruction:
            '仍然满足同一个用户要求，但加入有前情依据的意外后果、信息揭露、反转、线索、延迟影响或伏笔。用户没有要求高能时，不要为了“转折”强行制造危险或狗血。',
        },
      ];
}

export function buildIdeaPrompt(
  mode: InspirationMode,
  lang: InspirationLang,
  routes: RouteDef[],
  guidance: string,
  material: { identity: string; scene: string },
  revision?: { previous: InspirationItem; feedback: string }
): string {
  const count = routes.length;
  const cleanGuidance = guidance.trim();

  if (lang === 'en') {
    const head =
      mode === 'reply'
        ? 'You are helping someone decide exactly what to say next in an ongoing roleplay scene. Stay close to the most recent exchange and write from the user’s current identity.'
        : 'You are helping an author choose what can happen next in an ongoing roleplay. The user may provide an explicit desired event, relationship direction, mood, pacing, trope, or restriction. That current request is the PRIMARY creative instruction for all options.';
    const rules =
      mode === 'reply'
        ? [
            head,
            `User’s current reply request (optional):\n${cleanGuidance || 'No explicit request; infer natural replies from the current scene.'}`,
            'If the user wrote a reply request, every option must satisfy it. Treat requested tone, stance, restraint, initiative, directness, boundaries, and wording restrictions as primary instructions. Vary HOW the character responds, not whether the request is followed.',
            `Use the required reply route for each slot:\n${routes
              .map((r, i) => `${i + 1}. ${r.name}: ${r.instruction}`)
              .join('\n')}`,
            'All replies must sound like the same established character and remain directly sendable now. Differ through stance, restraint, subtext, initiative, or how much is said openly; do not merely paraphrase one polished answer.',
            'Avoid customer-service polish, therapy language, tidy emotional summaries, canned reassurance, and rhetorical symmetry. Keep the wording specific to what was just said or done.',
            'Do not explain the options outside the requested fields. TEXT is the complete sendable reply.',
          ]
        : [
            head,
            `User’s current story request (optional):\n${cleanGuidance || 'No explicit request; infer a natural next direction from the current story.'}`,
            `If the user wrote a request, all ${count} options must satisfy its concrete requirements. Do not let the route labels ignore, replace, or dilute what the user asked for. When the request is specific, vary HOW it happens rather than changing WHAT happens.`,
            `Use the required route for each slot:\n${routes
              .map((r, i) => `${i + 1}. ${r.name}: ${r.instruction}`)
              .join('\n')}`,
            'The options must be genuinely different in mechanism and consequence, but equally compatible with the user’s current request, established facts, point of view, information gaps, and relationship distance. Do not decide irreversible actions for the user.',
            'Keep dramatic intensity proportionate to the user request and current scene. A turn can be a small reveal, consequence, clue, awkward timing, or seeded complication rather than a forced crisis.',
          ];

    rules.push(
      `Return only ${count} blocks in this exact shape:\nRESULT 1\nTITLE: short natural title\nTEXT:\n${
        mode === 'reply' ? 'complete sendable reply' : 'one concrete playable next-story direction'
      }\nEND RESULT\nThen 2, 3, and so on. No preface, hidden reasoning, analysis, JSON, or code fence.`
    );

    if (revision) {
      rules.push(
        'You are revising one existing option, not generating a fresh set.',
        `Existing option:\n${revision.previous.title ? `${revision.previous.title}\n` : ''}${revision.previous.body}`,
        `User adjustment instructions:\n${revision.feedback.trim()}`,
        'Apply exactly what the user asks to change, keep, or strengthen. Keep this option in its original route type and return only one RESULT block.'
      );
    }

    return [
      rules.join('\n\n'),
      `Names, relationships, and core settings:\n${
        material.identity || 'Use only information established in the recent scene.'
      }`,
      `Recent scene:\n${material.scene}`,
    ].join('\n\n');
  }

  const countWord = count === 1 ? '一个' : count === 2 ? '两个' : '三个';
  const head =
    mode === 'reply'
      ? '你在帮人决定“这一句具体怎么回”。紧贴最近一轮互动，以用户当前身份写可以直接发送的回应。'
      : '你在替一个正在跑互动剧情的人决定“接下来可以怎么发展”。用户可能会直接写想发生的事件、关系走向、氛围、节奏、题材或禁区；这次明确输入是所有灵感的第一优先级。';

  const rules =
    mode === 'reply'
      ? [
          head,
          `用户这次的回复要求（选填）：\n${cleanGuidance || '没有额外指定；根据当前剧情自然判断怎么回。'}`,
          `只要用户写了明确要求，${countWord}回应都必须满足。语气、态度、分寸、主动程度、是否说透、边界和禁用措辞都属于本次主要指令。三条可以改变“怎么回”，不能改变“要不要服从用户要求”。`,
          `三个位置这样分工：\n${routes
            .map((r, i) => `${i + 1}．${r.name}：${r.instruction}`)
            .join('\n')}`,
          '三条都必须像同一个既有人物说出来，而且现在就能直接发送。差异放在态度、分寸、潜台词、主动程度和说透多少上，不要只是把同一句漂亮话换三种说法。',
          '对白要贴着对方刚刚说的话和做的事，避免客服腔、心理咨询腔、万能安慰、整齐排比和替双方总结情绪。',
          '不要在字段外解释为什么这么回；TEXT 里直接放完整回应。',
        ]
      : [
          head,
          `用户这次想要的剧情（选填）：\n${cleanGuidance || '没有额外指定；从当前剧情自然判断下一步。'}`,
          `只要用户写了明确要求，${countWord}灵感都必须满足其中的具体条件。不能因为三条属于不同方向就换掉、弱化或绕开用户想要发生的事。要求越具体，越应该改变“怎么发生”，而不是改变“发生什么”。`,
          `三个位置固定这样分工：\n${routes
            .map((r, i) => `${i + 1}．${r.name}：${r.instruction}`)
            .join('\n')}`,
          '三条必须在发生机制和后续变化上真正不同，但都要符合用户本次要求、已发生事实、当前视角、人物知道与不知道的信息和人物关系距离。不要替用户做不可逆决定。',
          '戏剧强度跟着用户要求和当前剧情走。用户没有要求高能时，“转折 / 伏笔”可以只是小揭露、延迟后果、线索、时机错位或已有矛盾的新表现，不要强行升级。',
        ];

  rules.push(
    `只返回${countWord}块，严格按：\nRESULT 1\nTITLE: 自然短标题\nTEXT:\n${
      mode === 'reply' ? '可以直接发送的完整回应' : '一件具体、可实际进入下一段剧情的方向'
    }\nEND RESULT\n后续编号依次改成 2、3。不要前言、隐藏思考、分析、JSON 或代码块。`
  );

  if (revision) {
    rules.push(
      '你现在是在调整已有的一条，不是重新生成整组三条。',
      `原来的这一条：\n${revision.previous.title ? `${revision.previous.title}\n` : ''}${revision.previous.body}`,
      `用户对这条的调整要求：\n${revision.feedback.trim()}`,
      '按用户写的内容修改、保留或加强对应部分。除非用户明确是在指定希望发生的后续事件，否则把这些话当成编辑要求，不要自动当成已经发生的剧情事实。保持这条原本所属的方向类型，只返回一个 RESULT 块。'
    );
  }

  return [
    rules.join('\n\n'),
    `人物姓名、关系与基础设定：\n${material.identity || '请只使用最近剧情中已经出现的信息。'}`,
    `最近剧情：\n${material.scene}`,
  ].join('\n\n');
}

function extractFieldTag(block: string, field: 'title' | 'body'): string {
  if (field === 'title') {
    const m = block.match(/(?:^|\n)\s*(?:TITLE|标题|语气)\s*[：:]\s*(.+)/i);
    return m ? m[1].replace(/[*_`#]/g, '').trim() : '';
  }
  const m = block.match(
    /(?:^|\n)\s*(?:TEXT|BODY|CONTENT|走向|回复|内容)\s*[：:]\s*([\s\S]*?)(?=\n\s*END\s+(?:RESULT|IDEA|REPLY)\s*$|$)/i
  );
  if (m) return m[1].replace(/\n\s*END\s+(?:RESULT|IDEA|REPLY)\s*$/i, '').trim();
  return '';
}

function cleanRawModelOutput(raw: string): string {
  let text = stripHiddenReasoning(String(raw || '').replace(/^\uFEFF/, '').trim());
  if (text.startsWith('```')) {
    text = text.replace(/^```[^\n]*\n?/, '').replace(/\n?```\s*$/, '').trim();
  }
  return text;
}

export function parseIdeaBundle(
  raw: string,
  routes: RouteDef[],
  mode: InspirationMode
): Array<InspirationItem | null> {
  const text = cleanRawModelOutput(raw);
  const slots: Array<InspirationItem | null> = new Array(routes.length).fill(null);

  // 1. 解析 RESULT 1 ... END RESULT / IDEA 1 / REPLY 1 分块
  const blocks = text
    .split(/(?=^\s*(?:#{1,6}\s*)?(?:RESULT|IDEA|REPLY|灵感|回应|选项)\s*#?\d+\s*[：:]?\s*$)/gim)
    .filter((b) =>
      /^\s*(?:#{1,6}\s*)?(?:RESULT|IDEA|REPLY|灵感|回应|选项)\s*#?\d+/i.test(b)
    );

  for (const block of blocks) {
    const head = block.match(
      /^\s*(?:#{1,6}\s*)?(?:RESULT|IDEA|REPLY|灵感|回应|选项)\s*#?(\d+)\s*[：:]?\s*/i
    );
    if (!head) continue;
    const index = Number(head[1]) - 1;
    if (index < 0 || index >= routes.length || slots[index]) continue;
    const contentBlock = block.slice(head[0].length);
    const title = extractFieldTag(contentBlock, 'title') || routes[index].name;
    const body = extractFieldTag(contentBlock, 'body');
    if (body) {
      slots[index] = {
        id: crypto.randomUUID(),
        title: shortText(title, 34),
        body,
        routeKind: routes[index].kind,
      };
    }
  }

  // 2. 单条微调回退解析
  if (routes.length === 1 && !slots[0]) {
    const t = extractFieldTag(text, 'title') || routes[0].name;
    const b =
      extractFieldTag(text, 'body') ||
      text
        .replace(/^\s*(?:RESULT|IDEA|REPLY)\s*#?1\s*[：:]?\s*/i, '')
        .replace(/\n\s*END\s+(?:RESULT|IDEA|REPLY)\s*$/i, '')
        .trim();
    if (b) {
      slots[0] = {
        id: crypto.randomUUID(),
        title: shortText(t, 34),
        body: b,
        routeKind: routes[0].kind,
      };
    }
  }

  // 3. 编号/JSON 兜底解析
  if (!slots.some(Boolean)) {
    try {
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed)
        ? parsed
        : parsed?.ideas || parsed?.replies || parsed?.items || [];
      if (Array.isArray(list)) {
        list.slice(0, routes.length).forEach((item: Record<string, unknown>, idx: number) => {
          const body = String(
            item?.reply || item?.direction || item?.plot || item?.text || item?.body || item?.content || ''
          ).trim();
          const title = String(item?.title || item?.label || routes[idx].name).trim();
          if (body) {
            slots[idx] = {
              id: crypto.randomUUID(),
              title: shortText(title, 34),
              body,
              routeKind: routes[idx].kind,
            };
          }
        });
      }
    } catch {
      const numbered = text
        .split(/(?=^\s*(?:#{1,6}\s*)?\d+[.、)]\s+)/gm)
        .filter((b) => /^\s*(?:#{1,6}\s*)?\d+[.、)]\s+/.test(b));
      numbered.slice(0, routes.length).forEach((block, idx) => {
        const cleaned = block
          .replace(/^\s*(?:#{1,6}\s*)?\d+[.、)]\s*/, '')
          .replace(/\n\s*END\s+(?:RESULT|IDEA|REPLY)\s*$/i, '')
          .trim();
        const title = extractFieldTag(cleaned, 'title') || routes[idx].name;
        const body = extractFieldTag(cleaned, 'body') || cleaned;
        if (body) {
          slots[idx] = {
            id: crypto.randomUUID(),
            title: shortText(title, 34),
            body,
            routeKind: routes[idx].kind,
          };
        }
      });
    }
  }

  const minLen = mode === 'reply' ? 4 : 30;
  return slots.map((item) => (item && item.body.trim().length >= minLen ? item : null));
}

/* ============ 后台模型调度（跟随主 API / 独立第二 API + 代理回退） ============ */

function toTempApiProfile(cfg: InspirationSettings): ApiProfile {
  const kind =
    cfg.apiProvider === 'anthropic'
      ? 'anthropic-messages'
      : cfg.apiProvider === 'gemini' && !cfg.apiBaseUrl.includes('/openai')
        ? 'google-gemini'
        : 'openai-chat';
  return {
    id: 'pt-inspiration-bg',
    name: '灵感后台 API',
    kind,
    baseUrl: cfg.apiBaseUrl,
    apiKey: cfg.apiKey,
    model: cfg.apiModel,
    useProxy: false,
    stream: false,
    temperature: 0.74,
    topP: 1,
    maxTokens: 4096,
    contextLimit: 64000,
    geminiDisableSafety: true,
  };
}

export async function runInspirationCompletion(
  prompt: string,
  opts: {
    cfg: InspirationSettings;
    activeApi: ApiProfile | null;
    proxyAccessPassword: string;
    maxTokens: number;
    temperature: number;
    signal?: AbortSignal;
  }
): Promise<string> {
  const { cfg, activeApi, proxyAccessPassword, maxTokens, temperature, signal } = opts;

  let baseProfile: ApiProfile;
  if (cfg.apiMode === 'follow') {
    if (!activeApi || !activeApi.apiKey.trim() || !activeApi.baseUrl.trim() || !activeApi.model.trim()) {
      throw new Error(
        cfg.lang === 'en'
          ? 'Main chat API is not configured yet. Configure one in Settings or switch to Independent second API.'
          : '当前未配置主对话接口，请先在左下角设置接口，或在「后台设定」中配置独立第二 API。'
      );
    }
    baseProfile = activeApi;
  } else {
    if (!cfg.apiBaseUrl.trim()) {
      throw new Error(cfg.lang === 'en' ? 'Independent API Base URL is missing.' : '请先填写独立 API 的 Base URL');
    }
    if (!cfg.apiKey.trim()) {
      throw new Error(cfg.lang === 'en' ? 'Independent API key is missing.' : '请先填写独立 API 的 API Key');
    }
    if (!cfg.apiModel.trim()) {
      throw new Error(cfg.lang === 'en' ? 'Independent API model is missing.' : '请先填写或拉取选择独立 API 的模型');
    }
    baseProfile = toTempApiProfile(cfg);
  }

  const runOnce = (profile: ApiProfile) =>
    new Promise<string>((resolve, reject) => {
      const controller = new AbortController();
      let timer: number | undefined;
      let timedOut = false;
      const onExternalAbort = () => controller.abort();
      if (signal?.aborted) controller.abort();
      else signal?.addEventListener('abort', onExternalAbort, { once: true });

      const timeoutSec =
        cfg.apiMode === 'custom' && cfg.apiTimeoutSeconds > 0 ? cfg.apiTimeoutSeconds : 180;
      timer = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutSec * 1000);

      streamChatCompletion(
        profile,
        [{ role: 'user', content: prompt }],
        proxyAccessPassword,
        {
          onToken: () => {},
          onDone: (text) => {
            if (timer) clearTimeout(timer);
            signal?.removeEventListener('abort', onExternalAbort);
            if (timedOut) {
              reject(
                new Error(
                  cfg.lang === 'en'
                    ? `Background API timed out after ${timeoutSec}s.`
                    : `后台请求超时（>${timeoutSec}秒）`
                )
              );
              return;
            }
            if (!text.trim()) {
              reject(new Error(cfg.lang === 'en' ? 'Model returned empty output.' : '模型返回了空内容'));
            } else {
              resolve(text);
            }
          },
          onError: (err) => {
            if (timer) clearTimeout(timer);
            signal?.removeEventListener('abort', onExternalAbort);
            reject(err);
          },
        },
        controller.signal
      );
    });

  const reqProfile: ApiProfile = {
    ...baseProfile,
    stream: false,
    temperature,
    maxTokens: Math.max(1024, maxTokens),
  };

  try {
    return await runOnce(reqProfile);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // 若直连遇到 CORS/网络错误且未开代理，自动尝试一次代理转发
    if (!reqProfile.useProxy && /failed to fetch|networkerror|load failed|cors/i.test(msg)) {
      return await runOnce({ ...reqProfile, useProxy: true });
    }
    throw err;
  }
}

export async function fetchInspirationModels(
  cfg: InspirationSettings,
  proxyAccessPassword: string
): Promise<string[]> {
  const profile = toTempApiProfile(cfg);
  let ids: string[];
  try {
    ids = await fetchAvailableModels(profile, proxyAccessPassword);
  } catch {
    ids = await fetchAvailableModels({ ...profile, useProxy: true }, proxyAccessPassword);
  }

  const exclude =
    cfg.apiProvider === 'openai'
      ? /(?:embedding|whisper|tts|image|dall-e|moderation|realtime|transcrib|audio)/i
      : cfg.apiProvider === 'gemini'
        ? /(?:embedding|imagen|veo|tts|live)/i
        : cfg.apiProvider === 'xai'
          ? /(?:imagine|image|video|voice)/i
          : null;

  if (exclude) {
    const filtered = ids.filter((id) => !exclude.test(id));
    if (filtered.length > 0) ids = filtered;
  }
  if (cfg.apiModel.trim() && !ids.includes(cfg.apiModel.trim())) {
    ids.unshift(cfg.apiModel.trim());
  }
  return ids;
}

export function buildPlotCarryCommand(
  item: InspirationItem,
  guidance: string,
  lang: InspirationLang
): string {
  const g = guidance.trim();
  if (lang === 'en') {
    return [
      'Continue the current roleplay by directly starting the following new event.',
      'Treat this as a direction for the next story segment, not as dialogue to quote and not as something to explain. Let the event actually begin on the page and continue the interaction naturally.',
      'Use the current chat normally: keep the established character settings, world, style, relationships, point of view, and facts. Do not repeat this instruction or summarize the idea before writing the story.',
      g ? `Story request for this segment:\n${g}` : '',
      'Chosen event:',
      item.title,
      item.body,
    ]
      .filter(Boolean)
      .join('\n\n');
  }
  return [
    '请直接沿着下面这个新事件继续当前剧情。',
    '把它当成下一段剧情的方向，不要把这段要求当成角色对白，也不要先解释或复述灵感。让这件事真正开始发生，再自然继续互动。',
    '按当前聊天原本的设定、世界观、人物关系、视角、文风和已发生事实正常生成；不要为了执行灵感而重置人物或跳过必要衔接。',
    g ? `这一段的剧情要求：\n${g}` : '',
    '我选中的事件：',
    item.title,
    item.body,
  ]
    .filter(Boolean)
    .join('\n\n');
}
