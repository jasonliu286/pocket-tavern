import type {
  LorebookEntry,
  PresetProfile,
  PresetPromptItem,
  RegexScript,
  Worldbook,
} from '../types/tavern';
import { normalizeLorebook, normalizeRegexScripts } from './pngParser';

/**
 * 解析 SillyTavern 对话预设 JSON（如 FemirisDS_11.json）
 */
export function parseSillyTavernPreset(raw: unknown, fileName = '导入预设'): PresetProfile {
  if (!raw || typeof raw !== 'object') {
    throw new Error('预设文件不是有效的 JSON 对象');
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.prompts)) {
    throw new Error('未在 JSON 中找到 prompts 数组，请确认是 SillyTavern ChatCompletion 预设文件');
  }

  const promptMap = new Map<string, PresetPromptItem>();
  for (const item of obj.prompts) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const id = typeof p.identifier === 'string' ? p.identifier : crypto.randomUUID();
    const role: 'system' | 'user' | 'assistant' =
      p.role === 'user' || p.role === 'assistant' ? p.role : 'system';
    promptMap.set(id, {
      identifier: id,
      name: typeof p.name === 'string' ? p.name : id,
      enabled: p.enabled !== undefined ? Boolean(p.enabled) : true,
      role,
      content: typeof p.content === 'string' ? p.content : '',
      marker: Boolean(p.marker),
      system_prompt: Boolean(p.system_prompt),
      injection_position: typeof p.injection_position === 'number' ? p.injection_position : 0,
      injection_depth: typeof p.injection_depth === 'number' ? p.injection_depth : 4,
      injection_order: typeof p.injection_order === 'number' ? p.injection_order : 100,
      forbid_overrides: Boolean(p.forbid_overrides),
    });
  }

  // 解析 prompt_order：优先取 character_id === 100001 或最后一组 order
  const orderedPrompts: PresetPromptItem[] = [];
  const usedIds = new Set<string>();
  const promptOrders = Array.isArray(obj.prompt_order)
    ? (obj.prompt_order as Array<{ character_id?: number; order?: Array<{ identifier?: string; enabled?: boolean }> }>)
    : [];

  let chosenOrder: Array<{ identifier?: string; enabled?: boolean }> | undefined;
  const preferred = promptOrders.find((po) => po?.character_id === 100001);
  if (preferred?.order && Array.isArray(preferred.order)) {
    chosenOrder = preferred.order;
  } else if (promptOrders.length > 0) {
    const last = promptOrders[promptOrders.length - 1];
    if (last?.order && Array.isArray(last.order)) {
      chosenOrder = last.order;
    }
  }

  if (chosenOrder) {
    for (const ord of chosenOrder) {
      const id = ord?.identifier;
      if (!id || usedIds.has(id)) continue;
      const base = promptMap.get(id);
      if (base) {
        orderedPrompts.push({
          ...base,
          enabled: ord.enabled !== undefined ? Boolean(ord.enabled) : base.enabled,
        });
        usedIds.add(id);
      } else {
        // 标准 marker（即使不在 prompts 数组里也保留占位）
        orderedPrompts.push({
          identifier: id,
          name: id,
          enabled: ord.enabled !== undefined ? Boolean(ord.enabled) : true,
          role: 'system',
          content: '',
          marker: true,
        });
        usedIds.add(id);
      }
    }
  }

  // 把未出现在 prompt_order 中的条目追加到末尾（保持原 enabled 状态）
  for (const [id, item] of promptMap.entries()) {
    if (!usedIds.has(id)) {
      orderedPrompts.push(item);
    }
  }

  // 提取内嵌正则（extensions.regex_scripts 优先，回退 SPreset.RegexBinding.regexes）
  const ext = (obj.extensions && typeof obj.extensions === 'object'
    ? obj.extensions
    : {}) as Record<string, unknown>;
  let rawRegexes: unknown = ext.regex_scripts;
  if (!Array.isArray(rawRegexes) || rawRegexes.length === 0) {
    const sp = ext.SPreset as Record<string, unknown> | undefined;
    const rb = sp?.RegexBinding as Record<string, unknown> | undefined;
    if (Array.isArray(rb?.regexes)) {
      rawRegexes = rb.regexes;
    }
  }
  const regexScripts = normalizeRegexScripts(rawRegexes);

  const baseName = fileName.replace(/\.json$/i, '').trim() || '导入预设';

  return {
    id: `st-preset-${crypto.randomUUID()}`,
    name: baseName,
    systemPrompt: '',
    postHistoryPrompt: '',
    assistantPrefill: typeof obj.assistant_prefill === 'string' ? obj.assistant_prefill : '',
    injectCharFields: true,
    isSillyTavernPreset: true,
    prompts: orderedPrompts,
    regexScripts,
    sampling: {
      temperature: typeof obj.temperature === 'number' ? obj.temperature : undefined,
      topP: typeof obj.top_p === 'number' ? obj.top_p : undefined,
      maxTokens: typeof obj.openai_max_tokens === 'number' ? obj.openai_max_tokens : undefined,
      contextLimit: typeof obj.openai_max_context === 'number' ? obj.openai_max_context : undefined,
    },
    newChatPrompt: typeof obj.new_chat_prompt === 'string' ? obj.new_chat_prompt : undefined,
    wiFormat: typeof obj.wi_format === 'string' ? obj.wi_format : undefined,
    scenarioFormat: typeof obj.scenario_format === 'string' ? obj.scenario_format : undefined,
    personalityFormat:
      typeof obj.personality_format === 'string' ? obj.personality_format : undefined,
  };
}

