export interface MacroContext {
  userName: string;
  charName: string;
  userPersona?: string;
  lastUserMessage?: string;
  lastCharMessage?: string;
  chatVariables: Record<string, unknown>;
  globalVariables: Record<string, unknown>;
  mvuStatData?: Record<string, unknown>;
}

function getByPath(obj: unknown, path: string): unknown {
  if (!obj || typeof obj !== 'object') return undefined;
  const parts = path.split('.').filter(Boolean);
  let cur: unknown = obj;
  for (const p of parts) {
    if (cur && typeof cur === 'object' && p in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[p];
    } else {
      return undefined;
    }
  }
  return cur;
}

function formatVarValue(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}

/**
 * 解析支持嵌套 {{...}} 与换行的 {{setvar::key::value}} / {{setglobalvar::key::value}}
 */
function processSetVarMacros(input: string, ctx: MacroContext): string {
  let out = '';
  let idx = 0;

  while (idx < input.length) {
    const rest = input.slice(idx);
    const match = rest.match(/^\{\{(setvar|setglobalvar)::/i);
    if (!match) {
      const nextOpen = input.indexOf('{{', idx + 1);
      if (nextOpen < 0) {
        out += input.slice(idx);
        break;
      }
      out += input.slice(idx, nextOpen);
      idx = nextOpen;
      continue;
    }

    const kind = match[1].toLowerCase();
    const bodyStart = idx + match[0].length;
    let depth = 1;
    let cursor = bodyStart;
    while (cursor < input.length && depth > 0) {
      if (input[cursor] === '{' && input[cursor + 1] === '{') {
        depth++;
        cursor += 2;
      } else if (input[cursor] === '}' && input[cursor + 1] === '}') {
        depth--;
        if (depth === 0) break;
        cursor += 2;
      } else {
        cursor++;
      }
    }

    if (depth !== 0) {
      // 未闭合则原样保留
      out += input.slice(idx, idx + 2);
      idx += 2;
      continue;
    }

    const body = input.slice(bodyStart, cursor);
    const sep = body.indexOf('::');
    if (sep >= 0) {
      const key = body.slice(0, sep).trim();
      const rawVal = body.slice(sep + 2);
      const resolvedVal = substituteMacros(rawVal, ctx);
      if (kind === 'setglobalvar') {
        ctx.globalVariables[key] = resolvedVal;
      } else {
        ctx.chatVariables[key] = resolvedVal;
      }
    }
    idx = cursor + 2;
  }

  return out;
}

export function substituteMacros(input: string, ctx: MacroContext): string {
  if (!input || !input.includes('{{')) return input;

  let out = input;

  // 1. 移除酒馆注释宏 {{// ... }}
  out = out.replace(/\{\{\/\/[\s\S]*?\}\}/g, '');

  // 2. 基础静态与上下文宏
  const now = new Date();
  const dateStr = now.toLocaleDateString('zh-CN');
  const timeStr = now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

  out = out
    .replace(/\{\{user\}\}/gi, ctx.userName || '旅人')
    .replace(/\{\{char\}\}/gi, ctx.charName || '角色')
    .replace(/\{\{persona\}\}/gi, ctx.userPersona || '')
    .replace(/\{\{lastUserMessage\}\}/gi, ctx.lastUserMessage || '')
    .replace(/\{\{lastCharMessage\}\}/gi, ctx.lastCharMessage || '')
    .replace(/\{\{date\}\}/gi, dateStr)
    .replace(/\{\{time\}\}/gi, timeStr)
    .replace(/\{\{weekday\}\}/gi, weekdays[now.getDay()]);

  // 3. 先处理带嵌套保护的 {{setvar::key::val}}
  if (/\{\{(?:setvar|setglobalvar)::/i.test(out)) {
    out = processSetVarMacros(out, ctx);
  }

  // 4. {{random::a::b::c}} / {{pick::a::b::c}}
  out = out.replace(/\{\{(?:random|pick)::([^}]+)\}\}/gi, (_, body: string) => {
    const items = body.split('::');
    if (!items.length) return '';
    return items[Math.floor(Math.random() * items.length)] ?? '';
  });

  // 5. {{roll:1d20}}
  out = out.replace(/\{\{roll[:：](\d+)d(\d+)\}\}/gi, (_, countStr: string, sidesStr: string) => {
    const count = Math.min(100, Math.max(1, Number(countStr) || 1));
    const sides = Math.max(2, Number(sidesStr) || 6);
    let total = 0;
    for (let i = 0; i < count; i++) {
      total += Math.floor(Math.random() * sides) + 1;
    }
    return String(total);
  });

  // 6. {{addvar::key::delta}}
  out = out.replace(/\{\{addvar::([^:}]+)::([^}]*)\}\}/gi, (_, key: string, delta: string) => {
    const k = key.trim();
    const cur = Number(ctx.chatVariables[k] ?? 0);
    const inc = Number(delta);
    if (!Number.isNaN(cur) && !Number.isNaN(inc)) {
      ctx.chatVariables[k] = cur + inc;
    } else {
      ctx.chatVariables[k] = String(ctx.chatVariables[k] ?? '') + delta;
    }
    return '';
  });

  // 7. {{getvar::key}} / {{getglobalvar::key}}
  out = out.replace(/\{\{getvar::([^}]+)\}\}/gi, (_, key: string) => {
    return formatVarValue(ctx.chatVariables[key.trim()]);
  });
  out = out.replace(/\{\{getglobalvar::([^}]+)\}\}/gi, (_, key: string) => {
    return formatVarValue(ctx.globalVariables[key.trim()]);
  });

  // 8. {{get_message_variable::stat_data.xxx}} / {{format_message_variable::stat_data}}
  out = out.replace(/\{\{(?:get|format)_message_variable::([^}]+)\}\}/gi, (_, rawPath: string) => {
    const path = rawPath.trim();
    if (path === 'stat_data') {
      return formatVarValue(ctx.mvuStatData || {});
    }
    if (path.startsWith('stat_data.')) {
      return formatVarValue(getByPath(ctx.mvuStatData, path.slice('stat_data.'.length)));
    }
    const fromMvu = getByPath(ctx.mvuStatData, path);
    if (fromMvu !== undefined) return formatVarValue(fromMvu);
    return formatVarValue(getByPath(ctx.chatVariables, path));
  });

  // 9. {{stat_data}} / {{stat_data.xxx}}
  out = out.replace(/\{\{stat_data(?:\.([^}]+))?\}\}/gi, (_, subPath?: string) => {
    if (!subPath) return formatVarValue(ctx.mvuStatData || {});
    return formatVarValue(getByPath(ctx.mvuStatData, subPath.trim()));
  });

  // 10. 柏宝书公开宏（若插件已加载则从 STBaiBaiBook API 读取）
  const bbsApi = (
    globalThis as {
      STBaiBaiBook?: {
        getSnapshot?: (opts?: { floor?: number; at?: 'before' | 'after' }) => Record<string, unknown>;
        getHistory?: (opts?: { before?: number }) => { relativeText?: string };
        getInjectedHistory?: () => { relativeText?: string };
        getVar?: (path: string, opts?: { floor?: number; at?: 'before' | 'after' }) => unknown;
        getFloor?: (floor: number) => unknown;
      };
    }
  ).STBaiBaiBook;
  if (bbsApi && /\{\{bbs/i.test(out)) {
    const bbsScalar = (val: unknown): string => {
      if (val === undefined || val === null) return '';
      if (typeof val === 'string') return val;
      if (typeof val === 'number' || typeof val === 'boolean') return String(val);
      try {
        return JSON.stringify(val);
      } catch {
        return String(val);
      }
    };
    const safeBbs = (fn: () => unknown): string => {
      try {
        return bbsScalar(fn());
      } catch {
        return '';
      }
    };
    const parseFloor = (raw?: string): number | undefined => {
      if (!raw || !raw.trim()) return undefined;
      const n = Number(raw.trim());
      return Number.isInteger(n) ? n : undefined;
    };
    const parseAt = (raw?: string): 'before' | 'after' | undefined => {
      if (!raw || !raw.trim()) return undefined;
      const v = raw.trim().toLowerCase();
      return v === 'before' || v === 'after' ? v : undefined;
    };

    out = out
      .replace(/\{\{bbsVars\}\}/gi, () => safeBbs(() => bbsApi.getSnapshot?.()?.vars))
      .replace(/\{\{bbsState\}\}/gi, () => safeBbs(() => bbsApi.getSnapshot?.()?.state))
      .replace(/\{\{bbsInjectedHistory\}\}/gi, () => safeBbs(() => bbsApi.getInjectedHistory?.()?.relativeText))
      .replace(/\{\{bbsHistory(?:::([^}]*))?\}\}/gi, (_, beforeRaw?: string) =>
        safeBbs(() => bbsApi.getHistory?.({ before: parseFloor(beforeRaw) })?.relativeText)
      )
      .replace(/\{\{bbsSnapshot(?:::([^:}]+)(?:::([^}]+))?)?\}\}/gi, (_, floorRaw?: string, atRaw?: string) =>
        safeBbs(() => bbsApi.getSnapshot?.({ floor: parseFloor(floorRaw), at: parseAt(atRaw) }))
      )
      .replace(
        /\{\{bbsVar::([^:}]+)(?:::([^:}]+)(?:::([^}]+))?)?\}\}/gi,
        (_, pathRaw: string, floorRaw?: string, atRaw?: string) =>
          safeBbs(() =>
            bbsApi.getVar?.(pathRaw.trim(), { floor: parseFloor(floorRaw), at: parseAt(atRaw) })
          )
      )
      .replace(/\{\{bbsFloor::([^}]+)\}\}/gi, (_, floorRaw: string) =>
        safeBbs(() => {
          const f = parseFloor(floorRaw);
          return f === undefined ? '' : bbsApi.getFloor?.(f);
        })
      );
  }

  return out;
}
