import yaml from 'js-yaml';
import { cloneDeep, get, set, unset } from 'lodash-es';
import type { CharacterCard, ChatMessage, MvuData } from '../types/tavern';

/**
 * 从角色卡的世界书 [initvar] 条目和 tavern_helper.variables 中初始化 MVU stat_data
 */
export function initializeMvuData(card: CharacterCard): MvuData | undefined {
  let statData: Record<string, unknown> = {};
  const initializedLorebooks: Record<string, unknown> = {};

  const entries = card.character_book?.entries || [];
  for (const entry of entries) {
    const comment = (entry.comment || '').toLowerCase();
    if (!comment.includes('[initvar]')) continue;
    const raw = (entry.content || '').trim();
    if (!raw) continue;

    try {
      const parsed = yaml.load(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        statData = { ...statData, ...(parsed as Record<string, unknown>) };
        initializedLorebooks[entry.comment || String(entry.id)] = true;
      }
    } catch {
      // 若不是标准 YAML，尝试 JSON
      try {
        const parsedJson = JSON.parse(raw);
        if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
          statData = { ...statData, ...(parsedJson as Record<string, unknown>) };
          initializedLorebooks[entry.comment || String(entry.id)] = true;
        }
      } catch {
        // 忽略解析失败
      }
    }
  }

  // 检查 tavern_helper.variables 里是否自带 stat_data
  const thVars = card.tavern_helper?.variables;
  if (thVars && typeof thVars === 'object') {
    if (thVars.stat_data && typeof thVars.stat_data === 'object') {
      statData = { ...statData, ...(thVars.stat_data as Record<string, unknown>) };
    }
  }

  if (Object.keys(statData).length === 0) {
    return undefined;
  }

  return {
    stat_data: statData,
    display_data: cloneDeep(statData),
    delta_data: {},
    initialized_lorebooks: initializedLorebooks,
  };
}

function unescapePointerSegment(seg: string): string {
  return seg.replace(/~1/g, '/').replace(/~0/g, '~');
}

function parseJsonPointer(pointer: string): string[] {
  const clean = pointer.startsWith('/') ? pointer.slice(1) : pointer;
  if (!clean) return [];
  return clean.split('/').map(unescapePointerSegment);
}

function ensureParentContainer(root: Record<string, unknown>, segments: string[]): unknown {
  let cur: unknown = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i];
    if (Array.isArray(cur)) {
      const idx = Number(key);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return undefined;
      if (cur[idx] === null || typeof cur[idx] !== 'object') {
        cur[idx] = {};
      }
      cur = cur[idx];
    } else if (cur && typeof cur === 'object') {
      const obj = cur as Record<string, unknown>;
      if (obj[key] === undefined || obj[key] === null || typeof obj[key] !== 'object') {
        obj[key] = {};
      }
      cur = obj[key];
    } else {
      return undefined;
    }
  }
  return cur;
}

function applyJsonPatchOperations(
  statData: Record<string, unknown>,
  ops: Array<Record<string, unknown>>
): Record<string, unknown> {
  const next = cloneDeep(statData);

  for (const opObj of ops) {
    if (!opObj || typeof opObj !== 'object') continue;
    const op = String(opObj.op || '').toLowerCase();
    const rawPath = typeof opObj.path === 'string' ? opObj.path : '';
    if (!rawPath) continue;

    const segments = parseJsonPointer(rawPath);
    if (segments.length === 0) continue;

    // 禁止改写以 _ 开头的只读字段
    if (segments.some((s) => s.startsWith('_'))) continue;

    const lastKey = segments[segments.length - 1];

    if (op === 'remove') {
      const parent = ensureParentContainer(next, segments);
      if (Array.isArray(parent)) {
        const idx = Number(lastKey);
        if (Number.isInteger(idx) && idx >= 0 && idx < parent.length) {
          parent.splice(idx, 1);
        }
      } else if (parent && typeof parent === 'object') {
        delete (parent as Record<string, unknown>)[lastKey];
      }
      continue;
    }

    if (op === 'move' && typeof opObj.from === 'string') {
      const fromSegs = parseJsonPointer(opObj.from);
      const val = cloneDeep(get(next, fromSegs));
      unset(next, fromSegs);
      const parent = ensureParentContainer(next, segments);
      if (Array.isArray(parent) && lastKey === '-') {
        parent.push(val);
      } else if (parent && typeof parent === 'object') {
        (parent as Record<string, unknown>)[lastKey] = val;
      }
      continue;
    }

    if (op === 'delta') {
      const curVal = get(next, segments);
      const baseNum = typeof curVal === 'number' ? curVal : Number(curVal ?? 0);
      const deltaNum = typeof opObj.value === 'number' ? opObj.value : Number(opObj.value ?? 0);
      if (!Number.isNaN(baseNum) && !Number.isNaN(deltaNum)) {
        const parent = ensureParentContainer(next, segments);
        if (parent && typeof parent === 'object' && !Array.isArray(parent)) {
          (parent as Record<string, unknown>)[lastKey] = baseNum + deltaNum;
        }
      }
      continue;
    }

    if (op === 'replace' || op === 'add' || op === 'insert') {
      const parent = ensureParentContainer(next, segments);
      const val = cloneDeep(opObj.value);
      if (Array.isArray(parent)) {
        if (lastKey === '-') {
          parent.push(val);
        } else {
          const idx = Number(lastKey);
          if (Number.isInteger(idx) && idx >= 0) {
            if (op === 'insert' && idx < parent.length) {
              parent.splice(idx, 0, val);
            } else {
              parent[idx] = val;
            }
          }
        }
      } else if (parent && typeof parent === 'object') {
        (parent as Record<string, unknown>)[lastKey] = val;
      }
    }
  }

  return next;
}

