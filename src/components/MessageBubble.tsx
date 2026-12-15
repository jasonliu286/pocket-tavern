import { useMemo, useState, type CSSProperties } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import {
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Edit3,
  RefreshCw,
  Trash2,
  Brain,
  Check,
  X,
} from 'lucide-react';
import type { AppTheme, CharacterCard, ChatMessage, RegexScript } from '../types/tavern';
import { applyRegexScripts } from '../lib/regexEngine';
import { substituteMacros, type MacroContext } from '../lib/macros';
import { splitMessageIntoSegments, type SandboxSnapshot } from '../lib/sandboxBridge';
import { argbIntToCss } from '../lib/themeParser';
import { SandboxFrame, type SandboxActionEvent } from './SandboxFrame';

interface MessageBubbleProps {
  message: ChatMessage;
  messageIndex: number;
  allMessages: ChatMessage[];
  card: CharacterCard;
  extraRegexScripts?: RegexScript[];
  activeTheme?: AppTheme | null;
  userName: string;
  userPersona: string;
  chatVariables: Record<string, unknown>;
  globalVariables: Record<string, unknown>;
  isStreaming?: boolean;
  onSwipe: (msgId: string, dir: -1 | 1) => void;
  onEdit: (msgId: string, newContent: string) => void;
  onDelete: (msgId: string) => void;
  onRegenerate?: (msgId: string) => void;
  onSandboxAction: (event: SandboxActionEvent) => void;
}

marked.setOptions({
  breaks: true,
  gfm: true,
});

