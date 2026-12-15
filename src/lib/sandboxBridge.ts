import type { CharacterCard, ChatMessage, LorebookEntry } from '../types/tavern';

export interface SandboxSnapshot {
  card: CharacterCard;
  messages: ChatMessage[];
  currentMessageId: number;
  chatVariables: Record<string, unknown>;
  globalVariables: Record<string, unknown>;
}

/**
 * 构造注入给状态栏/开场白 iframe 的轻量级 TavernHelper + Mvu + jQuery + Lodash 运行时脚本
 */
export function buildSandboxSrcDoc(rawHtml: string, snapshot: SandboxSnapshot, frameId: string): string {
  const serializedSnapshot = JSON.stringify({
    frameId,
    currentMessageId: snapshot.currentMessageId,
    lastMessageId: Math.max(0, snapshot.messages.length - 1),
    chatVariables: snapshot.chatVariables,
    globalVariables: snapshot.globalVariables,
    lorebookEntries: snapshot.card.character_book?.entries || [],
    messages: snapshot.messages.map((m, idx) => ({
      message_id: idx,
      role: m.role,
      name: m.name || (m.role === 'user' ? '用户' : snapshot.card.name),
      message: m.swipes?.[m.swipeId] ?? m.content,
      swipes: m.swipes?.length ? m.swipes : [m.content],
      swipe_id: m.swipeId ?? 0,
      is_hidden: Boolean(m.isHidden),
      data: m.mvuData || {},
      extra: {},
    })),
  }).replace(/<\/script>/gi, '<\\/script>');

  const bridgeScript = `
<script>
(function() {
  const __STATE__ = ${serializedSnapshot};
  const __LISTENERS__ = {};
  const __FRAME_ID__ = __STATE__.frameId;

  function clone(v) {
    try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
  }

  function postAction(action, payload) {
    window.parent.postMessage({
      __pocketTavern: true,
      frameId: __FRAME_ID__,
      action: action,
      payload: payload
    }, '*');
  }

  // 解析范围: 0, '0-5', '-1'
  function getChatMessages(range, options) {
    options = options || {};
    const msgs = __STATE__.messages;
    if (!msgs || msgs.length === 0) return [];
    let start = 0;
    let end = msgs.length - 1;
    if (typeof range === 'number') {
      const idx = range < 0 ? msgs.length + range : range;
      start = idx; end = idx;
    } else if (typeof range === 'string') {
      if (range.includes('-')) {
        const parts = range.split('-');
        start = Number(parts[0]);
        end = Number(parts[1]);
      } else {
        const idx = Number(range);
        start = idx; end = idx;
      }
    }
    let sliced = msgs.slice(Math.max(0, start), Math.min(msgs.length - 1, end) + 1);
    if (options.role && options.role !== 'all') {
      sliced = sliced.filter(m => m.role === options.role);
    }
    if (!options.include_swipes) {
      sliced = sliced.map(m => {
        const copy = clone(m);
        delete copy.swipes;
        return copy;
      });
    } else {
      sliced = clone(sliced);
    }
    return sliced;
  }

  function setChatMessage(content, messageId, options) {
    if (typeof messageId === 'number' && __STATE__.messages[messageId]) {
      __STATE__.messages[messageId].message = content;
      if (options && typeof options.swipe_id === 'number') {
        __STATE__.messages[messageId].swipe_id = options.swipe_id;
      }
    }
    postAction('setChatMessage', { content, messageId, options: options || {} });
  }

  function setChatMessages(updates, options) {
    postAction('setChatMessages', { updates, options: options || {} });
  }

  function getCurrentMessageId() {
    return __STATE__.currentMessageId;
  }

  function getLastMessageId() {
    return __STATE__.lastMessageId;
  }

  function getVariables(options) {
    options = options || {};
    if (options.type === 'global') return clone(__STATE__.globalVariables || {});
    if (options.type === 'message') {
      const id = options.message_id === 'latest' || options.message_id === undefined
        ? __STATE__.lastMessageId
        : Number(options.message_id);
      const msg = __STATE__.messages[id];
      return clone((msg && msg.data) || {});
    }
    return clone(__STATE__.chatVariables || {});
  }

  function replaceVariables(vars, options) {
    options = options || {};
    if (options.type === 'message') {
      const id = options.message_id === 'latest' || options.message_id === undefined
        ? __STATE__.lastMessageId
        : Number(options.message_id);
      if (__STATE__.messages[id]) {
        __STATE__.messages[id].data = clone(vars);
      }
    } else if (options.type === 'global') {
      __STATE__.globalVariables = clone(vars);
    } else {
      __STATE__.chatVariables = clone(vars);
    }
    postAction('replaceVariables', { vars, options });
  }

  function insertOrAssignVariables(vars, options) {
    const cur = getVariables(options);
    const merged = Object.assign({}, cur, vars);
    replaceVariables(merged, options);
    return merged;
  }

  function getLorebookEntries() {
    return clone(__STATE__.lorebookEntries || []);
  }

  function setLorebookEntries(entries) {
    postAction('setLorebookEntries', { entries });
  }

  function eventOn(name, cb) {
    if (!__LISTENERS__[name]) __LISTENERS__[name] = [];
    __LISTENERS__[name].push(cb);
  }

  function eventOnce(name, cb) {
    const wrapper = function() {
      cb.apply(null, arguments);
      __LISTENERS__[name] = (__LISTENERS__[name] || []).filter(fn => fn !== wrapper);
    };
    eventOn(name, wrapper);
  }

  function eventEmit(name, data) {
    (__LISTENERS__[name] || []).forEach(fn => {
      try { fn(data); } catch (e) { console.error(e); }
    });
  }

  function triggerSlash(command) {
    postAction('triggerSlash', { command: String(command || '') });
    return Promise.resolve('');
  }

  const Mvu = {
    events: {
      VARIABLE_INITIALIZED: 'mvu_variable_initialized',
      VARIABLE_UPDATE_STARTED: 'mvu_variable_update_started',
      VARIABLE_UPDATE_ENDED: 'mvu_variable_update_ended',
    },
    getMvuData: function(options) {
      options = options || {};
      const id = options.message_id === 'latest' || options.message_id === undefined
        ? __STATE__.lastMessageId
        : Number(options.message_id);
      const msg = __STATE__.messages[id];
      return clone((msg && msg.data && msg.data.stat_data ? msg.data : { stat_data: {} }));
    },
    replaceMvuData: function(data, options) {
      options = options || {};
      const id = options.message_id === 'latest' || options.message_id === undefined
        ? __STATE__.lastMessageId
        : Number(options.message_id);
      if (__STATE__.messages[id]) {
        __STATE__.messages[id].data = clone(data);
      }
      postAction('replaceMvuData', { data, options });
    },
    registerMvuSchema: function() {},
  };

  const TavernHelper = {
    getChatMessages,
    setChatMessage,
    setChatMessages,
    getCurrentMessageId,
    getLastMessageId,
    getVariables,
    replaceVariables,
    insertOrAssignVariables,
    getLorebookEntries,
    setLorebookEntries,
    eventOn,
    eventOnce,
    eventEmit,
    triggerSlash,
  };

  window.TavernHelper = TavernHelper;
  window.Mvu = Mvu;
  window.getChatMessages = getChatMessages;
  window.setChatMessage = setChatMessage;
  window.setChatMessages = setChatMessages;
  window.getCurrentMessageId = getCurrentMessageId;
  window.getLastMessageId = getLastMessageId;
  window.getVariables = getVariables;
  window.replaceVariables = replaceVariables;
  window.insertOrAssignVariables = insertOrAssignVariables;
  window.getLorebookEntries = getLorebookEntries;
  window.setLorebookEntries = setLorebookEntries;
  window.eventOn = eventOn;
  window.eventOnce = eventOnce;
  window.eventEmit = eventEmit;
  window.triggerSlash = triggerSlash;
  window.registerMvuSchema = Mvu.registerMvuSchema;

  // 允许卡内脚本通过 window.parent 兜底调用
  try {
    if (window.parent === window) {}
  } catch (e) {}

  // 自动通知父窗口调整 iframe 高度
  function notifyHeight() {
    const h = Math.max(
      document.documentElement ? document.documentElement.scrollHeight : 0,
      document.body ? document.body.scrollHeight : 0
    );
    if (h > 0) {
      postAction('resize', { height: h });
    }
  }
  window.addEventListener('load', function() {
    notifyHeight();
    setTimeout(notifyHeight, 250);
    setTimeout(notifyHeight, 900);
  });
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(notifyHeight);
    document.addEventListener('DOMContentLoaded', function() {
      if (document.body) ro.observe(document.body);
      notifyHeight();
    });
  }
})();
</script>
<!-- 注入 jQuery & Lodash 兼容远程状态栏（如 $.load / _.get / _.clamp） -->
<script src="https://cdn.jsdelivr.net/npm/jquery@3.7.1/dist/jquery.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/lodash@4.17.21/lodash.min.js"></script>
<style>
  @font-face {
    font-family: "TsangerJinKai";
    src: url("https://cdn.jsdelivr.net/gh/tw93/Kami@main/assets/fonts/TsangerJinKai02-W04.ttf") format("truetype");
    font-weight: 400;
    font-style: normal;
    font-display: swap;
  }
  html, body {
    margin: 0;
    padding: 0;
    background: transparent;
    color: #e2e8f0;
    font-family: "TsangerJinKai", "仓耳今楷", "TsangerJinKai02-W04", "LXGW WenKai", "Kaiti SC", STKaiti, KaiTi, serif;
  }
</style>
`;

  const trimmed = rawHtml.trim();
  if (/<head[\s>]/i.test(trimmed)) {
    return trimmed.replace(/<head[^>]*>/i, (m) => `${m}\n${bridgeScript}`);
  }
  if (/<html[\s>]/i.test(trimmed)) {
    return trimmed.replace(/<html[^>]*>/i, (m) => `${m}\n<head>${bridgeScript}</head>`);
  }
  if (/<body[\s>]/i.test(trimmed)) {
    return `<!DOCTYPE html><html><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" />${bridgeScript}</head>${trimmed}</html>`;
  }
  return `<!DOCTYPE html><html><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" />${bridgeScript}</head><body>${trimmed}</body></html>`;
}

