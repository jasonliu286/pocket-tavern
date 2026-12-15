import { useState } from 'react';
import {
  BookOpen,
  CheckSquare,
  Code,
  Database,
  Download,
  FileText,
  Layers,
  Search,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import type {
  CharacterCard,
  ChatMessage,
  PromptPreviewMessage,
  RegexScript,
  Worldbook,
} from '../types/tavern';
import { exportCardAsJsonBlob } from '../lib/pngParser';
import { getLatestMvuData } from '../lib/mvuEngine';

interface CardInspectorModalProps {
  initialTab?: 'info' | 'lore' | 'regex' | 'mvu' | 'prompt';
  card: CharacterCard;
  messages: ChatMessage[];
  worldbooks: Worldbook[];
  attachedWorldbookIds: string[];
  globalRegexScripts: RegexScript[];
  presetRegexScripts: RegexScript[];
  lastPromptPreview: PromptPreviewMessage[];
  lastActivatedLore: string[];
  onUpdateCard: (next: CharacterCard) => void;
  onSaveWorldbook: (wb: Worldbook) => Promise<void>;
  onToggleAttachWorldbook: (wbId: string) => Promise<void>;
  onToggleGlobalRegex: (id: string) => Promise<void>;
  onTogglePresetRegex: (id: string) => void;
  onUpdateLatestMvu: (nextStatData: Record<string, unknown>) => void;
  onOpenResourceLibrary: (tab: 'presets' | 'worldbooks' | 'regex') => void;
  onClose: () => void;
}

export function CardInspectorModal({
  initialTab = 'lore',
  card,
  messages,
  worldbooks,
  attachedWorldbookIds,
  globalRegexScripts,
  presetRegexScripts,
  lastPromptPreview,
  lastActivatedLore,
  onUpdateCard,
  onSaveWorldbook,
  onToggleAttachWorldbook,
  onToggleGlobalRegex,
  onTogglePresetRegex,
  onUpdateLatestMvu,
  onOpenResourceLibrary,
  onClose,
}: CardInspectorModalProps) {
  const [tab, setTab] = useState<'info' | 'lore' | 'regex' | 'mvu' | 'prompt'>(initialTab);
  const [loreSearch, setLoreSearch] = useState('');
  const [onlyEnabledLore, setOnlyEnabledLore] = useState(false);
  // 'card' 表示当前角色卡自带世界书合集，否则为某个外部 worldbook.id
  const [activeCollectionId, setActiveCollectionId] = useState<string>('card');

  const latestMvu = getLatestMvuData(messages);
  const [mvuDraft, setMvuDraft] = useState(() =>
    JSON.stringify(latestMvu?.stat_data || {}, null, 2)
  );
  const [mvuMsg, setMvuMsg] = useState('');

  const cardLoreEntries = card.character_book?.entries || [];
  const attachedWorldbooks = worldbooks.filter((w) => attachedWorldbookIds.includes(w.id));

  const viewingExternalWb =
    activeCollectionId !== 'card'
      ? worldbooks.find((w) => w.id === activeCollectionId) || null
      : null;

  const currentEntries = viewingExternalWb ? viewingExternalWb.entries : cardLoreEntries;

  const filteredLore = currentEntries.filter((e) => {
    if (onlyEnabledLore && !e.enabled) return false;
    if (!loreSearch.trim()) return true;
    const q = loreSearch.toLowerCase();
    return (
      (e.comment || '').toLowerCase().includes(q) ||
      e.keys.join(',').toLowerCase().includes(q) ||
      e.content.toLowerCase().includes(q)
    );
  });

  const toggleLoreEntry = async (entryId: string | number) => {
    if (viewingExternalWb) {
      await onSaveWorldbook({
        ...viewingExternalWb,
        entries: viewingExternalWb.entries.map((e) =>
          e.id === entryId ? { ...e, enabled: !e.enabled } : e
        ),
      });
      return;
    }
    if (!card.character_book) return;
    onUpdateCard({
      ...card,
      character_book: {
        ...card.character_book,
        entries: card.character_book.entries.map((e) =>
          e.id === entryId ? { ...e, enabled: !e.enabled } : e
        ),
      },
    });
  };

  const setAllCurrentCollection = async (enabled: boolean) => {
    if (viewingExternalWb) {
      await onSaveWorldbook({
        ...viewingExternalWb,
        entries: viewingExternalWb.entries.map((e) => ({ ...e, enabled })),
      });
      return;
    }
    if (!card.character_book) return;
    onUpdateCard({
      ...card,
      character_book: {
        ...card.character_book,
        entries: card.character_book.entries.map((e) => ({ ...e, enabled })),
      },
    });
  };

  const toggleCardRegex = (rxId: string) => {
    onUpdateCard({
      ...card,
      regex_scripts: card.regex_scripts.map((r) =>
        r.id === rxId ? { ...r, disabled: !r.disabled } : r
      ),
    });
  };

  const handleSaveMvu = () => {
    try {
      const parsed = JSON.parse(mvuDraft);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setMvuMsg('必须是 JSON 对象');
        return;
      }
      onUpdateLatestMvu(parsed);
      setMvuMsg('已保存到当前最新楼层变量');
    } catch (err) {
      setMvuMsg(err instanceof Error ? err.message : 'JSON 解析失败');
    }
  };

  const handleExportCard = () => {
    const blob = exportCardAsJsonBlob(card);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${card.name}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const totalLoreCount =
    cardLoreEntries.length + attachedWorldbooks.reduce((s, w) => s + w.entries.length, 0);
  const totalRegexCount =
    card.regex_scripts.length + presetRegexScripts.length + globalRegexScripts.length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm">
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-[#121620] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-3">
            {card.avatarDataUrl ? (
              <img
                src={card.avatarDataUrl}
                alt={card.name}
                className="h-8 w-8 rounded-lg object-cover ring-1 ring-slate-700"
              />
            ) : null}
            <div>
              <h2 className="text-sm font-semibold text-slate-100">{card.name} · 世界书与卡片检视</h2>
              <p className="text-[11px] text-slate-400">
                本局已加入世界书 {totalLoreCount} 条 · 正则 {totalRegexCount} 条
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportCard}
              className="flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
              title="导出为 JSON"
            >
              <Download className="h-3.5 w-3.5" /> 导出JSON
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex overflow-x-auto border-b border-slate-800 bg-slate-900/50 px-4">
          {[
            { id: 'lore' as const, label: `世界书勾选 (${totalLoreCount})`, icon: BookOpen },
            { id: 'regex' as const, label: `正则/脚本 (${totalRegexCount})`, icon: Code },
            { id: 'mvu' as const, label: 'MVU 变量', icon: Database },
            { id: 'info' as const, label: '角色设定', icon: FileText },
            { id: 'prompt' as const, label: 'Prompt 预览', icon: Terminal },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex shrink-0 items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs font-medium transition ${
                  tab === item.id
                    ? 'border-indigo-500 text-indigo-300'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5 text-xs leading-relaxed text-slate-300">
          {tab === 'info' && (
            <div className="space-y-4">
              {card.creator_notes && (
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                  <div className="mb-1 font-semibold text-indigo-300">作者说明</div>
                  <div className="whitespace-pre-wrap text-slate-400">{card.creator_notes}</div>
                </div>
              )}
              <div>
                <div className="mb-1 font-semibold text-slate-200">角色描述 (Description)</div>
                <div className="whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                  {card.description || '（空）'}
                </div>
              </div>
              {card.personality && (
                <div>
                  <div className="mb-1 font-semibold text-slate-200">性格 (Personality)</div>
                  <div className="whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    {card.personality}
                  </div>
                </div>
              )}
              {card.scenario && (
                <div>
                  <div className="mb-1 font-semibold text-slate-200">场景 (Scenario)</div>
                  <div className="whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    {card.scenario}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'lore' && (
            <div className="space-y-4">
              {/* 挂载外部世界书合集 */}
              <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-200">
                    已挂载到当前玩卡的世界书合集（勾选即加入本局）
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenResourceLibrary('worldbooks');
                    }}
                    className="flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] text-indigo-300 hover:bg-slate-700"
                  >
                    <Layers className="h-3 w-3" /> 导入/管理世界书库
                  </button>
                </div>

                {worldbooks.length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    外部世界书库暂为空，可直接勾选下方「本卡自带世界书合集」的词条，或点击右上角导入外部世界书 JSON。
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {worldbooks.map((wb) => {
                      const attached = attachedWorldbookIds.includes(wb.id);
                      const enabledCnt = wb.entries.filter((e) => e.enabled).length;
                      return (
                        <label
                          key={wb.id}
                          className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] transition ${
                            attached
                              ? 'border-indigo-500/60 bg-indigo-500/15 text-indigo-200'
                              : 'border-slate-700/70 bg-slate-900 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={attached}
                            onChange={() => onToggleAttachWorldbook(wb.id)}
                            className="h-3.5 w-3.5 accent-indigo-500"
                          />
                          <span>{wb.name}</span>
                          <span className="text-[10px] opacity-70">
                            ({enabledCnt}/{wb.entries.length})
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 合集切换标签 */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActiveCollectionId('card')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    activeCollectionId === 'card'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-800/80 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  本卡合集：{card.name} ({cardLoreEntries.filter((e) => e.enabled).length}/
                  {cardLoreEntries.length})
                </button>
                {attachedWorldbooks.map((wb) => (
                  <button
                    key={wb.id}
                    type="button"
                    onClick={() => setActiveCollectionId(wb.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      activeCollectionId === wb.id
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-800/80 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    外挂：{wb.name} ({wb.entries.filter((e) => e.enabled).length}/
                    {wb.entries.length})
                  </button>
                ))}
              </div>

              {/* 搜索与批量勾选 */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[180px] flex-1">
                  <Search className="absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={loreSearch}
                    onChange={(e) => setLoreSearch(e.target.value)}
                    placeholder="搜索条目名称、关键词或内容..."
                    className="w-full rounded-xl border border-slate-700 bg-slate-900 py-2 pr-3 pl-9 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <label className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate-800/80 px-2.5 py-2 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={onlyEnabledLore}
                    onChange={(e) => setOnlyEnabledLore(e.target.checked)}
                    className="h-3.5 w-3.5 accent-indigo-500"
                  />
                  仅看已启用
                </label>
                <button
                  type="button"
                  onClick={() => setAllCurrentCollection(true)}
                  className="flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-2 text-[11px] text-slate-300 hover:bg-slate-700"
                >
                  <CheckSquare className="h-3.5 w-3.5" /> 全选
                </button>
                <button
                  type="button"
                  onClick={() => setAllCurrentCollection(false)}
                  className="flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-2 text-[11px] text-slate-300 hover:bg-slate-700"
                >
                  <Square className="h-3.5 w-3.5" /> 全不选
                </button>
              </div>

              <div className="space-y-2">
                {filteredLore.length === 0 ? (
                  <div className="py-6 text-center text-slate-500">当前合集下没有匹配的词条</div>
                ) : (
                  filteredLore.map((entry) => (
                    <div
                      key={String(entry.id)}
                      className={`rounded-xl border p-3 ${
                        entry.enabled
                          ? 'border-slate-700/80 bg-slate-900/60'
                          : 'border-slate-800/60 bg-slate-950/40 opacity-60'
                      }`}
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-200">
                            {entry.comment || `条目 #${entry.id}`}
                          </span>
                          {entry.constant && (
                            <span className="rounded bg-indigo-600/30 px-1.5 py-0.5 text-[10px] text-indigo-300">
                              常驻
                            </span>
                          )}
                          {entry.keys.length > 0 && (
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                              词: {entry.keys.slice(0, 4).join(', ')}
                              {entry.keys.length > 4 ? '…' : ''}
                            </span>
                          )}
                        </div>
                        <input
                          type="checkbox"
                          checked={entry.enabled}
                          onChange={() => toggleLoreEntry(entry.id)}
                          className="h-4 w-4 cursor-pointer accent-indigo-500"
                        />
                      </div>
                      <div className="line-clamp-3 whitespace-pre-wrap text-[11px] text-slate-400">
                        {entry.content}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'regex' && (
            <div className="space-y-5">
              {/* 本卡正则 */}
              <div>
                <h3 className="mb-2 font-semibold text-slate-200">
                  本卡自带正则 ({card.regex_scripts.length})
                </h3>
                {card.regex_scripts.length === 0 ? (
                  <p className="text-slate-500">无</p>
                ) : (
                  <div className="space-y-2">
                    {card.regex_scripts.map((rx) => (
                      <RegexRow key={rx.id} rx={rx} onToggle={() => toggleCardRegex(rx.id)} />
                    ))}
                  </div>
                )}
              </div>

              {/* 预设正则 */}
              {presetRegexScripts.length > 0 && (
                <div>
                  <h3 className="mb-2 font-semibold text-indigo-300">
                    当前预设内嵌正则 ({presetRegexScripts.length})
                  </h3>
                  <div className="space-y-2">
                    {presetRegexScripts.map((rx) => (
                      <RegexRow key={rx.id} rx={rx} onToggle={() => onTogglePresetRegex(rx.id)} />
                    ))}
                  </div>
                </div>
              )}

              {/* 全局正则 */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="font-semibold text-slate-200">
                    全局正则库 ({globalRegexScripts.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenResourceLibrary('regex');
                    }}
                    className="text-[11px] text-indigo-300 hover:underline"
                  >
                    导入/管理全局正则
                  </button>
                </div>
                {globalRegexScripts.length === 0 ? (
                  <p className="text-slate-500">暂未导入全局正则</p>
                ) : (
                  <div className="space-y-2">
                    {globalRegexScripts.map((rx) => (
                      <RegexRow key={rx.id} rx={rx} onToggle={() => onToggleGlobalRegex(rx.id)} />
                    ))}
                  </div>
                )}
              </div>

              {card.tavern_helper?.scripts && card.tavern_helper.scripts.length > 0 && (
                <div>
                  <h3 className="mb-2 font-semibold text-slate-200">酒馆助手脚本 (TavernHelper)</h3>
                  <div className="space-y-2">
                    {card.tavern_helper.scripts.map((sc, i) => (
                      <div
                        key={sc.id || i}
                        className="rounded-xl border border-slate-800 bg-slate-900/60 p-3"
                      >
                        <div className="mb-1 font-medium text-indigo-300">{sc.name}</div>
                        <pre className="max-h-36 overflow-auto font-mono text-[11px] text-slate-400">
                          {sc.content}
                        </pre>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'mvu' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">
                  当前最新楼层 MVU 变量（<code>stat_data</code>），支持手动修改后保存：
                </span>
                <button
                  type="button"
                  onClick={handleSaveMvu}
                  className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  应用修改
                </button>
              </div>
              {mvuMsg && <div className="text-emerald-400">{mvuMsg}</div>}
              <textarea
                rows={18}
                value={mvuDraft}
                onChange={(e) => setMvuDraft(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono text-[11px] text-slate-200 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          )}

          {tab === 'prompt' && (
            <div className="space-y-3">
              {lastActivatedLore.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                  <div className="mb-1 font-semibold text-indigo-300">
                    最近一次触发的世界书 ({lastActivatedLore.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {lastActivatedLore.map((t, idx) => (
                      <span
                        key={idx}
                        className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300"
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {lastPromptPreview.length === 0 ? (
                <div className="py-8 text-center text-slate-500">
                  发送过一轮对话后，这里会显示实际发给大模型的完整上下文结构。
                </div>
              ) : (
                lastPromptPreview.map((m, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-slate-800 bg-slate-950/60 p-3"
                  >
                    <div className="mb-1 flex items-center justify-between">
                      <span className="font-mono text-[11px] font-semibold uppercase text-indigo-300">
                        {m.role}
                      </span>
                      <span className="text-[11px] text-slate-500">{m.source}</span>
                    </div>
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap font-sans text-[11px] text-slate-300">
                      {m.content}
                    </pre>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function RegexRow({ rx, onToggle }: { rx: RegexScript; onToggle: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-slate-200">{rx.scriptName}</span>
          {rx.markdownOnly && (
            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
              仅显示
            </span>
          )}
          {rx.promptOnly && (
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
              仅发送
            </span>
          )}
        </div>
        <div className="mt-1 truncate font-mono text-[11px] text-slate-500">{rx.findRegex}</div>
      </div>
      <input
        type="checkbox"
        checked={!rx.disabled}
        onChange={onToggle}
        className="h-4 w-4 cursor-pointer accent-indigo-500"
      />
    </div>
  );
}
