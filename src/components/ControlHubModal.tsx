import { useRef, useState } from 'react';
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  Edit3,
  FileText,
  FileUp,
  Layers,
  Palette,
  Plus,
  Search,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  AppTheme,
  CharacterCard,
  ChatMessage,
  LorebookEntry,
  PresetProfile,
  PromptPreviewMessage,
  RegexScript,
  Worldbook,
} from '../types/tavern';
import {
  parseRegexImportFile,
  parseSillyTavernPreset,
  parseWorldbookFile,
} from '../lib/resourceImporter';
import { parseThemeArchive } from '../lib/themeParser';
import { exportCardAsJsonBlob } from '../lib/pngParser';
import { getLatestMvuData } from '../lib/mvuEngine';

export interface BuiltInThemeMeta {
  id: string;
  name: string;
  url: string;
  subtitle: string;
}

export const BUILT_IN_THEMES: BuiltInThemeMeta[] = [
  {
    id: 'builtin-cuidai',
    name: '翠黛',
    url: '/thm/翠黛.thm',
    subtitle: '青绿气泡 · 头像背景 · 经典雅致',
  },
  {
    id: 'builtin-jijianboqiao',
    name: '极简薄巧',
    url: '/thm/极简薄巧.thm',
    subtitle: '薄荷宣纸 · 宋体排版 · 通透阅读',
  },
];

type HubView = 'menu' | 'presets' | 'worldbooks' | 'regex' | 'themes' | 'card-tools';

interface ControlHubModalProps {
  settings: AppSettings;
  worldbooks: Worldbook[];
  globalRegexScripts: RegexScript[];
  themes: AppTheme[];
  activeCard: CharacterCard | null;
  messages: ChatMessage[];
  attachedWorldbookIds: string[];
  lastPromptPreview: PromptPreviewMessage[];
  lastActivatedLore: string[];
  onUpdateSettings: (next: AppSettings) => Promise<void>;
  onUpdateCard: (next: CharacterCard) => Promise<void>;
  onSaveWorldbook: (wb: Worldbook) => Promise<void>;
  onDeleteWorldbook: (id: string) => Promise<void>;
  onToggleAttachWorldbook: (wbId: string) => Promise<void>;
  onSaveGlobalRegexBatch: (scripts: RegexScript[]) => Promise<void>;
  onToggleGlobalRegex: (id: string) => Promise<void>;
  onDeleteGlobalRegex: (id: string) => Promise<void>;
  onSaveTheme: (theme: AppTheme) => Promise<void>;
  onDeleteTheme: (id: string) => Promise<void>;
  onUpdateLatestMvu: (nextStatData: Record<string, unknown>) => Promise<void>;
  onClose: () => void;
}

interface LoreDraft {
  id: string | number;
  comment: string;
  keysText: string;
  content: string;
  constant: boolean;
  placement: 'before_char' | 'after_char' | 'at_depth';
  depth: number;
  order: number;
}

function entryToDraft(e: LorebookEntry): LoreDraft {
  const extPos = e.extensions?.position;
  let placement: 'before_char' | 'after_char' | 'at_depth' = 'after_char';
  if (extPos === 0 || e.position === 'before_char' || e.position === 0) placement = 'before_char';
  else if (extPos === 4 || e.position === 'at_depth' || e.position === 4) placement = 'at_depth';
  return {
    id: e.id,
    comment: e.comment || '',
    keysText: (e.keys || []).join(', '),
    content: e.content || '',
    constant: Boolean(e.constant),
    placement,
    depth: typeof e.extensions?.depth === 'number' ? e.extensions.depth : 4,
    order: typeof e.insertion_order === 'number' ? e.insertion_order : 100,
  };
}

