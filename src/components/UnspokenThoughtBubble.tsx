import { useState } from 'react';
import {
  Brain,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Edit3,
  Loader2,
  MessageCircleHeart,
  Plus,
  RefreshCw,
  Star,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type {
  ApiProfile,
  CharacterCard,
  ChatMessage,
  PresetProfile,
} from '../types/tavern';
import {
  deleteThoughtVersionOnMessage,
  generateThoughtForMessage,
  getActiveMessageThought,
  resolveEffectiveProfile,
  saveThoughtVersionOnMessage,
  switchThoughtVersionOnMessage,
  UT_QUICK_REROLL_HINTS,
  type UnspokenThoughtsChatMeta,
  type UnspokenThoughtsSettings,
} from '../lib/unspokenThoughts';

interface UnspokenThoughtBubbleProps {
  message: ChatMessage;
  messageIndex: number;
  allMessages: ChatMessage[];
  card: CharacterCard;
  preset: PresetProfile | null;
  userName: string;
  userPersona: string;
  utSettings: UnspokenThoughtsSettings;
  chatMeta: UnspokenThoughtsChatMeta;
  activeApi: ApiProfile | null;
  proxyAccessPassword: string;
  isStreaming?: boolean;
  isLatestUserMessage?: boolean;
  onUpdateMessage: (updated: ChatMessage) => Promise<void>;
  onToggleFavourite: (messageId: string) => Promise<void>;
  onSaveUtSettings: (patch: Partial<UnspokenThoughtsSettings>) => Promise<void>;
  onShowToast: (msg: string) => void;
}

export function UnspokenThoughtBubble({
  message,
  messageIndex,
  allMessages,
  card,
  preset,
  userName,
  userPersona,
  utSettings,
  chatMeta,
  activeApi,
  proxyAccessPassword,
  isStreaming,
  isLatestUserMessage,
  onUpdateMessage,
  onToggleFavourite,
  onSaveUtSettings,
  onShowToast,
}: UnspokenThoughtBubbleProps) {
  const isUser = message.role === 'user';
  const isSystem = message.role === 'system';

  const [collapsed, setCollapsed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState('');
  const [rerollOpen, setRerollOpen] = useState(false);
  const [hintDraft, setHintDraft] = useState('');
  const [addingChip, setAddingChip] = useState(false);
  const [newChipText, setNewChipText] = useState('');
  const [undoSnapshot, setUndoSnapshot] = useState<ChatMessage | null>(null);

  if (isSystem || isStreaming) return null;

  const { history, activeIndex, current } = getActiveMessageThought(message);
  const { isOff } = resolveEffectiveProfile(card.id, utSettings, chatMeta);
  const userGenerationDisabled = isUser && (utSettings.userThoughtMode === 'off' || chatMeta.chatOffAll);
  const isFav = chatMeta.favourites.includes(message.id);

  // 无想法时的展示策略
  if (!history.length) {
    if (undoSnapshot) {
      return (
        <div className="mt-2 flex items-center gap-2 rounded-xl border border-[#E6E4DE] bg-[#F3F2EE]/80 px-3 py-1.5 text-[11px] text-[#52525B]">
          <span>已移除该条内心想法</span>
          <button
            type="button"
            onClick={() => {
              const snap = undoSnapshot;
              setUndoSnapshot(null);
              void onUpdateMessage(snap);
            }}
            className="inline-flex items-center gap-1 font-medium text-[#8C5122] hover:underline"
          >
            <Undo2 className="h-3 w-3" /> 撤销
          </button>
          <button
            type="button"
            onClick={() => setUndoSnapshot(null)}
            className="ml-auto text-[#A1A1AA] hover:text-[#18181B]"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      );
    }

    if (isUser) {
      if (utSettings.userThoughtMode === 'off' || chatMeta.chatOffAll) return null;
      if (!isLatestUserMessage && utSettings.userThoughtMode === 'button') return null;
    } else if (isOff) {
      return null;
    }

    const handleAddThought = async () => {
      if (busy) return;
      setBusy(true);
      try {
        const text = await generateThoughtForMessage({
          targetIndex: messageIndex,
          messages: allMessages,
          card,
          preset,
          userName,
          userPersona,
          utSettings,
          chatMeta,
          activeApi,
          proxyAccessPassword,
        });
        const updated = saveThoughtVersionOnMessage(message, text, {
          keepInContext: isUser ? !utSettings.hideUserThoughts : utSettings.keepThoughtInContext,
        });
        await onUpdateMessage(updated);
      } catch (err) {
        onShowToast(err instanceof Error ? err.message : '生成想法失败');
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className="mt-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleAddThought()}
          className="inline-flex items-center gap-1 rounded-full border border-[#E4E2DC] bg-[#F3F2EE]/80 px-2.5 py-1 text-[11px] text-[#71717A] transition hover:border-[#CFCAC0] hover:bg-[#EFECE6] hover:text-[#18181B] disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
          {busy ? '正在生成想法…' : '添加想法'}
        </button>
      </div>
    );
  }

  const canReroll = !isUser ? !isOff : !userGenerationDisabled;
  const keepHere = isUser ? !utSettings.hideUserThoughts && utSettings.keepThoughtInContext : utSettings.keepThoughtInContext;

  const handleRerollSubmit = async () => {
    if (busy || !canReroll) return;
    if (history.length >= 5) {
      onShowToast('该消息已达到 5 个想法版本上限，请删除不需要的版本后再试');
      return;
    }
    setBusy(true);
    try {
      const text = await generateThoughtForMessage({
        targetIndex: messageIndex,
        messages: allMessages,
        card,
        preset,
        userName,
        userPersona,
        utSettings,
        chatMeta,
        activeApi,
        proxyAccessPassword,
        hint: hintDraft,
      });
      const updated = saveThoughtVersionOnMessage(message, text, {
        keepInContext: keepHere,
      });
      await onUpdateMessage(updated);
      setRerollOpen(false);
      setHintDraft('');
      setCollapsed(false);
      onShowToast('想法已重新生成');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : '重新生成失败');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEdit = async () => {
    const clean = editDraft.trim();
    if (!clean) return;
    const updated = saveThoughtVersionOnMessage(message, clean, {
      keepInContext: keepHere,
      replaceCurrentIndex: activeIndex,
    });
    await onUpdateMessage(updated);
    setIsEditing(false);
    onShowToast('想法已保存');
  };

  const handleDelete = async () => {
    const prevSnapshot = JSON.parse(JSON.stringify(message)) as ChatMessage;
    const updated = deleteThoughtVersionOnMessage(message, false);
    const remain = getActiveMessageThought(updated).history.length;
    await onUpdateMessage(updated);
    if (remain === 0) {
      setUndoSnapshot(prevSnapshot);
    } else {
      onShowToast('已删除当前版本想法');
    }
  };

  const dynamicQuickHints = [
    ...UT_QUICK_REROLL_HINTS,
    ...(!isUser && userName ? [`关于${userName}`, `不是关于${userName}`] : []),
    ...utSettings.customRerollHints,
  ];

  const appendChipHint = (chip: string) => {
    setHintDraft((prev) => {
      const p = prev.trim();
      if (!p) return chip;
      if (p.includes(chip)) return p;
      return `${p}，${chip}`;
    });
  };

  return (
    <div
      className={`mt-2.5 rounded-xl border ${
        isUser
          ? 'border-dashed border-[#D5D1C8] bg-[#F3F2EE]/75'
          : 'border-[#E4E2DC] bg-[#F7F5F0]'
      } px-3 py-2 text-xs text-[#27272A] transition`}
    >
      {/* 头部栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="flex min-w-0 items-center gap-1.5 text-left text-[11px] font-medium text-[#71717A] hover:text-[#18181B]"
        >
          {isUser ? (
            <MessageCircleHeart className="h-3.5 w-3.5 shrink-0 text-[#8C5122]" />
          ) : (
            <Brain className="h-3.5 w-3.5 shrink-0 text-[#8C5122]" />
          )}
          <span className="truncate">
            {isUser ? `${userName || '我'}的内心想法` : `${card.name}未说出口的想法`}
          </span>
          {collapsed ? (
            <ChevronDown className="h-3 w-3 shrink-0" />
          ) : (
            <ChevronUp className="h-3 w-3 shrink-0" />
          )}
        </button>

        {/* 工具栏 */}
        <div className="flex items-center gap-1 text-[11px] text-[#71717A]">
          {history.length > 1 && (
            <div className="mr-1 flex items-center gap-0.5 rounded-lg border border-[#E4E2DC] bg-white px-1 py-0.5">
              <button
                type="button"
                disabled={activeIndex <= 0}
                onClick={() =>
                  void onUpdateMessage(
                    switchThoughtVersionOnMessage(message, activeIndex - 1, keepHere)
                  )
                }
                className="rounded p-0.5 hover:bg-[#F3F2EE] disabled:opacity-30"
                title="上一版本"
              >
                <ChevronLeft className="h-3 w-3" />
              </button>
              <span className="px-1 text-[10px] font-medium text-[#52525B]">
                {activeIndex + 1}/{history.length}
              </span>
              <button
                type="button"
                disabled={activeIndex >= history.length - 1}
                onClick={() =>
                  void onUpdateMessage(
                    switchThoughtVersionOnMessage(message, activeIndex + 1, keepHere)
                  )
                }
                className="rounded p-0.5 hover:bg-[#F3F2EE] disabled:opacity-30"
                title="下一版本"
              >
                <ChevronRight className="h-3 w-3" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => void onToggleFavourite(message.id)}
            className={`rounded-md p-1 transition hover:bg-[#EAE6DD] ${
              isFav ? 'text-amber-500' : 'text-[#71717A]'
            }`}
            title={isFav ? '取消收藏' : '收藏到想法日志'}
          >
            <Star className={`h-3.5 w-3.5 ${isFav ? 'fill-current' : ''}`} />
          </button>

          {canReroll && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setRerollOpen((v) => !v);
                setIsEditing(false);
              }}
              className={`rounded-md p-1 transition hover:bg-[#EAE6DD] hover:text-[#18181B] disabled:opacity-40 ${
                rerollOpen ? 'bg-[#EAE6DD] text-[#18181B]' : ''
              }`}
              title="重新生成想法（可带提示）"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setEditDraft(current);
              setIsEditing((v) => !v);
              setRerollOpen(false);
              setCollapsed(false);
            }}
            className="rounded-md p-1 transition hover:bg-[#EAE6DD] hover:text-[#18181B]"
            title="编辑想法"
          >
            <Edit3 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void handleDelete()}
            className="rounded-md p-1 transition hover:bg-rose-50 hover:text-rose-600"
            title="删除当前版本"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 正文展示 / 编辑 */}
      {!collapsed && (
        <div className="mt-2">
          {isEditing ? (
            <div className="space-y-2">
              <textarea
                rows={3}
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                className="w-full resize-y rounded-lg border border-[#D5D1C8] bg-white px-2.5 py-2 text-xs leading-relaxed text-[#18181B] focus:border-[#8C5122] focus:outline-none"
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="rounded-lg border border-[#D5D1C8] px-2.5 py-1 text-[11px] text-[#52525B] hover:bg-[#EFECE6]"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveEdit()}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#18181B] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#27272A]"
                >
                  <Check className="h-3 w-3" /> 保存
                </button>
              </div>
            </div>
          ) : (
            <div className="text-[12.5px] leading-relaxed whitespace-pre-wrap text-[#3F3F46] italic">
              {current}
            </div>
          )}

          {/* 重掷引导面板 */}
          {rerollOpen && (
            <div className="mt-2.5 space-y-2 rounded-lg border border-[#E2DFD7] bg-white p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-[#52525B]">
                  引导提示（可选，仅影响本次重掷 · {history.length}/5）
                </span>
                <button
                  type="button"
                  onClick={() => setRerollOpen(false)}
                  className="text-[#A1A1AA] hover:text-[#18181B]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {dynamicQuickHints.map((chip) => {
                  const isCustom = utSettings.customRerollHints.includes(chip);
                  return (
                    <span
                      key={chip}
                      className="inline-flex items-center gap-1 rounded-full border border-[#E4E2DC] bg-[#FAF9F6] px-2 py-0.5 text-[11px] text-[#27272A]"
                    >
                      <button
                        type="button"
                        onClick={() => appendChipHint(chip)}
                        className="hover:text-[#8C5122]"
                      >
                        {chip}
                      </button>
                      {isCustom && (
                        <button
                          type="button"
                          onClick={() =>
                            void onSaveUtSettings({
                              customRerollHints: utSettings.customRerollHints.filter(
                                (c) => c !== chip
                              ),
                            })
                          }
                          className="text-[#A1A1AA] hover:text-rose-600"
                          title="移除标签"
                        >
                          ×
                        </button>
                      )}
                    </span>
                  );
                })}
                {addingChip ? (
                  <span className="inline-flex items-center gap-1">
                    <input
                      type="text"
                      value={newChipText}
                      onChange={(e) => setNewChipText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && newChipText.trim()) {
                          const v = newChipText.trim().slice(0, 20);
                          if (!utSettings.customRerollHints.includes(v)) {
                            void onSaveUtSettings({
                              customRerollHints: [...utSettings.customRerollHints, v],
                            });
                          }
                          setNewChipText('');
                          setAddingChip(false);
                        }
                      }}
                      placeholder="输入标签"
                      className="w-20 rounded border border-[#D5D1C8] px-1.5 py-0.5 text-[11px] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const v = newChipText.trim().slice(0, 20);
                        if (v && !utSettings.customRerollHints.includes(v)) {
                          void onSaveUtSettings({
                            customRerollHints: [...utSettings.customRerollHints, v],
                          });
                        }
                        setNewChipText('');
                        setAddingChip(false);
                      }}
                      className="text-[11px] font-medium text-[#8C5122]"
                    >
                      确定
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingChip(true)}
                    className="rounded-full border border-dashed border-[#D5D1C8] px-2 py-0.5 text-[11px] text-[#71717A] hover:text-[#18181B]"
                  >
                    + 添加
                  </button>
                )}
              </div>

              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={hintDraft}
                  onChange={(e) => setHintDraft(e.target.value)}
                  placeholder="例如：更多渴望、在生自己的气…"
                  className="flex-1 rounded-lg border border-[#D5D1C8] bg-[#FAF9F6] px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#8C5122] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRerollSubmit()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#18181B] px-3 py-1.5 text-[11px] font-medium text-white hover:bg-[#27272A] disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-3 w-3 animate-spin" />}
                  重新生成
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
