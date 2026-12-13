import type { RegexScript } from '../types/tavern';
import { substituteMacros, type MacroContext } from './macros';

function parseRegexString(raw: string): RegExp | null {
  if (!raw) return null;
  if (raw.startsWith('/')) {
    const lastSlash = raw.lastIndexOf('/');
    if (lastSlash > 0) {
      const pattern = raw.slice(1, lastSlash);
      const flags = raw.slice(lastSlash + 1);
      // 浏览器 JS 支持 g, i, m, s, u, y；移除重复或非法标志
      const validFlags = Array.from(new Set(flags.replace(/[^gimsuy]/g, '').split(''))).join('');
      try {
        return new RegExp(pattern, validFlags);
      } catch {
        // 降级
      }
    }
  }
  try {
    return new RegExp(raw, 'g');
  } catch {
    return null;
  }
}

export function applyRegexScripts(
  text: string,
  scripts: RegexScript[],
  options: {
    placement: 1 | 2; // 1=user, 2=assistant
    mode: 'display' | 'prompt';
    depth?: number;
    macroCtx?: MacroContext;
  }
): string {
  if (!text || !scripts || scripts.length === 0) return text;

  let result = text;
  for (const script of scripts) {
    if (script.disabled) continue;
    if (script.placement && script.placement.length > 0 && !script.placement.includes(options.placement)) {
      continue;
    }

    if (options.mode === 'prompt') {
      // 发送给 AI 时：只跑 promptOnly=true，或者既非 markdownOnly 也非 promptOnly 的常规规则
      if (script.markdownOnly && !script.promptOnly) continue;
      if (!script.promptOnly) continue;
    } else {
      // 界面渲染时：跳过纯 promptOnly 规则
      if (script.promptOnly && !script.markdownOnly) continue;
    }

    if (typeof options.depth === 'number') {
      if (typeof script.minDepth === 'number' && options.depth < script.minDepth) continue;
      if (typeof script.maxDepth === 'number' && options.depth > script.maxDepth) continue;
    }

    let findPattern = script.findRegex;
    if (script.substituteRegex && options.macroCtx) {
      findPattern = substituteMacros(findPattern, options.macroCtx);
    }

    const regex = parseRegexString(findPattern);
    if (!regex) continue;

    let replacement = script.replaceString ?? '';
    if (options.macroCtx) {
      replacement = substituteMacros(replacement, options.macroCtx);
    }

    result = result.replace(regex, (...args) => {
      const match = String(args[0] ?? '');
      let trimmedMatch = match;
      if (script.trimStrings && script.trimStrings.length > 0) {
        for (const t of script.trimStrings) {
          if (t) trimmedMatch = trimmedMatch.split(t).join('');
        }
      }
      // 替换 {{match}} 与 $1..$9
      let out = replacement.replace(/\{\{match\}\}/gi, trimmedMatch);
      out = out.replace(/\$(\d)/g, (_, idxStr: string) => {
        const idx = Number(idxStr);
        if (idx === 0) return trimmedMatch;
        const cap = args[idx];
        return typeof cap === 'string' ? cap : '';
      });
      return out;
    });
  }

  return result;
}