export function ControlHubModal({
  settings,
  worldbooks,
  globalRegexScripts,
  themes,
  activeCard,
  messages,
  attachedWorldbookIds,
  lastPromptPreview,
  lastActivatedLore,
  onUpdateSettings,
  onUpdateCard,
  onSaveWorldbook,
  onDeleteWorldbook,
  onToggleAttachWorldbook,
  onSaveGlobalRegexBatch,
  onToggleGlobalRegex,
  onDeleteGlobalRegex,
  onSaveTheme,
  onDeleteTheme,
  onUpdateLatestMvu,
  onClose,
}: ControlHubModalProps) {
  const [view, setView] = useState<HubView>('menu');
  const [search, setSearch] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [expandedPromptId, setExpandedPromptId] = useState<string | null>(null);
  const [onlyEnabledLore, setOnlyEnabledLore] = useState(false);
  const [activeCollectionId, setActiveCollectionId] = useState<string>(
    activeCard ? 'card' : worldbooks[0]?.id || ''
  );
  const [editingLoreId, setEditingLoreId] = useState<string | null>(null);
  const [loreDraft, setLoreDraft] = useState<LoreDraft | null>(null);
  const [cardSubTab, setCardSubTab] = useState<'info' | 'mvu' | 'prompt'>('mvu');
  const [loadingThemeId, setLoadingThemeId] = useState<string | null>(null);

  const latestMvu = getLatestMvuData(messages);
  const [mvuDraft, setMvuDraft] = useState(() =>
    JSON.stringify(latestMvu?.stat_data || {}, null, 2)
  );

  const presetInputRef = useRef<HTMLInputElement>(null);
  const wbInputRef = useRef<HTMLInputElement>(null);
  const rxInputRef = useRef<HTMLInputElement>(null);
  const thmInputRef = useRef<HTMLInputElement>(null);

  const activePreset =
    settings.presets.find((p) => p.id === settings.activePresetId) || settings.presets[0];
  const activeTheme = themes.find((t) => t.id === settings.activeThemeId) || null;
  const builtInActiveMeta = BUILT_IN_THEMES.find((b) => b.id === settings.activeThemeId);

  const attachedWorldbooks = worldbooks.filter((w) => attachedWorldbookIds.includes(w.id));
  const cardLoreEntries = activeCard?.character_book?.entries || [];
  const cardRegexScripts = activeCard?.regex_scripts || [];
  const presetRegexScripts = activePreset?.regexScripts || [];

  const presetSummary = activePreset?.name || '默认预设';
  const worldbookSummary = activeCard
    ? attachedWorldbooks.length > 0
      ? `${activeCard.name} +${attachedWorldbooks.length}本`
      : `${activeCard.name} (${cardLoreEntries.filter((e) => e.enabled).length}/${cardLoreEntries.length})`
    : worldbooks.length > 0
      ? `已导入 ${worldbooks.length} 本`
      : '未挂载';
  const regexSummary = activeCard
    ? `${activeCard.name}'s Regex (${cardRegexScripts.length + presetRegexScripts.length + globalRegexScripts.length})`
    : `全局 ${globalRegexScripts.length} 条`;
  const themeSummary = activeTheme?.name || builtInActiveMeta?.name || '默认极简';

  const openSubView = (next: HubView) => {
    setSearch('');
    setStatusMsg('');
    setEditingLoreId(null);
    setLoreDraft(null);
    if (next === 'worldbooks') {
      setActiveCollectionId(activeCard ? 'card' : worldbooks[0]?.id || '');
    }
    setView(next);
  };

  // ===== 预设处理 =====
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
      await onUpdateSettings({
        ...settings,
        presets: [...settings.presets, ...added],
        activePresetId: lastPreset.id,
      });
      setStatusMsg(
        `已导入预设「${lastPreset.name}」（${lastPreset.prompts?.length || 0} 条提示词，${lastPreset.regexScripts?.length || 0} 条正则）`
      );
    }
  };

  const handleApplyPresetSampling = async () => {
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
    await onUpdateSettings({ ...settings, apiProfiles: nextApis });
    setStatusMsg('已将预设的采样参数同步到当前接口');
  };

  const togglePresetPrompt = async (identifier: string) => {
    if (!activePreset?.prompts) return;
    const nextPrompts = activePreset.prompts.map((item) =>
      item.identifier === identifier ? { ...item, enabled: !item.enabled } : item
    );
    await onUpdateSettings({
      ...settings,
      presets: settings.presets.map((p) =>
        p.id === activePreset.id ? { ...p, prompts: nextPrompts } : p
      ),
    });
  };

  const updatePresetPromptContent = async (identifier: string, content: string) => {
    if (!activePreset?.prompts) return;
    const nextPrompts = activePreset.prompts.map((item) =>
      item.identifier === identifier ? { ...item, content } : item
    );
    await onUpdateSettings({
      ...settings,
      presets: settings.presets.map((p) =>
        p.id === activePreset.id ? { ...p, prompts: nextPrompts } : p
      ),
    });
  };

  const deleteActivePreset = async () => {
    if (!activePreset || settings.presets.length <= 1) return;
    const remaining = settings.presets.filter((p) => p.id !== activePreset.id);
    await onUpdateSettings({
      ...settings,
      presets: remaining,
      activePresetId: remaining[0].id,
    });
    setStatusMsg(`已删除预设「${activePreset.name}」`);
  };

  // ===== 世界书处理 =====
  const handleImportWorldbook = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      try {
        const json = JSON.parse(await file.text());
        const wb = parseWorldbookFile(json, file.name);
        await onSaveWorldbook(wb);
        if (activeCard) {
          await onToggleAttachWorldbook(wb.id);
        }
        setActiveCollectionId(wb.id);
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
    setActiveCollectionId(wb.id);
    setStatusMsg(`已将「${activeCard.name}」的世界书存为公共合集`);
  };

  const viewingExternalWb =
    activeCollectionId !== 'card'
      ? worldbooks.find((w) => w.id === activeCollectionId) || null
      : null;
  const currentLoreEntries = viewingExternalWb ? viewingExternalWb.entries : cardLoreEntries;

  const updateCurrentLoreList = async (updater: (entries: LorebookEntry[]) => LorebookEntry[]) => {
    if (viewingExternalWb) {
      await onSaveWorldbook({
        ...viewingExternalWb,
        entries: updater(viewingExternalWb.entries),
      });
      return;
    }
    if (!activeCard) return;
    const baseBook = activeCard.character_book || { name: activeCard.name, entries: [] };
    await onUpdateCard({
      ...activeCard,
      character_book: {
        ...baseBook,
        entries: updater(baseBook.entries),
      },
    });
  };

  const toggleLoreEntry = async (entryId: string | number) => {
    await updateCurrentLoreList((entries) =>
      entries.map((e) => (e.id === entryId ? { ...e, enabled: !e.enabled } : e))
    );
  };

  const setAllCurrentLore = async (enabled: boolean) => {
    await updateCurrentLoreList((entries) => entries.map((e) => ({ ...e, enabled })));
  };

  const startEditLoreEntry = (entry: LorebookEntry) => {
    setEditingLoreId(String(entry.id));
    setLoreDraft(entryToDraft(entry));
  };

  const saveEditLoreEntry = async () => {
    if (!loreDraft) return;
    const posCode =
      loreDraft.placement === 'before_char' ? 0 : loreDraft.placement === 'at_depth' ? 4 : 1;
    const keys = loreDraft.keysText
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);

    await updateCurrentLoreList((entries) =>
      entries.map((e) =>
        String(e.id) === String(loreDraft.id)
          ? {
              ...e,
              comment: loreDraft.comment,
              keys,
              content: loreDraft.content,
              constant: loreDraft.constant,
              position: loreDraft.placement,
              insertion_order: loreDraft.order,
              extensions: {
                ...(e.extensions || {}),
                position: posCode,
                depth: loreDraft.depth,
              },
            }
          : e
      )
    );
    setEditingLoreId(null);
    setLoreDraft(null);
    setStatusMsg('已保存世界书条目修改');
  };

  const deleteLoreEntry = async (entryId: string | number) => {
    await updateCurrentLoreList((entries) =>
      entries.filter((e) => String(e.id) !== String(entryId))
    );
    if (editingLoreId === String(entryId)) {
      setEditingLoreId(null);
      setLoreDraft(null);
    }
    setStatusMsg('已删除该条世界书');
  };

  const handleAddLoreEntry = async () => {
    const newId = `custom-${Date.now()}`;
    const newEntry: LorebookEntry = {
      id: newId,
      keys: [],
      secondary_keys: [],
      comment: '新世界书条目',
      content: '',
      constant: false,
      selective: true,
      insertion_order: 100,
      enabled: true,
      position: 'after_char',
      extensions: { position: 1, depth: 4, role: 0 },
    };
    await updateCurrentLoreList((entries) => [newEntry, ...entries]);
    setEditingLoreId(newId);
    setLoreDraft(entryToDraft(newEntry));
  };

  // ===== 正则处理 =====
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
    if (total > 0) setStatusMsg(`已导入 ${total} 条全局正则`);
  };

  const toggleCardRegex = async (rxId: string) => {
    if (!activeCard) return;
    await onUpdateCard({
      ...activeCard,
      regex_scripts: activeCard.regex_scripts.map((r) =>
        r.id === rxId ? { ...r, disabled: !r.disabled } : r
      ),
    });
  };

  const togglePresetRegex = async (rxId: string) => {
    if (!activePreset?.regexScripts) return;
    const nextRx = activePreset.regexScripts.map((r) =>
      r.id === rxId ? { ...r, disabled: !r.disabled } : r
    );
    await onUpdateSettings({
      ...settings,
      presets: settings.presets.map((p) =>
        p.id === activePreset.id ? { ...p, regexScripts: nextRx } : p
      ),
    });
  };

  // ===== 主题处理 =====
  const handleImportTheme = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      try {
        const theme = await parseThemeArchive(file, file.name);
        await onSaveTheme(theme);
        await onUpdateSettings({ ...settings, activeThemeId: theme.id });
        setStatusMsg(`已导入并启用主题「${theme.name}」`);
      } catch (err) {
        setStatusMsg(err instanceof Error ? err.message : `导入主题 ${file.name} 失败`);
      }
    }
  };

  const handleSelectBuiltInTheme = async (meta: BuiltInThemeMeta) => {
    const existing = themes.find((t) => t.id === meta.id);
    if (existing) {
      await onUpdateSettings({ ...settings, activeThemeId: existing.id });
      setStatusMsg(`已切换主题「${meta.name}」`);
      return;
    }
    setLoadingThemeId(meta.id);
    try {
      const res = await fetch(encodeURI(meta.url));
      if (!res.ok) throw new Error(`加载内置主题失败 (${res.status})`);
      const blob = await res.blob();
      const parsed = await parseThemeArchive(blob, meta.name, meta.id);
      parsed.isBuiltIn = true;
      await onSaveTheme(parsed);
      await onUpdateSettings({ ...settings, activeThemeId: parsed.id });
      setStatusMsg(`已加载并应用主题「${meta.name}」`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : '加载主题失败');
    } finally {
      setLoadingThemeId(null);
    }
  };

  const handleSaveMvu = async () => {
    try {
      const parsed = JSON.parse(mvuDraft);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setStatusMsg('必须是 JSON 对象');
        return;
      }
      await onUpdateLatestMvu(parsed);
      setStatusMsg('已保存修改到当前最新楼层变量');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'JSON 解析失败');
    }
  };

  const handleExportCard = () => {
    if (!activeCard) return;
    const blob = exportCardAsJsonBlob(activeCard);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeCard.name}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const q = search.trim().toLowerCase();

  const viewTitle: Record<HubView, string> = {
    menu: '配置与外观',
    presets: '预设',
    worldbooks: '世界书',
    regex: '正则',
    themes: '主题',
    'card-tools': `${activeCard?.name || '角色卡'} · 设定与变量`,
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-3 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-[#E4E2DC] bg-white text-[#18181B] shadow-xl transition-all ${
          view === 'menu' ? 'max-w-sm' : 'max-w-3xl'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#ECEAE4] px-4 py-3">
          <div className="flex items-center gap-2">
            {view !== 'menu' ? (
              <button
                type="button"
                onClick={() => openSubView('menu')}
                className="flex items-center gap-0.5 rounded-lg px-2 py-1 text-xs font-medium text-[#52525B] hover:bg-[#F3F2EE] hover:text-[#18181B]"
              >
                <ChevronLeft className="h-4 w-4" /> 返回
              </button>
            ) : (
              <Layers className="h-4 w-4 text-[#52525B]" />
            )}
            <h2 className="text-[14px] font-semibold text-[#18181B]">{viewTitle[view]}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#71717A] hover:bg-[#F3F2EE] hover:text-[#18181B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {statusMsg && (
          <div className="border-b border-[#ECEAE4] bg-[#FAF9F6] px-4 py-2 text-xs text-[#3F3F46]">
            {statusMsg}
          </div>
        )}

        {/* ===== 根菜单视图：极简四行列表（高还原第二张参考图） ===== */}
        {view === 'menu' && (
          <div className="divide-y divide-[#EFECE6] bg-[#FAF9F6]/50">
            {[
              { id: 'presets' as const, label: '预设', value: presetSummary },
              { id: 'worldbooks' as const, label: '世界书', value: worldbookSummary },
              { id: 'regex' as const, label: '正则', value: regexSummary },
              { id: 'themes' as const, label: '主题', value: themeSummary },
            ].map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => openSubView(row.id)}
                className="flex w-full items-center justify-between gap-4 bg-white px-5 py-4 text-left transition hover:bg-[#FAF9F6] active:bg-[#F3F2EE]"
              >
                <span className="shrink-0 text-[15px] font-medium text-[#18181B]">{row.label}</span>
                <div className="flex min-w-0 items-center gap-1.5 text-[#71717A]">
                  <span className="truncate text-[14px]">{row.value}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[#A1A1AA]" />
                </div>
              </button>
            ))}

            {activeCard && (
              <button
                type="button"
                onClick={() => openSubView('card-tools')}
                className="flex w-full items-center justify-between gap-4 bg-[#FAF9F6] px-5 py-3.5 text-left transition hover:bg-[#F3F2EE]"
              >
                <span className="shrink-0 text-[13px] font-medium text-[#52525B]">
                  角色设定 · MVU变量 · Prompt
                </span>
                <div className="flex min-w-0 items-center gap-1.5 text-[#71717A]">
                  <span className="truncate text-xs">{activeCard.name}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[#A1A1AA]" />
                </div>
              </button>
            )}
          </div>
        )}

        {/* ===== 子视图：预设 ===== */}
        {view === 'presets' && activePreset && (
          <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs sm:p-5">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={activePreset.id}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, activePresetId: e.target.value })
                }
                className="min-w-[190px] flex-1 rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] px-3 py-2 text-sm text-[#18181B] focus:border-[#18181B] focus:outline-none"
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
                className="flex items-center gap-1.5 rounded-xl bg-[#18181B] px-3.5 py-2 font-medium text-white hover:bg-[#27272A]"
              >
                <FileUp className="h-3.5 w-3.5" /> 导入预设 (.json)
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
                  className="rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] px-3 py-2 text-[#18181B] hover:bg-[#EFECE6]"
                >
                  同步采样参数
                </button>
              )}

              {settings.presets.length > 1 && (
                <button
                  type="button"
                  onClick={deleteActivePreset}
                  className="rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] p-2 text-[#71717A] hover:border-rose-300 hover:text-rose-600"
                  title="删除当前预设"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>

            {activePreset.isSillyTavernPreset && activePreset.prompts ? (
              <div className="space-y-3">
                <div className="relative">
                  <Search className="absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#A1A1AA]" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="搜索预设条目名称或内容..."
                    className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] py-2 pr-3 pl-9 text-xs text-[#18181B] focus:border-[#18181B] focus:outline-none"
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
                              ? 'border-[#E6E4DE] bg-[#FAF9F6]'
                              : 'border-[#EFECE6] bg-[#FAF9F6]/40 opacity-60'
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
                                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#71717A]" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#71717A]" />
                              )}
                              <span className="truncate font-medium text-[#18181B]">{item.name}</span>
                              {item.marker && (
                                <span className="shrink-0 rounded bg-[#E4E2DC] px-1.5 py-0.5 text-[10px] text-[#3F3F46]">
                                  插槽
                                </span>
                              )}
                              <span className="shrink-0 rounded border border-[#E6E4DE] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#71717A]">
                                {item.role}
                              </span>
                            </button>
                            <input
                              type="checkbox"
                              checked={item.enabled}
                              onChange={() => togglePresetPrompt(item.identifier)}
                              className="h-4 w-4 shrink-0 cursor-pointer accent-[#18181B]"
                            />
                          </div>
                          {isExpanded && !item.marker && (
                            <div className="border-t border-[#ECEAE4] p-3">
                              <textarea
                                rows={5}
                                value={item.content}
                                onChange={(e) =>
                                  updatePresetPromptContent(item.identifier, e.target.value)
                                }
                                className="w-full rounded-lg border border-[#E2DFD7] bg-white p-2 font-mono text-[11px] text-[#18181B] focus:border-[#18181B] focus:outline-none"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] p-4">
                <div>
                  <label className="mb-1 block text-[#71717A]">System Prompt</label>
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
                    className="w-full rounded-xl border border-[#E2DFD7] bg-white p-3 text-xs text-[#18181B]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[#71717A]">Post-History Prompt</label>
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
                    className="w-full rounded-xl border border-[#E2DFD7] bg-white p-3 text-xs text-[#18181B]"
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* ===== 子视图：世界书（支持每条点击修改按钮 + 新增 + 挂载合集勾选） ===== */}
        {view === 'worldbooks' && (
          <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => wbInputRef.current?.click()}
                  className="flex items-center gap-1.5 rounded-xl bg-[#18181B] px-3.5 py-2 font-medium text-white hover:bg-[#27272A]"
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
                {activeCard?.character_book?.entries.length ? (
                  <button
                    type="button"
                    onClick={handleExtractCardWorldbook}
                    className="rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] px-3 py-2 text-[#18181B] hover:bg-[#EFECE6]"
                  >
                    存本卡世界书到公共库
                  </button>
                ) : null}
              </div>
            </div>

            {activeCard && worldbooks.length > 0 && (
              <div className="rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] p-3">
                <div className="mb-2 font-semibold text-[#18181B]">
                  额外挂载进「{activeCard.name}」的外挂世界书（勾选即生效）：
                </div>
                <div className="flex flex-wrap gap-2">
                  {worldbooks.map((wb) => {
                    const attached = attachedWorldbookIds.includes(wb.id);
                    return (
                      <div
                        key={wb.id}
                        className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 transition ${
                          attached
                            ? 'border-[#18181B] bg-[#18181B] text-white'
                            : 'border-[#E2DFD7] bg-white text-[#52525B]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={attached}
                          onChange={() => onToggleAttachWorldbook(wb.id)}
                          className="h-3.5 w-3.5 cursor-pointer accent-white"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setActiveCollectionId(wb.id);
                            setEditingLoreId(null);
                          }}
                          className="hover:underline"
                        >
                          {wb.name} ({wb.entries.filter((e) => e.enabled).length}/{wb.entries.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteWorldbook(wb.id)}
                          className={`ml-1 ${attached ? 'text-white/70 hover:text-white' : 'text-[#A1A1AA] hover:text-rose-600'}`}
                          title="删除这本世界书"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 合集切换标签 */}
            <div className="flex flex-wrap items-center gap-1.5">
              {activeCard && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveCollectionId('card');
                    setEditingLoreId(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 font-medium transition ${
                    activeCollectionId === 'card'
                      ? 'bg-[#18181B] text-white'
                      : 'border border-[#E4E2DC] bg-[#FAF9F6] text-[#52525B] hover:text-[#18181B]'
                  }`}
                >
                  本卡合集：{activeCard.name} ({cardLoreEntries.filter((e) => e.enabled).length}/
                  {cardLoreEntries.length})
                </button>
              )}
              {(activeCard ? attachedWorldbooks : worldbooks).map((wb) => (
                <button
                  key={wb.id}
                  type="button"
                  onClick={() => {
                    setActiveCollectionId(wb.id);
                    setEditingLoreId(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 font-medium transition ${
                    activeCollectionId === wb.id
                      ? 'bg-[#18181B] text-white'
                      : 'border border-[#E4E2DC] bg-[#FAF9F6] text-[#52525B] hover:text-[#18181B]'
                  }`}
                >
                  {wb.name} ({wb.entries.filter((e) => e.enabled).length}/{wb.entries.length})
                </button>
              ))}
            </div>

            {(activeCard || worldbooks.length > 0) && (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-[160px] flex-1">
                    <Search className="absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#A1A1AA]" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="搜索条目名称、关键词或内容..."
                      className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] py-2 pr-3 pl-9 text-xs text-[#18181B] focus:border-[#18181B] focus:outline-none"
                    />
                  </div>
                  <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E4E2DC] bg-[#FAF9F6] px-2.5 py-2 text-[11px] text-[#3F3F46]">
                    <input
                      type="checkbox"
                      checked={onlyEnabledLore}
                      onChange={(e) => setOnlyEnabledLore(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#18181B]"
                    />
                    仅看已启用
                  </label>
                  <button
                    type="button"
                    onClick={handleAddLoreEntry}
                    className="flex items-center gap-1 rounded-lg border border-[#E2DFD7] bg-white px-2.5 py-2 text-[11px] font-medium text-[#18181B] hover:bg-[#F3F2EE]"
                  >
                    <Plus className="h-3.5 w-3.5" /> 新增
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllCurrentLore(true)}
                    className="flex items-center gap-1 rounded-lg border border-[#E4E2DC] bg-[#FAF9F6] px-2.5 py-2 text-[11px] text-[#3F3F46] hover:bg-[#EFECE6]"
                  >
                    <CheckSquare className="h-3.5 w-3.5" /> 全选
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllCurrentLore(false)}
                    className="flex items-center gap-1 rounded-lg border border-[#E4E2DC] bg-[#FAF9F6] px-2.5 py-2 text-[11px] text-[#3F3F46] hover:bg-[#EFECE6]"
                  >
                    <Square className="h-3.5 w-3.5" /> 全不选
                  </button>
                </div>

                <div className="space-y-2">
                  {currentLoreEntries
                    .filter((e) => {
                      if (onlyEnabledLore && !e.enabled) return false;
                      if (!q) return true;
                      return (
                        (e.comment || '').toLowerCase().includes(q) ||
                        e.keys.join(',').toLowerCase().includes(q) ||
                        e.content.toLowerCase().includes(q)
                      );
                    })
                    .map((entry) => {
                      const isEditingThis = editingLoreId === String(entry.id) && loreDraft;
                      return (
                        <div
                          key={String(entry.id)}
                          className={`rounded-xl border p-3 transition ${
                            entry.enabled
                              ? 'border-[#E6E4DE] bg-[#FAF9F6]'
                              : 'border-[#EFECE6] bg-[#FAF9F6]/50 opacity-65'
                          }`}
                        >
                          <div className="mb-1 flex items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-[#18181B]">
                                {entry.comment || `条目 #${entry.id}`}
                              </span>
                              {entry.constant && (
                                <span className="rounded bg-[#18181B]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#18181B]">
                                  常驻
                                </span>
                              )}
                              {entry.keys.length > 0 && (
                                <span className="truncate text-[10px] text-[#71717A]">
                                  词: {entry.keys.slice(0, 3).join(', ')}
                                  {entry.keys.length > 3 ? '…' : ''}
                                </span>
                              )}
                            </div>

                            {/* 右侧操作：修改按钮 + 启用复选框 */}
                            <div className="flex shrink-0 items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  isEditingThis ? setEditingLoreId(null) : startEditLoreEntry(entry)
                                }
                                className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${
                                  isEditingThis
                                    ? 'border-[#18181B] bg-[#18181B] text-white'
                                    : 'border-[#E2DFD7] bg-white text-[#52525B] hover:border-[#18181B] hover:text-[#18181B]'
                                }`}
                                title="修改此条目"
                              >
                                <Edit3 className="h-3 w-3" />
                                修改
                              </button>
                              <input
                                type="checkbox"
                                checked={entry.enabled}
                                onChange={() => toggleLoreEntry(entry.id)}
                                className="h-4 w-4 cursor-pointer accent-[#18181B]"
                              />
                            </div>
                          </div>

                          {!isEditingThis ? (
                            <div className="line-clamp-2 text-[11px] leading-relaxed text-[#71717A]">
                              {entry.content || '（无正文内容）'}
                            </div>
                          ) : (
                            <div className="mt-3 space-y-2.5 border-t border-[#E6E4DE] pt-3">
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                <div>
                                  <label className="mb-1 block text-[11px] text-[#71717A]">
                                    条目名称
                                  </label>
                                  <input
                                    type="text"
                                    value={loreDraft.comment}
                                    onChange={(e) =>
                                      setLoreDraft({ ...loreDraft, comment: e.target.value })
                                    }
                                    className="w-full rounded-lg border border-[#E2DFD7] bg-white px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#18181B] focus:outline-none"
                                  />
                                </div>
                                <div>
                                  <label className="mb-1 block text-[11px] text-[#71717A]">
                                    触发关键词（逗号分隔）
                                  </label>
                                  <input
                                    type="text"
                                    value={loreDraft.keysText}
                                    onChange={(e) =>
                                      setLoreDraft({ ...loreDraft, keysText: e.target.value })
                                    }
                                    placeholder="关键词1, 关键词2"
                                    className="w-full rounded-lg border border-[#E2DFD7] bg-white px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#18181B] focus:outline-none"
                                  />
                                </div>
                              </div>

                              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                                <div>
                                  <label className="mb-1 block text-[11px] text-[#71717A]">
                                    注入位置
                                  </label>
                                  <select
                                    value={loreDraft.placement}
                                    onChange={(e) =>
                                      setLoreDraft({
                                        ...loreDraft,
                                        placement: e.target.value as LoreDraft['placement'],
                                      })
                                    }
                                    className="w-full rounded-lg border border-[#E2DFD7] bg-white px-2 py-1.5 text-xs text-[#18181B]"
                                  >
                                    <option value="before_char">角色设定前</option>
                                    <option value="after_char">角色设定后</option>
                                    <option value="at_depth">按深度插入</option>
                                  </select>
                                </div>
                                <div>
                                  <label className="mb-1 block text-[11px] text-[#71717A]">
                                    深度 (Depth)
                                  </label>
                                  <input
                                    type="number"
                                    value={loreDraft.depth}
                                    onChange={(e) =>
                                      setLoreDraft({ ...loreDraft, depth: Number(e.target.value) })
                                    }
                                    className="w-full rounded-lg border border-[#E2DFD7] bg-white px-2 py-1.5 text-xs text-[#18181B]"
                                  />
                                </div>
                                <div>
                                  <label className="mb-1 block text-[11px] text-[#71717A]">
                                    排序 (Order)
                                  </label>
                                  <input
                                    type="number"
                                    value={loreDraft.order}
                                    onChange={(e) =>
                                      setLoreDraft({ ...loreDraft, order: Number(e.target.value) })
                                    }
                                    className="w-full rounded-lg border border-[#E2DFD7] bg-white px-2 py-1.5 text-xs text-[#18181B]"
                                  />
                                </div>
                                <label className="flex cursor-pointer items-end gap-2 pb-1.5 text-xs text-[#3F3F46]">
                                  <input
                                    type="checkbox"
                                    checked={loreDraft.constant}
                                    onChange={(e) =>
                                      setLoreDraft({ ...loreDraft, constant: e.target.checked })
                                    }
                                    className="h-4 w-4 accent-[#18181B]"
                                  />
                                  <span>常驻激活</span>
                                </label>
                              </div>

                              <div>
                                <label className="mb-1 block text-[11px] text-[#71717A]">
                                  条目内容
                                </label>
                                <textarea
                                  rows={6}
                                  value={loreDraft.content}
                                  onChange={(e) =>
                                    setLoreDraft({ ...loreDraft, content: e.target.value })
                                  }
                                  className="w-full rounded-lg border border-[#E2DFD7] bg-white p-2.5 text-xs leading-relaxed text-[#18181B] focus:border-[#18181B] focus:outline-none"
                                />
                              </div>

                              <div className="flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => deleteLoreEntry(entry.id)}
                                  className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-rose-600 hover:bg-rose-50"
                                >
                                  <Trash2 className="h-3.5 w-3.5" /> 删除条目
                                </button>
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingLoreId(null);
                                      setLoreDraft(null);
                                    }}
                                    className="rounded-lg border border-[#E2DFD7] bg-white px-3 py-1.5 text-xs text-[#52525B] hover:bg-[#F3F2EE]"
                                  >
                                    取消
                                  </button>
                                  <button
                                    type="button"
                                    onClick={saveEditLoreEntry}
                                    className="flex items-center gap-1 rounded-lg bg-[#18181B] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#27272A]"
                                  >
                                    <Check className="h-3.5 w-3.5" /> 保存修改
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              </>
            )}
          </div>
        )}

        {/* ===== 子视图：正则 ===== */}
        {view === 'regex' && (
          <div className="flex-1 space-y-5 overflow-y-auto p-4 text-xs sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => rxInputRef.current?.click()}
                className="flex items-center gap-1.5 rounded-xl bg-[#18181B] px-3.5 py-2 font-medium text-white hover:bg-[#27272A]"
              >
                <FileUp className="h-3.5 w-3.5" /> 导入全局正则 (.json)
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
            </div>

            {activeCard && (
              <div>
                <h3 className="mb-2 font-semibold text-[#18181B]">
                  {activeCard.name} 自带正则 ({cardRegexScripts.length})
                </h3>
                {cardRegexScripts.length === 0 ? (
                  <p className="text-[#A1A1AA]">无</p>
                ) : (
                  <div className="space-y-2">
                    {cardRegexScripts.map((rx) => (
                      <RegexRow key={rx.id} rx={rx} onToggle={() => toggleCardRegex(rx.id)} />
                    ))}
                  </div>
                )}
              </div>
            )}

            {presetRegexScripts.length > 0 && (
              <div>
                <h3 className="mb-2 font-semibold text-[#18181B]">
                  当前预设内嵌正则 ({presetRegexScripts.length})
                </h3>
                <div className="space-y-2">
                  {presetRegexScripts.map((rx) => (
                    <RegexRow key={rx.id} rx={rx} onToggle={() => togglePresetRegex(rx.id)} />
                  ))}
                </div>
              </div>
            )}

            <div>
              <h3 className="mb-2 font-semibold text-[#18181B]">
                全局正则库 ({globalRegexScripts.length})
              </h3>
              {globalRegexScripts.length === 0 ? (
                <p className="text-[#A1A1AA]">暂未导入独立全局正则</p>
              ) : (
                <div className="space-y-2">
                  {globalRegexScripts.map((rx) => (
                    <RegexRow
                      key={rx.id}
                      rx={rx}
                      onToggle={() => onToggleGlobalRegex(rx.id)}
                      onDelete={() => onDeleteGlobalRegex(rx.id)}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ===== 子视图：主题 ===== */}
        {view === 'themes' && (
          <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => thmInputRef.current?.click()}
                className="flex items-center gap-1.5 rounded-xl bg-[#18181B] px-3.5 py-2 font-medium text-white hover:bg-[#27272A]"
              >
                <FileUp className="h-3.5 w-3.5" /> 导入主题包 (.thm)
              </button>
              <input
                ref={thmInputRef}
                type="file"
                accept=".thm,.zip"
                multiple
                onChange={(e) => {
                  handleImportTheme(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <span className="text-[11px] text-[#71717A]">
                支持 Tavo 主题格式（tavo_theme_v1）
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div
                onClick={() => onUpdateSettings({ ...settings, activeThemeId: '' })}
                className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition ${
                  !settings.activeThemeId
                    ? 'border-[#18181B] bg-[#FAF9F6]'
                    : 'border-[#E6E4DE] bg-white hover:bg-[#FAF9F6]'
                }`}
              >
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-[#E2DFD7] bg-[#FAF9F6]">
                  <Palette className="h-5 w-5 text-[#18181B]" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-[#18181B]">默认极简</div>
                  <div className="text-[11px] text-[#71717A]">暖白纸面 · 炭黑阅读排版</div>
                </div>
                {!settings.activeThemeId && <Check className="h-4 w-4 text-[#18181B]" />}
              </div>

              {BUILT_IN_THEMES.map((meta) => {
                const cached = themes.find((t) => t.id === meta.id);
                const selected = settings.activeThemeId === meta.id;
                const isLoading = loadingThemeId === meta.id;
                return (
                  <div
                    key={meta.id}
                    onClick={() => !isLoading && handleSelectBuiltInTheme(meta)}
                    className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition ${
                      selected
                        ? 'border-[#18181B] bg-[#FAF9F6]'
                        : 'border-[#E6E4DE] bg-white hover:bg-[#FAF9F6]'
                    }`}
                  >
                    {cached?.coverDataUrl ? (
                      <img
                        src={cached.coverDataUrl}
                        alt={meta.name}
                        className="h-12 w-12 shrink-0 rounded-lg border border-[#E2DFD7] object-cover"
                      />
                    ) : (
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-[#E2DFD7] bg-[#EFECE6] text-sm font-bold text-[#18181B]">
                        {meta.name.slice(0, 1)}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-[#18181B]">{meta.name}</span>
                        <span className="rounded bg-[#EFECE6] px-1.5 py-0.5 text-[10px] text-[#52525B]">
                          内置
                        </span>
                      </div>
                      <div className="truncate text-[11px] text-[#71717A]">
                        {isLoading ? '正在加载主题资源...' : meta.subtitle}
                      </div>
                    </div>
                    {selected && <Check className="h-4 w-4 shrink-0 text-[#18181B]" />}
                  </div>
                );
              })}

              {themes
                .filter((t) => !t.isBuiltIn)
                .map((th) => {
                  const selected = settings.activeThemeId === th.id;
                  return (
                    <div
                      key={th.id}
                      onClick={() => onUpdateSettings({ ...settings, activeThemeId: th.id })}
                      className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition ${
                        selected
                          ? 'border-[#18181B] bg-[#FAF9F6]'
                          : 'border-[#E6E4DE] bg-white hover:bg-[#FAF9F6]'
                      }`}
                    >
                      {th.coverDataUrl ? (
                        <img
                          src={th.coverDataUrl}
                          alt={th.name}
                          className="h-12 w-12 shrink-0 rounded-lg border border-[#E2DFD7] object-cover"
                        />
                      ) : (
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[#EFECE6] text-sm font-bold text-[#18181B]">
                          {th.name.slice(0, 1)}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold text-[#18181B]">{th.name}</div>
                        <div className="text-[11px] text-[#71717A]">已导入主题</div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteTheme(th.id);
                        }}
                        className="rounded p-1 text-[#A1A1AA] hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
            </div>
          </div>
        )}

        {/* ===== 子视图：角色设定 · MVU 变量 · Prompt 预览 ===== */}
        {view === 'card-tools' && activeCard && (
          <div className="flex flex-1 flex-col overflow-hidden text-xs">
            <div className="flex items-center justify-between border-b border-[#ECEAE4] bg-[#FAF9F6] px-4">
              <div className="flex">
                {[
                  { id: 'mvu' as const, label: 'MVU 变量', icon: Database },
                  { id: 'info' as const, label: '角色设定', icon: FileText },
                  { id: 'prompt' as const, label: 'Prompt 预览', icon: Terminal },
                ].map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setCardSubTab(t.id)}
                      className={`flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 font-medium ${
                        cardSubTab === t.id
                          ? 'border-[#18181B] text-[#18181B]'
                          : 'border-transparent text-[#71717A] hover:text-[#18181B]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {t.label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={handleExportCard}
                className="flex items-center gap-1 rounded-lg border border-[#E2DFD7] bg-white px-2.5 py-1 text-[11px] text-[#3F3F46] hover:bg-[#F3F2EE]"
              >
                <Download className="h-3 w-3" /> 导出卡JSON
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5">
              {cardSubTab === 'mvu' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[#71717A]">
                      当前最新楼层 MVU 变量（<code>stat_data</code>）：
                    </span>
                    <button
                      type="button"
                      onClick={handleSaveMvu}
                      className="rounded-lg bg-[#18181B] px-3 py-1.5 font-medium text-white hover:bg-[#27272A]"
                    >
                      应用修改
                    </button>
                  </div>
                  <textarea
                    rows={16}
                    value={mvuDraft}
                    onChange={(e) => setMvuDraft(e.target.value)}
                    className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] p-3 font-mono text-[11px] text-[#18181B] focus:border-[#18181B] focus:outline-none"
                  />
                </div>
              )}

              {cardSubTab === 'info' && (
                <div className="space-y-3 text-[#3F3F46]">
                  {activeCard.creator_notes && (
                    <div className="rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] p-3">
                      <div className="mb-1 font-semibold text-[#18181B]">作者说明</div>
                      <div className="whitespace-pre-wrap text-[#71717A]">
                        {activeCard.creator_notes}
                      </div>
                    </div>
                  )}
                  <div>
                    <div className="mb-1 font-semibold text-[#18181B]">角色描述</div>
                    <div className="whitespace-pre-wrap rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] p-3">
                      {activeCard.description || '（空）'}
                    </div>
                  </div>
                  {activeCard.personality && (
                    <div>
                      <div className="mb-1 font-semibold text-[#18181B]">性格</div>
                      <div className="whitespace-pre-wrap rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] p-3">
                        {activeCard.personality}
                      </div>
                    </div>
                  )}
                  {activeCard.scenario && (
                    <div>
                      <div className="mb-1 font-semibold text-[#18181B]">场景</div>
                      <div className="whitespace-pre-wrap rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] p-3">
                        {activeCard.scenario}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {cardSubTab === 'prompt' && (
                <div className="space-y-3">
                  {lastActivatedLore.length > 0 && (
                    <div className="rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] p-3">
                      <div className="mb-1 font-semibold text-[#18181B]">
                        最近一次触发的世界书 ({lastActivatedLore.length})
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {lastActivatedLore.map((t, idx) => (
                          <span
                            key={idx}
                            className="rounded border border-[#E2DFD7] bg-white px-2 py-0.5 text-[11px] text-[#52525B]"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {lastPromptPreview.length === 0 ? (
                    <div className="py-8 text-center text-[#A1A1AA]">
                      发送过一轮对话后，这里会显示实际发给大模型的完整上下文结构。
                    </div>
                  ) : (
                    lastPromptPreview.map((m, idx) => (
                      <div
                        key={idx}
                        className="rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] p-3"
                      >
                        <div className="mb-1 flex items-center justify-between">
                          <span className="font-mono text-[11px] font-semibold uppercase text-[#18181B]">
                            {m.role}
                          </span>
                          <span className="text-[11px] text-[#71717A]">{m.source}</span>
                        </div>
                        <pre className="max-h-48 overflow-auto whitespace-pre-wrap font-sans text-[11px] text-[#3F3F46]">
                          {m.content}
                        </pre>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function RegexRow({
  rx,
  onToggle,
  onDelete,
}: {
  rx: RegexScript;
  onToggle: () => void;
  onDelete?: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] p-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-[#18181B]">{rx.scriptName}</span>
          {rx.markdownOnly && (
            <span className="rounded bg-[#E4E2DC] px-1.5 py-0.5 text-[10px] text-[#3F3F46]">
              仅显示
            </span>
          )}
          {rx.promptOnly && (
            <span className="rounded border border-[#E2DFD7] bg-white px-1.5 py-0.5 text-[10px] text-[#52525B]">
              仅发送
            </span>
          )}
        </div>
        <div className="mt-1 truncate font-mono text-[11px] text-[#71717A]">{rx.findRegex}</div>
      </div>
      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={!rx.disabled}
          onChange={onToggle}
          className="h-4 w-4 cursor-pointer accent-[#18181B]"
        />
        {onDelete && (
          <button
            type="button"
            onClick={onDelete}
            className="rounded p-1 text-[#A1A1AA] hover:text-rose-600"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
