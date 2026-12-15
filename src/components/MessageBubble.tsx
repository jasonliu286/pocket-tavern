import { useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import {
  Copy,
  Edit3,
  RefreshCw,
  Trash2,
  Brain,
  Check,
  X,
} from 'lucide-react';
import type {
  ApiProfile,
  CharacterCard,
  ChatMessage,
  PresetProfile,
  RegexScript,
} from '../types/tavern';
import { applyRegexScripts } from '../lib/regexEngine';
import { substituteMacros, type MacroContext } from '../lib/macros';
import { splitMessageIntoSegments, type SandboxSnapshot } from '../lib/sandboxBridge';
import {
  stripThoughtTags,
  type UnspokenThoughtsChatMeta,
  type UnspokenThoughtsSettings,
} from '../lib/unspokenThoughts';
import { SandboxFrame, type SandboxActionEvent } from './SandboxFrame';
import { UnspokenThoughtBubble } from './UnspokenThoughtBubble';

interface MessageBubbleProps {
  message: ChatMessage;
  messageIndex: number;
  allMessages: ChatMessage[];
  card: CharacterCard;
  preset?: PresetProfile | null;
  extraRegexScripts?: RegexScript[];
  userName: string;
  userPersona: string;
  chatVariables: Record<string, unknown>;
  globalVariables: Record<string, unknown>;
  utSettings?: UnspokenThoughtsSettings;
  utChatMeta?: UnspokenThoughtsChatMeta;
  activeApi?: ApiProfile | null;
  proxyAccessPassword?: string;
  isStreaming?: boolean;
  isLatestUserMessage?: boolean;
  onEdit: (msgId: string, newContent: string) => void;
  onDelete: (msgId: string) => void;
  onRegenerate?: (msgId: string) => void;
  onSandboxAction: (event: SandboxActionEvent) => void;
  onUpdateMessage?: (updated: ChatMessage) => Promise<void>;
  onToggleFavouriteThought?: (messageId: string) => Promise<void>;
  onSaveUtSettings?: (patch: Partial<UnspokenThoughtsSettings>) => Promise<void>;
  onShowToast?: (msg: string) => void;
}

marked.setOptions({
  breaks: true,
  gfm: true,
});

const SKIP_TAGS = new Set(['CODE', 'PRE', 'A', 'SCRIPT', 'STYLE', 'Q', 'SUMMARY']);
const HIGHLIGHT_RE = /(“[^”\n]+”|「[^」\n]+」|"[^"\n]+")|(（[^）\n]+）|\([^)\n]+\))/g;

function highlightDialogueAndTone(sanitizedHtml: string): string {
  if (typeof document === 'undefined') return sanitizedHtml;
  const root = document.createElement('div');
  root.innerHTML = sanitizedHtml;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    let parent = node.parentElement;
    let skip = false;
    while (parent && parent !== root) {
      if (SKIP_TAGS.has(parent.tagName)) {
        skip = true;
        break;
      }
      parent = parent.parentElement;
    }
    if (!skip && node.nodeValue && HIGHLIGHT_RE.test(node.nodeValue)) {
      textNodes.push(node as Text);
    }
    HIGHLIGHT_RE.lastIndex = 0;
  }

  for (const tNode of textNodes) {
    const text = tNode.nodeValue || '';
    const frag = document.createDocumentFragment();
    let lastIndex = 0;
    HIGHLIGHT_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = HIGHLIGHT_RE.exec(text)) !== null) {
      if (m.index > lastIndex) {
        frag.appendChild(document.createTextNode(text.slice(lastIndex, m.index)));
      }
      if (m[1]) {
        const qEl = document.createElement('q');
        qEl.textContent = m[1];
        frag.appendChild(qEl);
      } else if (m[2]) {
        const spanEl = document.createElement('span');
        spanEl.className = 'tav-tone';
        spanEl.textContent = m[2];
        frag.appendChild(spanEl);
      }
      lastIndex = m.index + m[0].length;
    }
    if (lastIndex < text.length) {
      frag.appendChild(document.createTextNode(text.slice(lastIndex)));
    }
    tNode.parentNode?.replaceChild(frag, tNode);
  }

  return root.innerHTML;
}

