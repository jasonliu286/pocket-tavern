import { useRef, useState } from 'react';
import {
  BookOpen,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Code,
  FileUp,
  Layers,
  Search,
  Sliders,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  CharacterCard,
  PresetProfile,
  RegexScript,
  Worldbook,
} from '../types/tavern';
import {
  parseRegexImportFile,
  parseSillyTavernPreset,
  parseWorldbookFile,
} from '../lib/resourceImporter';

interface ResourceLibraryModalProps {
  initialTab?: 'presets' | 'worldbooks' | 'regex';
  settings: AppSettings;
  worldbooks: Worldbook[];
  globalRegexScripts: RegexScript[];
  activeCard: CharacterCard | null;
  onUpdateSettings: (next: AppSettings) => void;
  onSaveWorldbook: (wb: Worldbook) => Promise<void>;
  onDeleteWorldbook: (id: string) => Promise<void>;
  onSaveGlobalRegexBatch: (scripts: RegexScript[]) => Promise<void>;
  onToggleGlobalRegex: (id: string) => Promise<void>;
  onDeleteGlobalRegex: (id: string) => Promise<void>;
  onClose: () => void;
}

export function ResourceLibraryModal({
  initialTab = 'presets',
  settings,
  worldbooks,
  globalRegexScripts,
  activeCard,
  onUpdateSettings,
  onSaveWorldbook,
  onDeleteWorldbook,
  onSaveGlobalRegexBatch,
  onToggleGlobalRegex,
  onDeleteGlobalRegex,
  onClose,
}: ResourceLibraryModalProps) {
  const [tab, setTab] = useState<'presets' | 'worldbooks' | 'regex'>(initialTab);
  const [search, setSearch] = useState('');
  const [expandedPromptId, setExpandedPromptId] = useState<string | null>(null);
  const [selectedWbId, setSelectedWbId] = useState<string>(worldbooks[0]?.id || '');
  const [statusMsg, setStatusMsg] = useState('');

  const presetInputRef = useRef<HTMLInputElement>(null);
  const wbInputRef = useRef<HTMLInputElement>(null);
  const rxInputRef = useRef<HTMLInputElement>(null);

  const activePreset =
    settings.presets.find((p) => p.id === settings.activePresetId) || settings.presets[0];

  const selectedWb = worldbooks.find((w) => w.id === selectedWbId) || worldbooks[0] || null;

  const handleImportPreset = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    let lastPreset: PresetProfile | null = null;
    const added: PresetProfile[] = [];
    for (const file of Array.from(files)) {
      try {
        const json = JSON.parse(await file.text());
        const preset = parseSillyTavernPreset(json, file.name);
        added.push(preset);
        lastPreset = preset;
      } catch (err) {
        setStatusMsg(err instanceof Error ? err.message : `导入预设 ${file.name} 失败`);
      }
    }
    if (added.length > 0 && lastPreset) {
      onUpdateSettings({
        ...settings,
        presets: [...settings.presets, ...added],
        activePresetId: lastPreset.id,
      });
      setStatusMsg(
        `已导入预设「${lastPreset.name}」（${lastPreset.prompts?.length || 0} 条提示词，${lastPreset.regexScripts?.length || 0} 条内嵌正则）`
      );
    }
  };

  const handleApplyPresetSampling = () => {
    if (!activePreset?.sampling) return;
    const s = activePreset.sampling;
    const nextApis = settings.apiProfiles.map((api) => {
      if (api.id !== settings.activeApiId) return api;
      return {
        ...api,
        temperature: s.temperature ?? api.temperature,
        topP: s.topP ?? api.topP,
        maxTokens: s.maxTokens ? Math.min(s.maxTokens, 65536) : api.maxTokens,
        contextLimit: s.contextLimit ? Math.min(s.contextLimit, 2000000) : api.contextLimit,
      };
    });
    onUpdateSettings({ ...settings, apiProfiles: nextApis });
    setStatusMsg('已将预设的采样参数（Temperature / Top-P / MaxTokens）应用到当前接口');
  };

  const togglePresetPrompt = (identifier: string) => {
    if (!activePreset?.prompts) return;
    const nextPrompts = activePreset.prompts.map((item) =>
      item.identifier === identifier ? { ...item, enabled: !item.enabled } : item
    );
    onUpdateSettings({
      ...settings,
      presets: settings.presets.map((p) =>
        p.id === activePreset.id ? { ...p, prompts: nextPrompts } : p
      ),
    });
  };

  const updatePresetPromptContent = (identifier: string, content: string) => {
    if (!activePreset?.prompts) return;
    const nextPrompts = activePreset.prompts.map((item) =>
      item.identifier === identifier ? { ...item, content } : item
    );
    onUpdateSettings({
      ...settings,
      presets: settings.presets.map((p) =>
        p.id === activePreset.id ? { ...p, prompts: nextPrompts } : p
      ),
    });
  };

  const togglePresetRegex = (rxId: string) => {
    if (!activePreset?.regexScripts) return;
    const nextRx = activePreset.regexScripts.map((r) =>
      r.id === rxId ? { ...r, disabled: !r.disabled } : r
    );
    onUpdateSettings({
      ...settings,
      presets: settings.presets.map((p) =>
        p.id === activePreset.id ? { ...p, regexScripts: nextRx } : p
      ),
    });
  };

  const deleteActivePreset = () => {
    if (!activePreset || settings.presets.length <= 1) return;
    const remaining = settings.presets.filter((p) => p.id !== activePreset.id);
    onUpdateSettings({
      ...settings,
      presets: remaining,
      activePresetId: remaining[0].id,
    });
    setStatusMsg(`已删除预设「${activePreset.name}」`);
  };

  const handleImportWorldbook = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      try {
        const json = JSON.parse(await file.text());
        const wb = parseWorldbookFile(json, file.name);
        await onSaveWorldbook(wb);
        setSelectedWbId(wb.id);
        setStatusMsg(`已导入世界书「${wb.name}」（${wb.entries.length} 条）`);
      } catch (err) {
        setStatusMsg(err instanceof Error ? err.message : `导入世界书 ${file.name} 失败`);
      }
    }
  };

  const handleExtractCardWorldbook = async () => {
    if (!activeCard?.character_book?.entries.length) return;
    const now = Date.now();
    const wb: Worldbook = {
      id: `wb-${crypto.randomUUID()}`,
      name: `${activeCard.name}·世界书`,
      entries: JSON.parse(JSON.stringify(activeCard.character_book.entries)),
      importedAt: now,
      updatedAt: now,
    };
    await onSaveWorldbook(wb);
    setSelectedWbId(wb.id);
    setStatusMsg(`已将「${activeCard.name}」的世界书保存到公共世界书库`);
  };

  const toggleWbEntry = async (wb: Worldbook, entryId: string | number) => {
    await onSaveWorldbook({
      ...wb,
      entries: wb.entries.map((e) => (e.id === entryId ? { ...e, enabled: !e.enabled } : e)),
    });
  };

  const setAllWbEntries = async (wb: Worldbook, enabled: boolean) => {
    await onSaveWorldbook({
      ...wb,
      entries: wb.entries.map((e) => ({ ...e, enabled })),
    });
  };

  const handleImportRegex = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    let total = 0;
    for (const file of Array.from(files)) {
      try {
        const json = JSON.parse(await file.text());
        const scripts = parseRegexImportFile(json).map((s) => ({
          ...s,
          id: `grx-${crypto.randomUUID()}`,
        }));
        await onSaveGlobalRegexBatch(scripts);
        total += scripts.length;
      } catch (err) {
        setStatusMsg(err instanceof Error ? err.message : `导入正则 ${file.name} 失败`);
      }
    }
    if (total > 0) {
      setStatusMsg(`已导入 ${total} 条全局正则脚本`);
    }
  };

  const q = search.trim().toLowerCase();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-[#121620] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-indigo-400" />
            <h2 className="text-base font-semibold text-slate-100">预设 · 世界书 · 正则中心</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-slate-800 bg-slate-900/50 px-4">
          {[
            { id: 'presets' as const, label: `对话预设 (${settings.presets.length})`, icon: Sliders },
            { id: 'worldbooks' as const, label: `世界书库 (${worldbooks.length})`, icon: BookOpen },
            { id: 'regex' as const, label: `全局正则 (${globalRegexScripts.length})`, icon: Code },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setSearch('');
                }}
                className={`flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-medium transition sm:text-sm ${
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

        {statusMsg && (
          <div className="border-b border-indigo-500/30 bg-indigo-950/40 px-5 py-2 text-xs text-indigo-200">
            {statusMsg}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 text-xs">
          {/* ===== Tab 1: 预设管理 ===== */}
          {tab === 'presets' && activePreset && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={activePreset.id}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, activePresetId: e.target.value })
                  }
                  className="min-w-[200px] flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 focus:border-indigo-500 focus:outline-none"
                >
                  {settings.presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.isSillyTavernPreset ? ` (${p.prompts?.length || 0}条目)` : ''}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => presetInputRef.current?.click()}
                  className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  <FileUp className="h-3.5 w-3.5" /> 导入酒馆预设 (.json)
                </button>
                <input
                  ref={presetInputRef}
                  type="file"
                  accept=".json"
                  multiple
                  onChange={(e) => {
                    handleImportPreset(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />

                {activePreset.sampling && (
                  <button
                    type="button"
                    onClick={handleApplyPresetSampling}
                    className="rounded-xl bg-slate-800 px-3 py-2 text-xs text-slate-200 ring-1 ring-slate-700 hover:bg-slate-700"
                    title="同步预设里的 Temperature / Top-P / MaxTokens 到当前模型接口"
                  >
                    同步采样参数
                  </button>
                )}

                {settings.presets.length > 1 && (
                  <button
                    type="button"
                    onClick={deleteActivePreset}
                    className="rounded-xl border border-slate-700 bg-slate-900 p-2 text-slate-400 hover:border-rose-500/50 hover:text-rose-400"
                    title="删除当前预设"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>

              {activePreset.isSillyTavernPreset && activePreset.prompts ? (
                <div className="space-y-3">
                  <div className="relative">
                    <Search className="absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="搜索预设条目名称或内容..."
                      className="w-full rounded-xl border border-slate-700 bg-slate-900 py-2 pr-3 pl-9 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    {activePreset.prompts
                      .filter(
                        (item) =>
                          !q ||
                          item.name.toLowerCase().includes(q) ||
                          item.content.toLowerCase().includes(q)
                      )
                      .map((item) => {
                        const isExpanded = expandedPromptId === item.identifier;
                        return (
                          <div
                            key={item.identifier}
                            className={`rounded-xl border transition ${
                              item.enabled
                                ? 'border-slate-700/80 bg-slate-900/60'
                                : 'border-slate-800/50 bg-slate-950/40 opacity-60'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 px-3 py-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedPromptId(isExpanded ? null : item.identifier)
                                }
                                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                                )}
                                <span className="truncate font-medium text-slate-200">
                                  {item.name}
                                </span>
                                {item.marker && (
                                  <span className="shrink-0 rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-300">
                                    插槽
                                  </span>
                                )}
                                <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                                  {item.role}
                                </span>
                                {item.injection_position === 1 && (
                                  <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                                    深度 {item.injection_depth ?? 4}
                                  </span>
                                )}
                              </button>
                              <input
                                type="checkbox"
                                checked={item.enabled}
                                onChange={() => togglePresetPrompt(item.identifier)}
                                className="h-4 w-4 shrink-0 cursor-pointer accent-indigo-500"
                              />
                            </div>
                            {isExpanded && !item.marker && (
                              <div className="border-t border-slate-800 p-3">
                                <textarea
                                  rows={5}
                                  value={item.content}
                                  onChange={(e) =>
                                    updatePresetPromptContent(item.identifier, e.target.value)
                                  }
                                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 font-mono text-[11px] text-slate-200 focus:border-indigo-500 focus:outline-none"
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>

                  {activePreset.regexScripts && activePreset.regexScripts.length > 0 && (
                    <div className="pt-2">
                      <h3 className="mb-2 font-semibold text-slate-200">
                        预设自带正则 ({activePreset.regexScripts.length})
                      </h3>
                      <div className="space-y-1.5">
                        {activePreset.regexScripts.map((rx) => (
                          <div
                            key={rx.id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/50 px-3 py-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate font-medium text-slate-200">
                                  {rx.scriptName}
                                </span>
                                {rx.markdownOnly && (
                                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                                    显示
                                  </span>
                                )}
                                {rx.promptOnly && (
                                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                                    发送
                                  </span>
                                )}
                              </div>
                              <div className="truncate font-mono text-[10px] text-slate-500">
                                {rx.findRegex}
                              </div>
                            </div>
                            <input
                              type="checkbox"
                              checked={!rx.disabled}
                              onChange={() => togglePresetRegex(rx.id)}
                              className="h-4 w-4 cursor-pointer accent-indigo-500"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
                  <div>
                    <label className="mb-1 block text-slate-400">System Prompt</label>
                    <textarea
                      rows={5}
                      value={activePreset.systemPrompt}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          presets: settings.presets.map((p) =>
                            p.id === activePreset.id ? { ...p, systemPrompt: e.target.value } : p
                          ),
                        })
                      }
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-slate-400">Post-History Prompt</label>
                    <textarea
                      rows={3}
                      value={activePreset.postHistoryPrompt}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          presets: settings.presets.map((p) =>
                            p.id === activePreset.id
                              ? { ...p, postHistoryPrompt: e.target.value }
                              : p
                          ),
                        })
                      }
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-slate-100"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ===== Tab 2: 世界书合集库 ===== */}
          {tab === 'worldbooks' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => wbInputRef.current?.click()}
                    className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500"
                  >
                    <FileUp className="h-3.5 w-3.5" /> 导入世界书 (.json)
                  </button>
                  <input
                    ref={wbInputRef}
                    type="file"
                    accept=".json"
                    multiple
                    onChange={(e) => {
                      handleImportWorldbook(e.target.files);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                  {activeCard && activeCard.character_book && activeCard.character_book.entries.length > 0 && (
                    <button
                      type="button"
                      onClick={handleExtractCardWorldbook}
                      className="rounded-xl bg-slate-800 px-3 py-2 text-xs text-slate-200 ring-1 ring-slate-700 hover:bg-slate-700"
                    >
                      将「{activeCard.name}」的世界书存为公共合集
                    </button>
                  )}
                </div>
                <span className="text-[11px] text-slate-400">
                  玩卡时可在顶部「世界书/变量」中勾选挂载哪几本合集
                </span>
              </div>

              {worldbooks.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-700 py-12 text-center text-slate-500">
                  还没有导入独立的外部世界书，点击上方按钮即可导入酒馆世界书 JSON
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  {/* 左侧世界书清单 */}
                  <div className="space-y-1.5">
                    {worldbooks.map((wb) => {
                      const enabledCnt = wb.entries.filter((e) => e.enabled).length;
                      const isSel = selectedWb?.id === wb.id;
                      return (
                        <div
                          key={wb.id}
                          onClick={() => setSelectedWbId(wb.id)}
                          className={`flex cursor-pointer items-center justify-between rounded-xl border p-2.5 transition ${
                            isSel
                              ? 'border-indigo-500/60 bg-indigo-500/15'
                              : 'border-slate-800 bg-slate-900/50 hover:bg-slate-800/60'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium text-slate-200">{wb.name}</div>
                            <div className="text-[10px] text-slate-400">
                              启用 {enabledCnt} / {wb.entries.length} 条
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={async (e) => {
                              e.stopPropagation();
                              await onDeleteWorldbook(wb.id);
                            }}
                            className="rounded p-1 text-slate-500 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {/* 右侧条目勾选 */}
                  {selectedWb && (
                    <div className="space-y-2.5 md:col-span-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="relative flex-1">
                          <Search className="absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                          <input
                            type="text"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="筛选条目..."
                            className="w-full rounded-xl border border-slate-700 bg-slate-900 py-1.5 pr-3 pl-9 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setAllWbEntries(selectedWb, true)}
                          className="flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-[11px] text-slate-300 hover:bg-slate-700"
                        >
                          <CheckSquare className="h-3.5 w-3.5" /> 全选
                        </button>
                        <button
                          type="button"
                          onClick={() => setAllWbEntries(selectedWb, false)}
                          className="flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-[11px] text-slate-300 hover:bg-slate-700"
                        >
                          <Square className="h-3.5 w-3.5" /> 全不选
                        </button>
                      </div>

                      <div className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
                        {selectedWb.entries
                          .filter(
                            (e) =>
                              !q ||
                              (e.comment || '').toLowerCase().includes(q) ||
                              e.keys.join(',').toLowerCase().includes(q) ||
                              e.content.toLowerCase().includes(q)
                          )
                          .map((entry) => (
                            <div
                              key={String(entry.id)}
                              className={`rounded-xl border p-2.5 ${
                                entry.enabled
                                  ? 'border-slate-700/70 bg-slate-900/60'
                                  : 'border-slate-800/50 bg-slate-950/40 opacity-60'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                  <span className="font-medium text-slate-200">
                                    {entry.comment || `条目 #${entry.id}`}
                                  </span>
                                  {entry.constant && (
                                    <span className="rounded bg-indigo-600/30 px-1.5 py-0.5 text-[10px] text-indigo-300">
                                      常驻
                                    </span>
                                  )}
                                  {entry.keys.length > 0 && (
                                    <span className="truncate text-[10px] text-slate-500">
                                      词: {entry.keys.slice(0, 3).join(', ')}
                                    </span>
                                  )}
                                </div>
                                <input
                                  type="checkbox"
                                  checked={entry.enabled}
                                  onChange={() => toggleWbEntry(selectedWb, entry.id)}
                                  className="h-4 w-4 shrink-0 cursor-pointer accent-indigo-500"
                                />
                              </div>
                              <div className="mt-1 line-clamp-2 text-[11px] text-slate-400">
                                {entry.content}
                              </div>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ===== Tab 3: 全局正则库 ===== */}
          {tab === 'regex' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => rxInputRef.current?.click()}
                  className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  <FileUp className="h-3.5 w-3.5" /> 导入正则脚本 (.json)
                </button>
                <input
                  ref={rxInputRef}
                  type="file"
                  accept=".json"
                  multiple
                  onChange={(e) => {
                    handleImportRegex(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <span className="text-[11px] text-slate-400">
                  支持导入单条正则、正则数组或酒馆预设里的 regex_scripts
                </span>
              </div>

              {globalRegexScripts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-700 py-12 text-center text-slate-500">
                  还没有全局正则脚本（提示：你导入的预设里自带的正则会自动生效，无需重复导入）
                </div>
              ) : (
                <div className="space-y-2">
                  {globalRegexScripts.map((rx) => (
                    <div
                      key={rx.id}
                      className={`flex items-center justify-between gap-3 rounded-xl border p-3 ${
                        !rx.disabled
                          ? 'border-slate-700/80 bg-slate-900/60'
                          : 'border-slate-800/50 bg-slate-950/40 opacity-60'
                      }`}
                    >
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
                          {!rx.markdownOnly && !rx.promptOnly && (
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                              通用
                            </span>
                          )}
                        </div>
                        <div className="mt-1 truncate font-mono text-[11px] text-slate-500">
                          {rx.findRegex}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={!rx.disabled}
                          onChange={() => onToggleGlobalRegex(rx.id)}
                          className="h-4 w-4 cursor-pointer accent-indigo-500"
                        />
                        <button
                          type="button"
                          onClick={() => onDeleteGlobalRegex(rx.id)}
                          className="rounded p-1 text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
