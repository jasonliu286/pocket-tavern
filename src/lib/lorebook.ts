import type { LorebookEntry } from '../types/tavern';
import { substituteMacros, type MacroContext } from './macros';

export interface DepthLoreItem {
  depth: number;
  role: 'system' | 'user' | 'assistant';
  content: string;
  order: number;
  title: string;
}

export interface LorebookScanResult {
  beforeChar: string[];
  afterChar: string[];
  atDepth: DepthLoreItem[];
  activatedTitles: string[];
  rawActivated?: LorebookEntry[];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchKey(text: string, key: string, caseSensitive: boolean, wholeWord: boolean): boolean {
  const trimmed = key.trim();
  if (!trimmed) return false;

  // 支持 /regex/flags 格式关键词
  if (trimmed.startsWith('/') && trimmed.lastIndexOf('/') > 0) {
    const lastSlash = trimmed.lastIndexOf('/');
    const pattern = trimmed.slice(1, lastSlash);
    const flags = trimmed.slice(lastSlash + 1);
    try {
      const re = new RegExp(pattern, flags);
      return re.test(text);
    } catch {
      // 降级为普通匹配
    }
  }

  if (wholeWord) {
    try {
      const flags = caseSensitive ? '' : 'i';
      const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(trimmed)}(?![\\p{L}\\p{N}_])`, `${flags}u`);
      return re.test(text);
    } catch {
      // 降级
    }
  }

  if (caseSensitive) {
    return text.includes(trimmed);
  }
  return text.toLowerCase().includes(trimmed.toLowerCase());
}

function isEntryTriggered(entry: LorebookEntry, scanText: string): boolean {
  if (!entry.enabled) return false;
  if ((entry.comment || '').toLowerCase().includes('[initvar]')) return false;
  if (entry.constant) return true;
  if (!entry.keys || entry.keys.length === 0) return false;

  const caseSens = Boolean(entry.case_sensitive);
  const wholeWord = Boolean(entry.match_whole_words);

  const primaryHit = entry.keys.some((k) => matchKey(scanText, k, caseSens, wholeWord));
  if (!primaryHit) return false;

  if (entry.selective && entry.secondary_keys && entry.secondary_keys.length > 0) {
    const logic = entry.extensions?.selectiveLogic ?? 0; // 0 = AND_ANY, 1 = NOT_ALL, 2 = NOT_ANY, 3 = AND_ALL
    const hits = entry.secondary_keys.map((k) => matchKey(scanText, k, caseSens, wholeWord));
    if (logic === 0) return hits.some(Boolean);
    if (logic === 1) return !hits.every(Boolean);
    if (logic === 2) return !hits.some(Boolean);
    if (logic === 3) return hits.every(Boolean);
  }

  return true;
}

function getEntryPlacement(entry: LorebookEntry): 'before_char' | 'after_char' | 'at_depth' {
  const extPos = entry.extensions?.position;
  if (typeof extPos === 'number') {
    if (extPos === 0) return 'before_char';
    if (extPos === 1) return 'after_char';
    if (extPos === 4) return 'at_depth';
    if (extPos === 2 || extPos === 3) return 'before_char';
  }
  if (entry.position === 'before_char' || entry.position === 0) return 'before_char';
  if (entry.position === 'after_char' || entry.position === 1) return 'after_char';
  if (entry.position === 'at_depth' || entry.position === 4) return 'at_depth';
  return 'after_char';
}

function mapRole(roleNum: unknown): 'system' | 'user' | 'assistant' {
  if (roleNum === 1) return 'user';
  if (roleNum === 2) return 'assistant';
  return 'system';
}

export function scanLorebook(
  entries: LorebookEntry[],
  recentMessagesText: string,
  macroCtx: MacroContext
): LorebookScanResult {
  if (!entries || entries.length === 0) {
    return { beforeChar: [], afterChar: [], atDepth: [], activatedTitles: [], rawActivated: [] };
  }

  const activatedIndices = new Set<number>();
  const activatedEntries: LorebookEntry[] = [];
  let currentScanText = recentMessagesText;

  // 最多 3 轮递归扫描（按数组下标去重，避免多本世界书合并时 entry.id 冲突）
  for (let pass = 0; pass < 3; pass++) {
    let addedText = '';
    for (let idx = 0; idx < entries.length; idx++) {
      if (activatedIndices.has(idx)) continue;
      const entry = entries[idx];
      if (pass > 0 && entry.extensions?.exclude_recursion) continue;
      if (isEntryTriggered(entry, currentScanText)) {
        activatedIndices.add(idx);
        activatedEntries.push(entry);
        if (!entry.extensions?.prevent_recursion && entry.content) {
          addedText += '\n' + entry.content;
        }
      }
    }
    if (!addedText) break;
    currentScanText += addedText;
  }

  activatedEntries.sort((a, b) => (a.insertion_order ?? 100) - (b.insertion_order ?? 100));

  const beforeChar: string[] = [];
  const afterChar: string[] = [];
  const atDepth: DepthLoreItem[] = [];
  const activatedTitles: string[] = [];

  for (const entry of activatedEntries) {
    const content = substituteMacros(entry.content || '', macroCtx).trim();
    if (!content) continue;
    const title = entry.comment || entry.keys.join(', ') || `条目#${entry.id}`;
    activatedTitles.push(title);

    const placement = getEntryPlacement(entry);
    if (placement === 'before_char') {
      beforeChar.push(content);
    } else if (placement === 'after_char') {
      afterChar.push(content);
    } else {
      atDepth.push({
        depth: typeof entry.extensions?.depth === 'number' ? entry.extensions.depth : 4,
        role: mapRole(entry.extensions?.role),
        content,
        order: entry.insertion_order ?? 100,
        title,
      });
    }
  }

  return { beforeChar, afterChar, atDepth, activatedTitles, rawActivated: activatedEntries };
}