/**
 * 兼容旧版 MVU JS 指令: _.set('主角.生命', 80) / _.add('主角.修为', 5)
 */
function applyLegacyLodashCalls(statData: Record<string, unknown>, body: string): Record<string, unknown> {
  const next = cloneDeep(statData);
  const setMatches = body.matchAll(/_\.set\(\s*['"]([^'"]+)['"]\s*,\s*([^)]+)\)/g);
  for (const m of setMatches) {
    const path = m[1];
    const rawVal = m[2].trim();
    try {
      const val = JSON.parse(rawVal.replace(/'/g, '"'));
      set(next, path, val);
    } catch {
      set(next, path, rawVal.replace(/^['"]|['"]$/g, ''));
    }
  }
  const addMatches = body.matchAll(/_\.add\(\s*['"]([^'"]+)['"]\s*,\s*([+-]?\d+(?:\.\d+)?)\s*\)/g);
  for (const m of addMatches) {
    const path = m[1];
    const delta = Number(m[2]);
    const cur = Number(get(next, path) ?? 0);
    if (!Number.isNaN(cur) && !Number.isNaN(delta)) {
      set(next, path, cur + delta);
    }
  }
  return next;
}

/**
 * 从 AI 回复文本中提取并应用 MVU 更新，返回新的 MvuData（若无更新则原样深拷贝延续上一楼层）
 */
export function applyMvuUpdateFromText(
  text: string,
  prevMvuData?: MvuData
): { mvuData?: MvuData; updated: boolean } {
  if (!prevMvuData && !/<(?:UpdateVariable|updatevariable|JSONPatch)>/i.test(text)) {
    return { mvuData: undefined, updated: false };
  }

  const baseStat = cloneDeep(prevMvuData?.stat_data || {});
  let nextStat = baseStat;
  let updated = false;

  // 1. 提取 <JSONPatch>...</JSONPatch>
  const patchMatches = Array.from(
    text.matchAll(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/gi)
  );
  for (const pm of patchMatches) {
    let jsonText = (pm[1] || '').trim();
    jsonText = jsonText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    if (!jsonText) continue;
    try {
      const ops = JSON.parse(jsonText);
      if (Array.isArray(ops)) {
        nextStat = applyJsonPatchOperations(nextStat, ops);
        updated = true;
      }
    } catch {
      // 尝试容错修复尾逗号
      try {
        const repaired = jsonText.replace(/,\s*([\]}])/g, '$1');
        const ops = JSON.parse(repaired);
        if (Array.isArray(ops)) {
          nextStat = applyJsonPatchOperations(nextStat, ops);
          updated = true;
        }
      } catch {
        // 忽略无法解析的残缺 JSON
      }
    }
  }

  // 2. 提取 <UpdateVariable>...</UpdateVariable> 里的直接 JSONPatch 或 _.set
  const uvMatches = Array.from(
    text.matchAll(/<update(?:variable)?>([\s\S]*?)<\/update(?:variable)?>/gi)
  );
  for (const um of uvMatches) {
    const body = um[1] || '';
    if (!/<JSONPatch>/i.test(body)) {
      const arrMatch = body.match(/\[\s*\{[\s\S]*\}\s*\]/);
      if (arrMatch) {
        try {
          const ops = JSON.parse(arrMatch[0]);
          if (Array.isArray(ops)) {
            nextStat = applyJsonPatchOperations(nextStat, ops);
            updated = true;
          }
        } catch {
          // 忽略
        }
      }
      if (/_\.(?:set|add)\(/.test(body)) {
        nextStat = applyLegacyLodashCalls(nextStat, body);
        updated = true;
      }
    }
  }

  if (!prevMvuData && !updated) {
    return { mvuData: undefined, updated: false };
  }

  return {
    mvuData: {
      stat_data: nextStat,
      display_data: cloneDeep(nextStat),
      delta_data: prevMvuData?.delta_data || {},
      initialized_lorebooks: prevMvuData?.initialized_lorebooks || {},
    },
    updated,
  };
}

/**
 * 获取消息列表中最近一次有效的 MvuData
 */
export function getLatestMvuData(messages: ChatMessage[], upToIndex?: number): MvuData | undefined {
  const end = typeof upToIndex === 'number' ? Math.min(upToIndex, messages.length - 1) : messages.length - 1;
  for (let i = end; i >= 0; i--) {
    if (messages[i]?.mvuData) return messages[i].mvuData;
  }
  return undefined;
}