export function MessageBubble({
  message,
  messageIndex,
  allMessages,
  card,
  extraRegexScripts = [],
  activeTheme,
  userName,
  userPersona,
  chatVariables,
  globalVariables,
  isStreaming,
  onSwipe,
  onEdit,
  onDelete,
  onRegenerate,
  onSandboxAction,
}: MessageBubbleProps) {
  const [showRaw, setShowRaw] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState('');
  const [copied, setCopied] = useState(false);
  const [reasoningOpen, setReasoningOpen] = useState(false);

  const isUser = message.role === 'user';
  const activeText =
    message.swipes && message.swipes.length > 0
      ? (message.swipes[message.swipeId] ?? message.content)
      : message.content;

  const macroCtx: MacroContext = useMemo(
    () => ({
      userName,
      charName: card.name,
      userPersona,
      chatVariables,
      globalVariables,
      mvuStatData: message.mvuData?.stat_data,
    }),
    [userName, card.name, userPersona, chatVariables, globalVariables, message.mvuData]
  );

  const mergedRegexScripts = useMemo(
    () => [...extraRegexScripts, ...card.regex_scripts],
    [extraRegexScripts, card.regex_scripts]
  );

  const displayText = useMemo(() => {
    if (showRaw) return activeText;
    let sourceText = activeText;
    const hasStatusPlaceholderRegex = mergedRegexScripts.some(
      (r) => !r.disabled && r.findRegex.includes('StatusPlaceHolderImpl')
    );
    if (
      !isUser &&
      !isStreaming &&
      messageIndex > 0 &&
      hasStatusPlaceholderRegex &&
      !/<StatusPlaceHolderImpl\s*\/>/i.test(sourceText) &&
      !/<OpeningPlaceHolder\s*\/>/i.test(sourceText) &&
      !sourceText.includes('[重塑仙缘]')
    ) {
      sourceText = `${sourceText}\n<StatusPlaceHolderImpl/>`;
    }
    const afterRegex = applyRegexScripts(sourceText, mergedRegexScripts, {
      placement: isUser ? 1 : 2,
      mode: 'display',
      depth: Math.max(0, allMessages.length - 1 - messageIndex),
      macroCtx,
    });
    return substituteMacros(afterRegex, macroCtx);
  }, [showRaw, activeText, mergedRegexScripts, isUser, isStreaming, allMessages.length, messageIndex, macroCtx]);

  const segments = useMemo(() => {
    if (showRaw) return [];
    if (isStreaming && /<(?:script|style)[\s>]/i.test(displayText) && !/<\/(?:script|style)>/i.test(displayText)) {
      return [{ type: 'markdown' as const, content: displayText }];
    }
    return splitMessageIntoSegments(displayText);
  }, [showRaw, isStreaming, displayText]);

  const sandboxSnapshot: SandboxSnapshot = useMemo(
    () => ({
      card,
      messages: allMessages,
      currentMessageId: messageIndex,
      chatVariables,
      globalVariables,
    }),
    [card, allMessages, messageIndex, chatVariables, globalVariables]
  );

  // 计算主题气泡与字体样式（仅在激活非 custom_css 主题或存在 bubble 配置时应用）
  const themeBubbleStyle: CSSProperties | undefined = useMemo(() => {
    if (!activeTheme) return undefined;
    // 若主题自带大量 customCss（如 极简薄巧），交由 scoped CSS 控制
    if (activeTheme.customCss && activeTheme.customCss.trim().length > 50) return undefined;
    const cfg = activeTheme.config;
    const bubble = isUser ? cfg.user_bubble : cfg.character_bubble;
    const font = isUser ? cfg.user_bubble_font : cfg.character_bubble_font;
    const style: CSSProperties = {};
    const bg = argbIntToCss(bubble?.color);
    const fg = argbIntToCss(font?.color);
    if (bg && cfg.bubble_display_type !== 'flat') {
      style.backgroundColor = bg;
      style.padding = '12px 15px';
      if (typeof bubble?.radius === 'number') {
        style.borderRadius = `${Math.max(4, bubble.radius * 2)}px`;
      }
    }
    if (fg) style.color = fg;
    if (typeof font?.fontSize === 'number') style.fontSize = `${font.fontSize}px`;
    return style;
  }, [activeTheme, isUser]);

  const isRightAlignedBubble = useMemo(() => {
    if (!activeTheme || (activeTheme.customCss && activeTheme.customCss.trim().length > 50)) {
      return false;
    }
    const bubble = isUser ? activeTheme.config.user_bubble : activeTheme.config.character_bubble;
    return bubble?.alignment === 'right';
  }, [activeTheme, isUser]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(activeText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const startEdit = () => {
    setEditDraft(activeText);
    setIsEditing(true);
  };

  const saveEdit = () => {
    onEdit(message.id, editDraft);
    setIsEditing(false);
  };

  const swipeCount = message.swipes?.length || 1;
  const swipeIdx = message.swipeId || 0;

  return (
    <div
      className={`group flex gap-3 px-3 py-4 sm:px-5 ${
        activeTheme ? '' : isUser ? 'bg-slate-900/35' : 'bg-transparent'
      } ${isRightAlignedBubble ? 'flex-row-reverse' : ''}`}
    >
      {/* 头像 */}
      <div className={`shrink-0 pt-0.5 ${isUser ? 'tav-user-avatar' : 'tav-avatar'}`}>
        {isUser ? (
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600/30 text-sm font-semibold text-indigo-200 ring-1 ring-indigo-500/40">
            {(userName || '我').slice(0, 1)}
          </div>
        ) : card.avatarDataUrl ? (
          <img
            src={card.avatarDataUrl}
            alt={card.name}
            className="h-9 w-9 rounded-xl object-cover ring-1 ring-slate-700"
          />
        ) : (
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600/25 text-sm font-semibold text-emerald-200 ring-1 ring-emerald-500/30">
            {card.name.slice(0, 1)}
          </div>
        )}
      </div>

      {/* 主体 */}
      <div className={`min-w-0 flex-1 ${isRightAlignedBubble ? 'flex flex-col items-end' : ''}`}>
        <div
          className={`mb-1.5 flex w-full flex-wrap items-center justify-between gap-2 ${
            isUser ? 'tav-user-bubble-header' : 'tav-bubble-header'
          } ${isRightAlignedBubble ? 'flex-row-reverse' : ''}`}
        >
          <div className="flex items-center gap-2">
            <span
              className={`tav-speaker-name text-sm font-semibold ${
                activeTheme ? '' : 'text-slate-200'
              }`}
            >
              {isUser ? userName || '旅人' : card.name}
            </span>
            <span className="text-[11px] opacity-55">#{messageIndex}</span>
            {swipeCount > 1 && (
              <div className="flex items-center gap-0.5 rounded-lg bg-slate-800/80 px-1.5 py-0.5 text-xs text-slate-300 ring-1 ring-slate-700/70">
                <button
                  type="button"
                  onClick={() => onSwipe(message.id, -1)}
                  className="rounded p-0.5 hover:bg-slate-700"
                  title="上一页"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="px-1 font-mono text-[11px]">
                  {swipeIdx + 1}/{swipeCount}
                </span>
                <button
                  type="button"
                  onClick={() => onSwipe(message.id, 1)}
                  className="rounded p-0.5 hover:bg-slate-700"
                  title="下一页"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* 操作按钮 */}
          {!isStreaming && !isEditing && (
            <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
              <button
                type="button"
                onClick={() => setShowRaw((v) => !v)}
                className={`rounded-md p-1.5 text-xs transition ${
                  showRaw
                    ? 'bg-indigo-600/30 text-indigo-300'
                    : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
                }`}
                title={showRaw ? '切回渲染视图' : '查看原始文本'}
              >
                <Code2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleCopy}
                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                title="复制原文"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={startEdit}
                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                title="编辑消息"
              >
                <Edit3 className="h-3.5 w-3.5" />
              </button>
              {!isUser && onRegenerate && (
                <button
                  type="button"
                  onClick={() => onRegenerate(message.id)}
                  className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                  title="重新生成 / 新建分支"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => onDelete(message.id)}
                className="rounded-md p-1.5 text-slate-400 hover:bg-rose-950/60 hover:text-rose-300"
                title="删除此消息"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* 深度思考折叠 */}
        {message.reasoning && (
          <div className="tav-message-reasoning mb-2.5 w-full rounded-lg border border-slate-700/60 bg-slate-900/70">
            <button
              type="button"
              onClick={() => setReasoningOpen((v) => !v)}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-400 hover:text-slate-200"
            >
              <Brain className="h-3.5 w-3.5 text-indigo-400" />
              <span>思考过程（{message.reasoning.length} 字）</span>
              <span className="ml-auto text-[11px]">{reasoningOpen ? '收起' : '展开'}</span>
            </button>
            {reasoningOpen && (
              <div className="border-t border-slate-800 px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap text-slate-400">
                {message.reasoning}
              </div>
            )}
          </div>
        )}

        {/* 编辑状态 */}
        {isEditing ? (
          <div className="w-full space-y-2">
            <textarea
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              rows={6}
              className="w-full rounded-xl border border-indigo-500/50 bg-slate-950 p-3 text-sm text-slate-100 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
              >
                <X className="h-3.5 w-3.5" /> 取消
              </button>
              <button
                type="button"
                onClick={saveEdit}
                className="flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
              >
                <Check className="h-3.5 w-3.5" /> 保存修改
              </button>
            </div>
          </div>
        ) : showRaw ? (
          <pre className="w-full overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs leading-relaxed whitespace-pre-wrap text-slate-300">
            {activeText}
          </pre>
        ) : (
          <div
            className={`${isUser ? 'tav-user-bubble' : 'tav-bubble'} ${
              isRightAlignedBubble ? 'max-w-[85%]' : 'w-full'
            }`}
          >
            <div className={isUser ? 'tav-user-bubble-content' : 'tav-bubble-content'}>
              <div
                style={themeBubbleStyle}
                className={`${
                  isUser ? 'tav-user-bubble-content-body' : 'tav-bubble-content-body'
                } space-y-2 text-[15px] ${activeTheme ? '' : 'text-slate-200'}`}
              >
                {segments.map((seg, idx) =>
                  seg.type === 'html-sandbox' ? (
                    <SandboxFrame
                      key={`${message.id}-sb-${idx}`}
                      html={seg.content}
                      snapshot={sandboxSnapshot}
                      onAction={onSandboxAction}
                    />
                  ) : (
                    <div
                      key={`${message.id}-md-${idx}`}
                      className="tav-message-content prose-tavern break-words"
                      dangerouslySetInnerHTML={{
                        __html: DOMPurify.sanitize(marked.parse(seg.content) as string, {
                          ADD_TAGS: ['details', 'summary'],
                          ADD_ATTR: ['open'],
                        }),
                      }}
                    />
                  )
                )}
                {isStreaming && !activeText && (
                  <span className="inline-block h-4 w-2 animate-pulse rounded bg-indigo-400" />
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