export interface RenderedSegment {
  type: 'html-sandbox' | 'markdown';
  content: string;
}

/**
 * 拆分文本中的 ```html 代码块或完整 <html>/<body>/<style>+<script> 状态栏段落，实现安全沙盒隔离渲染
 */
export function splitMessageIntoSegments(displayText: string): RenderedSegment[] {
  if (!displayText) return [];
  const trimmed = displayText.trim();

  // 若整段本身就是完整 HTML 文档（如某些正则整体替换出的状态栏）
  if (
    /^<!doctype\s+html/i.test(trimmed) ||
    /^<html[\s>]/i.test(trimmed) ||
    (/^<body[\s>]/i.test(trimmed) && /<\/body>/i.test(trimmed))
  ) {
    return [{ type: 'html-sandbox', content: trimmed }];
  }

  const segments: RenderedSegment[] = [];
  // 匹配 ```html ... ``` 代码块或含 <style>/<script> 的自包含状态栏容器
  const fenceRegex = /```html\s*\n([\s\S]*?)```/gi;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRegex.exec(displayText)) !== null) {
    const before = displayText.slice(lastIdx, match.index).trim();
    if (before) {
      segments.push(...splitInlineStyledBlocks(before));
    }
    const htmlCode = (match[1] || '').trim();
    if (htmlCode) {
      segments.push({ type: 'html-sandbox', content: htmlCode });
    }
    lastIdx = match.index + match[0].length;
  }

  const tail = displayText.slice(lastIdx).trim();
  if (tail) {
    segments.push(...splitInlineStyledBlocks(tail));
  }

  return segments;
}

function splitInlineStyledBlocks(text: string): RenderedSegment[] {
  // 若某段内直接包含 <style>...</style> 或 <script>...</script>（例如 《庚子国变》 和 《道渊》 正则输出）
  const hasStyle = /<style[\s>][\s\S]*?<\/style>/i.test(text);
  const hasScript = /<script[\s>][\s\S]*?<\/script>/i.test(text);
  if (hasStyle || hasScript) {
    // 尽量只把含 HTML/style/script 的部分放进沙盒，保留前面的纯小说正文
    const firstTagMatch = text.match(/<(?:div|style|script|section|table|html|body|link)[\s>]/i);
    if (firstTagMatch && typeof firstTagMatch.index === 'number' && firstTagMatch.index > 0) {
      const prose = text.slice(0, firstTagMatch.index).trim();
      const htmlPart = text.slice(firstTagMatch.index).trim();
      const res: RenderedSegment[] = [];
      if (prose) res.push({ type: 'markdown', content: prose });
      if (htmlPart) res.push({ type: 'html-sandbox', content: htmlPart });
      return res;
    }
    return [{ type: 'html-sandbox', content: text }];
  }
  return [{ type: 'markdown', content: text }];
}