/**
 * 解析独立世界书 JSON 文件（支持对象字典 entries、数组 entries 或直接导出条目数组）
 */
export function parseWorldbookFile(raw: unknown, fileName = '导入世界书'): Worldbook {
  let entries: LorebookEntry[] = [];
  let name = fileName.replace(/\.json$/i, '').trim() || '未命名世界书';

  if (Array.isArray(raw)) {
    const normalized = normalizeLorebook({ entries: raw });
    entries = normalized?.entries || [];
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.name === 'string' && obj.name.trim()) {
      name = obj.name.trim();
    }
    const charBook = (obj.data as Record<string, unknown> | undefined)?.character_book;
    if (charBook) {
      const normalized = normalizeLorebook(charBook);
      entries = normalized?.entries || [];
    } else if (obj.entries !== undefined) {
      const normalized = normalizeLorebook(obj);
      entries = normalized?.entries || [];
    } else {
      // 某些工具直接导成 { "0": { ... }, "1": { ... } }
      const vals = Object.values(obj);
      if (vals.length > 0 && vals.every((v) => v && typeof v === 'object')) {
        const normalized = normalizeLorebook({ entries: vals });
        entries = normalized?.entries || [];
      }
    }
  }

  if (entries.length === 0) {
    throw new Error('未在文件中识别到有效的世界书条目（entries）');
  }

  const now = Date.now();
  return {
    id: `wb-${crypto.randomUUID()}`,
    name,
    entries,
    importedAt: now,
    updatedAt: now,
  };
}

/**
 * 解析独立正则 JSON 文件（支持单条正则、正则数组或预设/角色卡内嵌的 regex_scripts）
 */
export function parseRegexImportFile(raw: unknown): RegexScript[] {
  if (Array.isArray(raw)) {
    const list = normalizeRegexScripts(raw);
    if (list.length > 0) return list;
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.findRegex === 'string') {
      return normalizeRegexScripts([obj]);
    }
    if (Array.isArray(obj.regex_scripts)) {
      return normalizeRegexScripts(obj.regex_scripts);
    }
    const ext = (obj.extensions || (obj.data as Record<string, unknown> | undefined)?.extensions) as
      | Record<string, unknown>
      | undefined;
    if (ext) {
      if (Array.isArray(ext.regex_scripts)) {
        return normalizeRegexScripts(ext.regex_scripts);
      }
      const sp = ext.SPreset as Record<string, unknown> | undefined;
      const rb = sp?.RegexBinding as Record<string, unknown> | undefined;
      if (Array.isArray(rb?.regexes)) {
        return normalizeRegexScripts(rb.regexes);
      }
    }
  }
  throw new Error('未识别到有效的正则脚本格式（需包含 findRegex 或 regex_scripts）');
}