export function MessageBubble({
  message,
  messageIndex,
  allMessages,
  card,
  preset = null,
  extraRegexScripts = [],
  userName,
  userPersona,
  chatVariables,
  globalVariables,
  utSettings,
  utChatMeta,
  activeApi = null,
  proxyAccessPassword = '',
  isStreaming,
  isLatestUserMessage = false,
  onEdit,
  onDelete,
  onRegenerate,
  onSandboxAction,
  onUpdateMessage,
  onToggleFavouriteThought,
  onSaveUtSettings,
  onShowToast,
}: MessageBubbleProps) {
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

  const hideDisplayTags = utSettings?.hideDisplayTags ?? true;

  const displayText = useMemo(() => {
    let sourceText = activeText;
    if (hideDisplayTags) {
      sourceText = stripThoughtTags(sourceText);
      if (isStreaming) {
        sourceText = sourceText.replace(/<thought(?:\s[^>]*)?>[\s\S]*$/i, '').trimEnd();
      }
    }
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
  }, [activeText, hideDisplayTags, mergedRegexScripts, isUser, isStreaming, allMessages.length, messageIndex, macroCtx]);

  const segments = useMemo(() => {
    if (isStreaming && /<(?:script|style)[\s>]/i.test(displayText) && !/<\/(?:script|style)>/i.test(displayText)) {
      return [{ type: 'markdown' as const, content: displayText }];
    }
    return splitMessageIntoSegments(displayText);
  }, [isStreaming, displayText]);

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

  return (
    <div
      className={`mes group flex gap-3.5 px-4 py-5 sm:px-6 ${message.isHidden ? 'opacity-65' : ''}`}
      {...({ mesid: String(messageIndex) } as Record<string, string>)}
    >
      {/* 头像 */}
      <div className={`shrink-0 pt-0.5 ${isUser ? 'tav-user-avatar' : 'tav-avatar'}`}>
        {isUser ? (
          <div className="flex h-8 w-8 items-center justify-center rounded-full border border-[#E4E2DC] bg-[#F3F2EE] text-xs font-semibold text-[#18181B]">
            {(userName || '我').slice(0, 1)}
          </div>
        ) : card.avatarDataUrl ? (
          <img
            src={card.avatarDataUrl}
            alt={card.name}
            className="h-8 w-8 rounded-full object-cover"
          />
        ) : (
          <div className="flex h-8 w-8 items-center justify-center rounded-full border border-[#E4E2DC] bg-[#F3F2EE] text-xs font-semibold text-[#18181B]">
            {card.name.slice(0, 1)}
          </div>
        )}
      </div>

      {/* 主体 */}
      <div className="min-w-0 flex-1">
        <div
          className={`mb-1.5 flex w-full flex-wrap items-center justify-between gap-2 ${
            isUser ? 'tav-user-bubble-header' : 'tav-bubble-header'
          }`}
        >
          <div className="flex items-center gap-2">
            <span className="tav-speaker-name">
              {isUser ? userName || '旅人' : card.name}
            </span>
            <span className="text-[11px] text-[#A1A1AA]">#{messageIndex}</span>
            {message.isHidden && (
              <span className="rounded bg-[#EAE6DD] px-1.5 py-0.5 text-[10px] text-[#71717A]">
                已记忆隐藏
              </span>
            )}
            {Boolean(message.extra?.bbs_omit) && (
              <span className="rounded bg-amber-100/80 px-1.5 py-0.5 text-[10px] text-amber-800">
                番外
              </span>
            )}
          </div>
        </div>

        {/* 深度思考折叠 */}
        {message.reasoning && (
          <div className="mb-2.5 w-full rounded-xl border border-[#E6E4DE] bg-[#F3F2EE]/70">
            <button
              type="button"
              onClick={() => setReasoningOpen((v) => !v)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[#71717A] hover:text-[#18181B]"
            >
              <Brain className="h-3.5 w-3.5" />
              <span>思考过程（{message.reasoning.length} 字）</span>
              <span className="ml-auto text-[11px]">{reasoningOpen ? '收起' : '展开'}</span>
            </button>
            {reasoningOpen && (
              <div className="border-t border-[#E6E4DE] px-3 py-2.5 text-xs leading-relaxed whitespace-pre-wrap text-[#52525B]">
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
              className="w-full rounded-xl border border-[#D5D1C8] bg-white p-3 text-sm text-[#18181B] focus:border-[#A1A1AA] focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="flex items-center gap-1 rounded-lg border border-[#D5D1C8] bg-transparent px-3 py-1.5 text-xs text-[#52525B] hover:bg-[#EFECE6]"
              >
                <X className="h-3.5 w-3.5" /> 取消
              </button>
              <button
                type="button"
                onClick={saveEdit}
                className="flex items-center gap-1 rounded-lg border border-[#D5D1C8] bg-transparent px-3 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#EFECE6]"
              >
                <Check className="h-3.5 w-3.5" /> 保存修改
              </button>
            </div>
          </div>
        ) : (
          <>
            <div
              className={`mes_text w-full ${
                isUser
                  ? 'tav-user-bubble rounded-2xl border border-[#E8E5DD] bg-[#F2F0EA] px-4 py-3 text-[#18181B]'
                  : 'tav-bubble'
              }`}
            >
              <div className={isUser ? 'tav-user-bubble-content' : 'tav-bubble-content'}>
                <div
                  className={`space-y-2 ${
                    isUser ? 'tav-user-bubble-content-body' : 'tav-bubble-content-body'
                  }`}
                >
                  {segments.map((seg, idx) => {
                    if (seg.type === 'html-sandbox') {
                      return (
                        <SandboxFrame
                          key={`${message.id}-sb-${idx}`}
                          html={seg.content}
                          snapshot={sandboxSnapshot}
                          onAction={onSandboxAction}
                        />
                      );
                    }
                    const cleanHtml = DOMPurify.sanitize(marked.parse(seg.content) as string, {
                      ADD_TAGS: ['details', 'summary', 'q'],
                      ADD_ATTR: ['open', 'class'],
                    });
                    const highlightedHtml = highlightDialogueAndTone(cleanHtml);
                    return (
                      <div
                        key={`${message.id}-md-${idx}`}
                        className="tav-message-content prose-tavern break-words"
                        dangerouslySetInnerHTML={{ __html: highlightedHtml }}
                      />
                    );
                  })}
                  {isStreaming && !activeText && (
                    <span className="inline-block h-4 w-2 animate-pulse rounded bg-[#71717A]/40" />
                  )}
                </div>
              </div>
            </div>

            {/* 未说出口的想法（角色 & 玩家消息折叠想法气泡） */}
            {utSettings && utChatMeta && onUpdateMessage && onToggleFavouriteThought && onSaveUtSettings && onShowToast && (
              <UnspokenThoughtBubble
                message={message}
                messageIndex={messageIndex}
                allMessages={allMessages}
                card={card}
                preset={preset}
                userName={userName}
                userPersona={userPersona}
                utSettings={utSettings}
                chatMeta={utChatMeta}
                activeApi={activeApi}
                proxyAccessPassword={proxyAccessPassword}
                isStreaming={isStreaming}
                isLatestUserMessage={isLatestUserMessage}
                onUpdateMessage={onUpdateMessage}
                onToggleFavourite={onToggleFavouriteThought}
                onSaveUtSettings={onSaveUtSettings}
                onShowToast={onShowToast}
              />
            )}

            {/* 左下角操作栏：重新生成 → 修改 → 删除 → 复制 */}
            {!isStreaming && (
              <div className="mt-2 flex items-center justify-start gap-1">
                {!isUser && onRegenerate && (
                  <button
                    type="button"
                    onClick={() => onRegenerate(message.id)}
                    className="rounded-lg p-1.5 text-[#71717A] transition hover:bg-[#EFECE6] hover:text-[#18181B]"
                    title="重新生成"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={startEdit}
                  className="rounded-lg p-1.5 text-[#71717A] transition hover:bg-[#EFECE6] hover:text-[#18181B]"
                  title="修改"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(message.id)}
                  className="rounded-lg p-1.5 text-[#71717A] transition hover:bg-rose-50 hover:text-rose-600"
                  title="删除"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="rounded-lg p-1.5 text-[#71717A] transition hover:bg-[#EFECE6] hover:text-[#18181B]"
                  title="复制"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
