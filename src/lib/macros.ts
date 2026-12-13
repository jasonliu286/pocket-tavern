export interface MacroContext {
  userName: string;
  charName: string;
  userPersona?: string;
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

export function substituteMacros(input: string, ctx: MacroContext): string {
  if (!input || !input.includes('{{')) return input;

  let out = input;

  // 基础静态宏
  const now = new Date();
  const dateStr = now.toLocaleDateString('zh-CN');
  const timeStr = now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

  out = out
    .replace(/\{\{user\}\}/gi, ctx.userName || '旅人')
    .replace(/\{\{char\}\}/gi, ctx.charName || '角色')
    .replace(/\{\{persona\}\}/gi, ctx.userPersona || '')
    .replace(/\{\{date\}\}/gi, dateStr)
    .replace(/\{\{time\}\}/gi, timeStr)
    .replace(/\{\{weekday\}\}/gi, weekdays[now.getDay()]);

  // {{random::a::b::c}} / {{pick::a::b::c}}
  out = out.replace(/\{\{(?:random|pick)::([^}]+)\}\}/gi, (_, body: string) => {
    const items = body.split('::');
    if (!items.length) return '';
    return items[Math.floor(Math.random() * items.length)] ?? '';
  });

  // {{roll:1d20}}
  out = out.replace(/\{\{roll[:：](\d+)d(\d+)\}\}/gi, (_, countStr: string, sidesStr: string) => {
    const count = Math.min(100, Math.max(1, Number(countStr) || 1));
    const sides = Math.max(2, Number(sidesStr) || 6);
    let total = 0;
    for (let i = 0; i < count; i++) {
      total += Math.floor(Math.random() * sides) + 1;
    }
    return String(total);
  });

  // {{setvar::key::val}}
  out = out.replace(/\{\{setvar::([^:}]+)::([^}]*)\}\}/gi, (_, key: string, val: string) => {
    ctx.chatVariables[key.trim()] = val;
    return '';
  });

  // {{addvar::key::delta}}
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

  // {{getvar::key}} / {{getglobalvar::key}}
  out = out.replace(/\{\{getvar::([^}]+)\}\}/gi, (_, key: string) => {
    return formatVarValue(ctx.chatVariables[key.trim()]);
  });
  out = out.replace(/\{\{getglobalvar::([^}]+)\}\}/gi, (_, key: string) => {
    return formatVarValue(ctx.globalVariables[key.trim()]);
  });

  // {{get_message_variable::stat_data.xxx}} / {{format_message_variable::stat_data}}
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

  // {{stat_data}} / {{stat_data.xxx}}
  out = out.replace(/\{\{stat_data(?:\.([^}]+))?\}\}/gi, (_, subPath?: string) => {
    if (!subPath) return formatVarValue(ctx.mvuStatData || {});
    return formatVarValue(getByPath(ctx.mvuStatData, subPath.trim()));
  });

  return out;
}
