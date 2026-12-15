import { useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Brain,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Loader2,
  MessageCircleHeart,
  Plus,
  RotateCcw,
  ScrollText,
  Search,
  Settings,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import type {
  ApiProfile,
  AppSettings,
  CharacterCard,
  ChatMessage,
  ChatSession,
  PresetProfile,
} from '../types/tavern';
import {
  createDefaultBuildConfig,
  createDefaultThoughtProfile,
  exportThoughtLogJson,
  generateBuildExamples,
  generateBuiltThoughtPrompt,
  generateThoughtForMessage,
  getActiveMessageThought,
  importThoughtLogJson,
  readUtChatMeta,
  readUtSettings,
  saveThoughtVersionOnMessage,
  suggestBuildFromCard,
  UT_BUILTIN_TEMPLATES,
  UT_CHAR_ANGLES,
  UT_CHAR_VOICES,
  UT_NARR_ANGLES,
  UT_NARR_VOICES,
  UT_RULES,
  type ProfileTargetType,
  type ThoughtBuildConfig,
  type ThoughtProfile,
  type UnspokenThoughtsChatMeta,
  type UnspokenThoughtsSettings,
  type UserThoughtMode,
} from '../lib/unspokenThoughts';

export type UnspokenThoughtsTab = 'profiles' | 'myThoughts' | 'log' | 'settings';

interface UnspokenThoughtsModalProps {
  initialTab?: UnspokenThoughtsTab;
  card: CharacterCard | null;
  chat: ChatSession | null;
  preset: PresetProfile | null;
  settings: AppSettings;
  activeApi: ApiProfile | null;
  onSaveUtSettings: (next: UnspokenThoughtsSettings) => Promise<void>;
  onSaveUtChatMeta: (chatId: string, next: UnspokenThoughtsChatMeta) => Promise<void>;
  onUpdateChatMessages: (chatId: string, nextMessages: ChatMessage[], favourites?: string[]) => Promise<void>;
  onShowToast: (msg: string) => void;
  onClose: () => void;
}

export function UnspokenThoughtsModal({
  initialTab = 'profiles',
  card,
  chat,
  preset,
  settings,
  activeApi,
  onSaveUtSettings,
  onSaveUtChatMeta,
  onUpdateChatMessages,
  onShowToast,
  onClose,
}: UnspokenThoughtsModalProps) {
  const [tab, setTab] = useState<UnspokenThoughtsTab>(initialTab);
  const [ut, setUt] = useState<UnspokenThoughtsSettings>(() => readUtSettings(settings));
  const [meta, setMeta] = useState<UnspokenThoughtsChatMeta>(() => readUtChatMeta(chat));

  const utRef = useRef(ut);
  utRef.current = ut;
  const metaRef = useRef(meta);
  metaRef.current = meta;

  // 想法档案状态
  const [profileScope, setProfileScope] = useState<'global' | 'chat'>(() => {
    if (card && readUtChatMeta(chat).chatProfiles[`char:${card.id}`]) return 'chat';
    return 'global';
  });
  const [buildBusy, setBuildBusy] = useState(false);
  const [suggestBusy, setSuggestBusy] = useState(false);
  const [exBusy, setExBusy] = useState(false);
  const [viewingVersionIdx, setViewingVersionIdx] = useState<number>(-1);
  const [customVoiceInput, setCustomVoiceInput] = useState('');
  const [customAngleName, setCustomAngleName] = useState('');
  const [customAngleDesc, setCustomAngleDesc] = useState('');
  const [newExampleInput, setNewExampleInput] = useState('');

  // 我的想法人设状态
  const [personaDraftName, setPersonaDraftName] = useState('');

  // 想法日志状态
  const [logSearch, setLogSearch] = useState('');
  const [logFilterRole, setLogFilterRole] = useState<'all' | 'assistant' | 'user'>('all');
  const [logOnlyFav, setLogOnlyFav] = useState(false);
  const [expandedVersions, setExpandedVersions] = useState<Record<string, boolean>>({});
  const [importOpen, setImportOpen] = useState(false);
  const [importJsonText, setImportJsonText] = useState('');

  // 揭示最新想法
  const [revealBusy, setRevealBusy] = useState(false);
  const [templatesExpanded, setTemplatesExpanded] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  const persistUt = (patch: Partial<UnspokenThoughtsSettings>) => {
    const next = { ...utRef.current, ...patch };
    utRef.current = next;
    setUt(next);
    void onSaveUtSettings(next);
  };

  const persistMeta = (patch: Partial<UnspokenThoughtsChatMeta>) => {
    const next = { ...metaRef.current, ...patch };
    metaRef.current = next;
    setMeta(next);
    if (chat) {
      void onSaveUtChatMeta(chat.id, next);
    }
  };

  const charKey = card ? `char:${card.id}` : '';
  const activeProfile: ThoughtProfile = useMemo(() => {
    if (!charKey) return createDefaultThoughtProfile();
    const raw =
      profileScope === 'chat'
        ? meta.chatProfiles[charKey] || ut.globalProfiles[charKey]
        : ut.globalProfiles[charKey];
    if (!raw) return createDefaultThoughtProfile();
    return {
      ...createDefaultThoughtProfile(),
      ...raw,
      build: { ...createDefaultBuildConfig(), ...(raw.build || {}) },
      versions: Array.isArray(raw.versions) ? raw.versions : [],
    };
  }, [charKey, profileScope, meta.chatProfiles, ut.globalProfiles]);

  const hasChatOwnProfile = Boolean(charKey && meta.chatProfiles[charKey]);

  const updateCurrentProfile = (updater: (p: ThoughtProfile) => ThoughtProfile) => {
    if (!charKey) return;
    const nextProf = updater(activeProfile);
    if (profileScope === 'chat') {
      persistMeta({
        chatProfiles: { ...metaRef.current.chatProfiles, [charKey]: nextProf },
      });
    } else {
      persistUt({
        globalProfiles: { ...utRef.current.globalProfiles, [charKey]: nextProf },
      });
    }
  };

  const updateBuild = (patch: Partial<ThoughtBuildConfig>) => {
    updateCurrentProfile((p) => ({
      ...p,
      build: { ...p.build, ...patch },
    }));
  };

  const handleSuggestFromCard = async () => {
    if (!card || suggestBusy) return;
    setSuggestBusy(true);
    try {
      const res = await suggestBuildFromCard({
        card,
        type: activeProfile.build.type,
        activeApi,
        proxyAccessPassword: settings.proxyAccessPassword,
      });
      const narr = activeProfile.build.type === 'Narrator';
      const nextAngles = { ...activeProfile.build.angles };
      const pool = narr ? UT_NARR_ANGLES : UT_CHAR_ANGLES;
      for (const a of pool) {
        if (res.oftenAngles.includes(a.id)) nextAngles[a.id] = { on: true, f: 'often' };
        else if (res.rareAngles.includes(a.id)) nextAngles[a.id] = { on: true, f: 'rare' };
        else nextAngles[a.id] = { on: false, f: a.defaultFreq };
      }
      updateBuild({
        ...(narr ? { narrVoices: res.voices } : { voices: res.voices }),
        angles: nextAngles,
      });
      onShowToast('已根据角色卡推荐语气与角度');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : '推荐失败');
    } finally {
      setSuggestBusy(false);
    }
  };

  const handleGeneratePrompt = async () => {
    if (!card || buildBusy) return;
    setBuildBusy(true);
    try {
      const generated = await generateBuiltThoughtPrompt({
        build: activeProfile.build,
        charName: card.name,
        previousVersions: activeProfile.versions,
        activeApi,
        proxyAccessPassword: settings.proxyAccessPassword,
      });
      const nextVersions = [...activeProfile.versions, generated].slice(-8);
      setViewingVersionIdx(nextVersions.length - 1);
      updateCurrentProfile((p) => ({
        ...p,
        versions: nextVersions,
      }));
      onShowToast('已生成新的提示词版本');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : '生成提示词失败');
    } finally {
      setBuildBusy(false);
    }
  };

  const handleGenerateExamples = async () => {
    if (!card || exBusy) return;
    setExBusy(true);
    try {
      const items = await generateBuildExamples({
        build: activeProfile.build,
        charName: card.name,
        count: activeProfile.build.exCount || 3,
        activeApi,
        proxyAccessPassword: settings.proxyAccessPassword,
      });
      if (!items.length) throw new Error('未能生成示例');
      if (activeProfile.build.type === 'Narrator') {
        updateBuild({ narrExamples: items });
      } else {
        updateBuild({ examples: items });
      }
      onShowToast(`已生成 ${items.length} 条示例`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : '生成示例失败');
    } finally {
      setExBusy(false);
    }
  };

  const handleRevealLatest = async () => {
    if (!chat || !card || revealBusy) return;
    let targetIdx = -1;
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      const m = chat.messages[i];
      if (!m.isHidden && m.role === 'assistant') {
        targetIdx = i;
        break;
      }
    }
    if (targetIdx < 0) {
      onShowToast('当前对话没有找到可揭示的 AI 回复');
      return;
    }
    setRevealBusy(true);
    try {
      const thought = await generateThoughtForMessage({
        targetIndex: targetIdx,
        messages: chat.messages,
        card,
        preset,
        userName: settings.userName,
        userPersona: settings.userPersona,
        utSettings: ut,
        chatMeta: meta,
        activeApi,
        proxyAccessPassword: settings.proxyAccessPassword,
      });
      const nextMsgs = chat.messages.map((m, idx) =>
        idx === targetIdx
          ? saveThoughtVersionOnMessage(m, thought, { keepInContext: ut.keepThoughtInContext })
          : m
      );
      await onUpdateChatMessages(chat.id, nextMsgs);
      onShowToast('已揭示最新回复的内心想法！');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : '揭示失败');
    } finally {
      setRevealBusy(false);
    }
  };

  // 日志列表计算
  const logEntries = useMemo(() => {
    if (!chat) return [];
    const favSet = new Set(meta.favourites);
    const q = logSearch.trim().toLowerCase();
    return chat.messages
      .map((m, idx) => {
        const info = getActiveMessageThought(m);
        if (!info.history.length) return null;
        const speaker = m.role === 'user' ? settings.userName || '我' : m.name || card?.name || '角色';
        return {
          floor: idx,
          message: m,
          speaker,
          history: info.history,
          activeIndex: info.activeIndex,
          current: info.current,
          isFav: favSet.has(m.id),
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .filter((item) => {
        if (logFilterRole !== 'all' && item.message.role !== logFilterRole) return false;
        if (logOnlyFav && !item.isFav) return false;
        if (q) {
          const hitText = `${item.speaker}\n${item.history.join('\n')}`.toLowerCase();
          if (!hitText.includes(q)) return false;
        }
        return true;
      });
  }, [chat, meta.favourites, logSearch, logFilterRole, logOnlyFav, settings.userName, card?.name]);

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((c) => (c === key ? '' : c)), 1500);
    } catch {
      onShowToast('复制失败');
    }
  };

  const handleExportJson = () => {
    if (!chat) return;
    const json = exportThoughtLogJson(chat, card?.name || '角色', settings.userName || '旅人', meta);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `unspoken-thoughts-${card?.name || 'chat'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (rawText: string) => {
    if (!chat) return;
    try {
      const res = importThoughtLogJson(rawText, chat);
      if (!res.importedCount) {
        onShowToast('没有想法与此聊天的消息匹配');
        return;
      }
      const nextFavs = Array.from(new Set([...meta.favourites, ...res.favourites]));
      await onUpdateChatMessages(chat.id, res.updatedMessages, nextFavs);
      persistMeta({ favourites: nextFavs });
      setImportOpen(false);
      setImportJsonText('');
      onShowToast(
        res.skippedCount > 0
          ? `已导入 ${res.importedCount} 条想法（跳过 ${res.skippedCount} 条不匹配）`
          : `已导入 ${res.importedCount} 条想法`
      );
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : '导入 JSON 失败');
    }
  };

  const curVersionIdx =
    viewingVersionIdx >= 0 && viewingVersionIdx < activeProfile.versions.length
      ? viewingVersionIdx
      : activeProfile.versions.length - 1;
  const curVersionText = curVersionIdx >= 0 ? activeProfile.versions[curVersionIdx] : '';

  const isNarr = activeProfile.build.type === 'Narrator';
  const voicePool = isNarr ? UT_NARR_VOICES : UT_CHAR_VOICES;
  const selectedVoices = isNarr ? activeProfile.build.narrVoices : activeProfile.build.voices;
  const customVoices = isNarr
    ? activeProfile.build.customNarrVoices
    : activeProfile.build.customVoices;
  const anglePool = isNarr ? UT_NARR_ANGLES : UT_CHAR_ANGLES;
  const exampleList = isNarr ? activeProfile.build.narrExamples : activeProfile.build.examples;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-3 backdrop-blur-[1px] sm:p-5"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#DFDCD3] bg-[#FAF9F6] text-[#18181B] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between gap-2 border-b border-[#E6E4DE] bg-[#F3F2EE] px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#D5D1C8] bg-white text-[#8C5122]">
              <Brain className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold tracking-tight text-[#18181B]">
                  未说出口的想法
                </h2>
                <span className="hidden rounded-full border border-[#E2DFD7] bg-white px-2 py-0.5 text-[10px] text-[#71717A] sm:inline-block">
                  v6.10.0 移植
                </span>
              </div>
              <p className="truncate text-[11px] text-[#71717A]">
                {meta.chatOffAll
                  ? '本聊天已关闭想法'
                  : ut.autoInstructions
                    ? '自动指令已开启 · AI 回复末尾附带心声'
                    : '手动模式 · 可通过气泡「添加想法」或侧栏揭示'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#71717A] transition hover:bg-[#EAE6DD] hover:text-[#18181B]"
            title="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 4 页签导航 */}
        <div className="grid grid-cols-4 gap-1 border-b border-[#E6E4DE] bg-[#F3F2EE]/60 px-3 py-2 sm:px-5">
          {(
            [
              { id: 'profiles', label: '想法档案', icon: Sparkles },
              { id: 'myThoughts', label: '我的想法', icon: MessageCircleHeart },
              { id: 'log', label: '想法日志', icon: ScrollText },
              { id: 'settings', label: '通用设置', icon: Settings },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-1.5 text-xs font-medium transition ${
                  tab === item.id
                    ? 'border border-[#D5D1C8] bg-white text-[#18181B] shadow-xs'
                    : 'text-[#52525B] hover:bg-[#EAE6DD]/60'
                }`}
              >
                <Icon className="h-3.5 w-3.5 text-[#8C5122]" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* 内容区 */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {/* ============ 1. 想法档案 ============ */}
          {tab === 'profiles' && (
            <>
              {!card ? (
                <div className="rounded-2xl border border-dashed border-[#DFDCD3] bg-[#F3F2EE]/60 p-8 text-center text-xs text-[#71717A]">
                  请先选择一个角色卡，再为该角色配置专属想法档案或关闭想法。
                </div>
              ) : (
                <>
                  {/* 本聊天控制 + 作用范围 */}
                  <div className="rounded-2xl border border-[#E2DFD7] bg-white p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-[#18181B]">
                          {card.name} 的想法档案
                        </div>
                        <div className="text-[11px] text-[#71717A]">
                          可配置全局共享档案，或切换为「仅本聊天」独立版本
                        </div>
                      </div>

                      <div className="flex items-center gap-1 rounded-xl border border-[#E4E2DC] bg-[#FAF9F6] p-1 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setProfileScope('global')}
                          className={`rounded-lg px-2.5 py-1 font-medium transition ${
                            profileScope === 'global'
                              ? 'bg-[#18181B] text-white'
                              : 'text-[#52525B] hover:text-[#18181B]'
                          }`}
                        >
                          所有聊天
                        </button>
                        <button
                          type="button"
                          onClick={() => setProfileScope('chat')}
                          className={`rounded-lg px-2.5 py-1 font-medium transition ${
                            profileScope === 'chat'
                              ? 'bg-[#18181B] text-white'
                              : 'text-[#52525B] hover:text-[#18181B]'
                          }`}
                        >
                          仅本聊天{hasChatOwnProfile ? ' •' : ''}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2 border-t border-[#F0EEE8] pt-3 sm:grid-cols-2">
                      <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] px-3 py-2 text-xs">
                        <span>启用 {card.name} 的想法</span>
                        <input
                          type="checkbox"
                          checked={activeProfile.enabled && !meta.chatOffChars[card.id]}
                          onChange={(e) => {
                            const on = e.target.checked;
                            updateCurrentProfile((p) => ({ ...p, enabled: on }));
                            if (chat) {
                              persistMeta({
                                chatOffChars: { ...metaRef.current.chatOffChars, [card.id]: !on },
                              });
                            }
                          }}
                          className="accent-[#8C5122]"
                        />
                      </label>

                      <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] px-3 py-2 text-xs">
                        <span>本聊天关闭全部想法</span>
                        <input
                          type="checkbox"
                          checked={meta.chatOffAll}
                          onChange={(e) => persistMeta({ chatOffAll: e.target.checked })}
                          className="accent-[#8C5122]"
                        />
                      </label>
                    </div>

                    {profileScope === 'chat' && hasChatOwnProfile && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            const next = { ...metaRef.current.chatProfiles };
                            delete next[charKey];
                            persistMeta({ chatProfiles: next });
                            onShowToast('已移除本聊天专属档案，恢复使用全局档案');
                          }}
                          className="text-[11px] text-rose-600 hover:underline"
                        >
                          删除本聊天专属版本（回退全局）
                        </button>
                      </div>
                    )}
                  </div>

                  {/* 模式切换：构建 vs 默认 */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => updateCurrentProfile((p) => ({ ...p, mode: 'build' }))}
                      className={`flex-1 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                        activeProfile.mode === 'build'
                          ? 'border-[#8C5122] bg-white text-[#18181B] shadow-xs'
                          : 'border-[#E2DFD7] bg-[#F3F2EE]/70 text-[#52525B]'
                      }`}
                    >
                      🧩 构建助手（勾选生成提示词）
                    </button>
                    <button
                      type="button"
                      onClick={() => updateCurrentProfile((p) => ({ ...p, mode: 'default' }))}
                      className={`flex-1 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                        activeProfile.mode === 'default'
                          ? 'border-[#8C5122] bg-white text-[#18181B] shadow-xs'
                          : 'border-[#E2DFD7] bg-[#F3F2EE]/70 text-[#52525B]'
                      }`}
                    >
                      📝 当前提示词（直接查看 / 编辑）
                    </button>
                  </div>

                  {activeProfile.mode === 'default' ? (
                    <div className="rounded-2xl border border-[#E2DFD7] bg-white p-4 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-semibold text-[#18181B]">
                          实际生效的想法提示词
                        </label>
                        <span className="text-[11px] text-[#71717A]">
                          支持 {'{{char}}'} / {'{{user}}'}；留空则沿用卡/预设/默认
                        </span>
                      </div>
                      <textarea
                        rows={7}
                        value={activeProfile.prompt}
                        onChange={(e) =>
                          updateCurrentProfile((p) => ({ ...p, prompt: e.target.value }))
                        }
                        placeholder="留空时自动回退到角色卡 <thought_prompt>、预设或插件默认提示词…"
                        className="w-full resize-y rounded-xl border border-[#D5D1C8] bg-[#FAF9F6] px-3 py-2 text-xs leading-relaxed text-[#18181B] focus:border-[#8C5122] focus:outline-none"
                      />
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {/* 1. 对象与视角 */}
                      <div className="rounded-2xl border border-[#E2DFD7] bg-white p-4 space-y-3">
                        <div className="text-xs font-semibold text-[#18181B]">
                          1. 对象与视角
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          {(
                            [
                              { id: 'Character', label: '单角色' },
                              { id: 'Narrator', label: '旁白（NPC）' },
                              { id: 'Multi', label: '多角色卡' },
                            ] as Array<{ id: ProfileTargetType; label: string }>
                          ).map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => updateBuild({ type: t.id })}
                              className={`rounded-xl border px-2.5 py-2 text-xs font-medium transition ${
                                activeProfile.build.type === t.id
                                  ? 'border-[#18181B] bg-[#18181B] text-white'
                                  : 'border-[#E4E2DC] bg-[#FAF9F6] text-[#27272A]'
                              }`}
                            >
                              {t.label}
                            </button>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-3 text-xs">
                          <span className="text-[#71717A]">人称视角：</span>
                          <label className="inline-flex items-center gap-1 cursor-pointer">
                            <input
                              type="radio"
                              checked={activeProfile.build.pov === 'first'}
                              onChange={() => updateBuild({ pov: 'first' })}
                              className="accent-[#8C5122]"
                            />
                            第一人称（“我”）
                          </label>
                          <label className="inline-flex items-center gap-1 cursor-pointer">
                            <input
                              type="radio"
                              checked={activeProfile.build.pov === 'third'}
                              onChange={() => updateBuild({ pov: 'third' })}
                              className="accent-[#8C5122]"
                            />
                            第三人称
                          </label>
                        </div>

                        {activeProfile.build.type === 'Narrator' && (
                          <div className="space-y-2 rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] p-3 text-xs">
                            <div className="flex items-center gap-3">
                              <span>每回复最多 NPC 数：</span>
                              <input
                                type="number"
                                min={1}
                                max={5}
                                value={activeProfile.build.maxNpc}
                                onChange={(e) =>
                                  updateBuild({ maxNpc: Math.max(1, Number(e.target.value) || 2) })
                                }
                                className="w-16 rounded-lg border border-[#D5D1C8] bg-white px-2 py-1 text-xs"
                              />
                            </div>
                            <label className="flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={activeProfile.build.skipNamed}
                                onChange={(e) => updateBuild({ skipNamed: e.target.checked })}
                                className="accent-[#8C5122]"
                              />
                              <span>禁止旁白替已命名的主要角色代写想法</span>
                            </label>
                            {activeProfile.build.skipNamed && (
                              <input
                                type="text"
                                value={activeProfile.build.namedChars.join(', ')}
                                onChange={(e) =>
                                  updateBuild({
                                    namedChars: e.target.value
                                      .split(/[,，]+/)
                                      .map((s) => s.trim())
                                      .filter(Boolean),
                                  })
                                }
                                placeholder="填写禁止代写的角色名（逗号分隔）"
                                className="w-full rounded-lg border border-[#D5D1C8] bg-white px-2.5 py-1.5 text-xs"
                              />
                            )}
                          </div>
                        )}
                      </div>

                      {/* 2. 长度与形式 */}
                      <div className="rounded-2xl border border-[#E2DFD7] bg-white p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-[#18181B]">
                            2. 长度与形式
                          </span>
                          <button
                            type="button"
                            onClick={() => updateBuild({ wmin: 15, wmax: 35 })}
                            className="inline-flex items-center gap-1 text-[11px] text-[#71717A] hover:text-[#18181B]"
                          >
                            <RotateCcw className="h-3 w-3" /> 重置为 15–35 字
                          </button>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-[#71717A]">字数范围：</span>
                          <input
                            type="number"
                            min={5}
                            max={200}
                            value={activeProfile.build.wmin}
                            onChange={(e) =>
                              updateBuild({ wmin: Math.max(5, Number(e.target.value) || 15) })
                            }
                            className="w-16 rounded-lg border border-[#D5D1C8] bg-[#FAF9F6] px-2 py-1 text-xs"
                          />
                          <span>到</span>
                          <input
                            type="number"
                            min={10}
                            max={300}
                            value={activeProfile.build.wmax}
                            onChange={(e) =>
                              updateBuild({ wmax: Math.max(10, Number(e.target.value) || 35) })
                            }
                            className="w-16 rounded-lg border border-[#D5D1C8] bg-[#FAF9F6] px-2 py-1 text-xs"
                          />
                          <span>字</span>
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div className="flex items-center gap-1.5 text-xs">
                            <span className="text-[#71717A]">形式：</span>
                            {(
                              [
                                { id: 'fragments', label: '碎片' },
                                { id: 'sentences', label: '句子' },
                                { id: 'mixed', label: '混合' },
                              ] as const
                            ).map((s) => (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => updateBuild({ shape: s.id })}
                                className={`rounded-lg border px-2 py-1 text-[11px] ${
                                  activeProfile.build.shape === s.id
                                    ? 'border-[#18181B] bg-[#18181B] text-white'
                                    : 'border-[#E4E2DC] bg-[#FAF9F6]'
                                }`}
                              >
                                {s.label}
                              </button>
                            ))}
                          </div>
                          <div className="flex items-center gap-1.5 text-xs">
                            <span className="text-[#71717A]">节奏：</span>
                            {(
                              [
                                { id: 'oneline', label: '一句' },
                                { id: 'looping', label: '追逐循环' },
                                { id: 'calm', label: '平静观察' },
                              ] as const
                            ).map((f) => (
                              <button
                                key={f.id}
                                type="button"
                                onClick={() => updateBuild({ flow: f.id })}
                                className={`rounded-lg border px-2 py-1 text-[11px] ${
                                  activeProfile.build.flow === f.id
                                    ? 'border-[#18181B] bg-[#18181B] text-white'
                                    : 'border-[#E4E2DC] bg-[#FAF9F6]'
                                }`}
                              >
                                {f.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* 3. 语气（支持从角色卡推荐） */}
                      <div className="rounded-2xl border border-[#E2DFD7] bg-white p-4 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="text-xs font-semibold text-[#18181B]">
                              3. 语气（建议 3–6 个，已选 {selectedVoices.length + customVoices.length} 个）
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={suggestBusy}
                            onClick={() => void handleSuggestFromCard()}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#D5D1C8] bg-[#FAF9F6] px-2.5 py-1 text-[11px] font-medium text-[#8C5122] hover:bg-[#EFECE6] disabled:opacity-50"
                          >
                            {suggestBusy ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Wand2 className="h-3 w-3" />
                            )}
                            {suggestBusy ? '分析角色卡中…' : '从角色卡推荐语气与角度'}
                          </button>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {voicePool.map((v) => {
                            const active = selectedVoices.includes(v.id);
                            return (
                              <button
                                key={v.id}
                                type="button"
                                title={v.d}
                                onClick={() => {
                                  const next = active
                                    ? selectedVoices.filter((x) => x !== v.id)
                                    : [...selectedVoices, v.id];
                                  updateBuild(isNarr ? { narrVoices: next } : { voices: next });
                                }}
                                className={`rounded-full border px-2.5 py-1 text-[11px] transition ${
                                  active
                                    ? 'border-[#8C5122] bg-[#8C5122] text-white'
                                    : 'border-[#E4E2DC] bg-[#FAF9F6] text-[#27272A] hover:bg-[#EFECE6]'
                                }`}
                              >
                                {v.n}
                              </button>
                            );
                          })}
                          {customVoices.map((cv) => (
                            <span
                              key={cv}
                              className="inline-flex items-center gap-1 rounded-full border border-[#8C5122] bg-[#8C5122] px-2.5 py-1 text-[11px] text-white"
                            >
                              {cv}
                              <button
                                type="button"
                                onClick={() => {
                                  const next = customVoices.filter((x) => x !== cv);
                                  updateBuild(
                                    isNarr ? { customNarrVoices: next } : { customVoices: next }
                                  );
                                }}
                                className="opacity-80 hover:opacity-100"
                              >
                                ×
                              </button>
                            </span>
                          ))}
                        </div>

                        <div className="flex gap-1.5 pt-1">
                          <input
                            type="text"
                            value={customVoiceInput}
                            onChange={(e) => setCustomVoiceInput(e.target.value)}
                            placeholder="添加自定义语气（如：口是心非的傲娇）"
                            className="flex-1 rounded-lg border border-[#D5D1C8] bg-[#FAF9F6] px-2.5 py-1 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const v = customVoiceInput.trim();
                              if (!v) return;
                              if (!customVoices.includes(v)) {
                                updateBuild(
                                  isNarr
                                    ? { customNarrVoices: [...customVoices, v] }
                                    : { customVoices: [...customVoices, v] }
                                );
                              }
                              setCustomVoiceInput('');
                            }}
                            className="rounded-lg border border-[#D5D1C8] px-2.5 py-1 text-xs hover:bg-[#EFECE6]"
                          >
                            添加
                          </button>
                        </div>

                        <input
                          type="text"
                          value={activeProfile.build.voiceNotes}
                          onChange={(e) => updateBuild({ voiceNotes: e.target.value })}
                          placeholder="语气备注（可选，例如：带点古风腔调、偶尔自我厌恶）"
                          className="w-full rounded-lg border border-[#D5D1C8] bg-[#FAF9F6] px-2.5 py-1.5 text-xs"
                        />
                      </div>

                      {/* 4. 角度池 */}
                      <div className="rounded-2xl border border-[#E2DFD7] bg-white p-4 space-y-2.5">
                        <div className="text-xs font-semibold text-[#18181B]">
                          4. 角度池（点击勾选；右边可切「常用 / 少用」）
                        </div>
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          {anglePool.map((a) => {
                            const st = activeProfile.build.angles[a.id] ?? {
                              on: a.defaultOn,
                              f: a.defaultFreq,
                            };
                            return (
                              <div
                                key={a.id}
                                className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs ${
                                  st.on
                                    ? 'border-[#D5D1C8] bg-[#FAF9F6]'
                                    : 'border-[#F0EEE8] bg-white opacity-70'
                                }`}
                              >
                                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5">
                                  <input
                                    type="checkbox"
                                    checked={st.on}
                                    onChange={(e) =>
                                      updateBuild({
                                        angles: {
                                          ...activeProfile.build.angles,
                                          [a.id]: { ...st, on: e.target.checked },
                                        },
                                      })
                                    }
                                    className="accent-[#8C5122]"
                                  />
                                  <span className="truncate font-medium" title={a.d}>
                                    {a.n}
                                  </span>
                                </label>
                                {st.on && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateBuild({
                                        angles: {
                                          ...activeProfile.build.angles,
                                          [a.id]: {
                                            ...st,
                                            f: st.f === 'rare' ? 'often' : 'rare',
                                          },
                                        },
                                      })
                                    }
                                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
                                      st.f === 'rare'
                                        ? 'bg-amber-100 text-amber-800'
                                        : 'bg-[#EAE6DD] text-[#52525B]'
                                    }`}
                                  >
                                    {st.f === 'rare' ? '少用' : '常用'}
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        <div className="flex flex-wrap gap-1.5 pt-1">
                          <input
                            type="text"
                            value={customAngleName}
                            onChange={(e) => setCustomAngleName(e.target.value)}
                            placeholder="自定义角度名"
                            className="w-28 rounded-lg border border-[#D5D1C8] bg-[#FAF9F6] px-2 py-1 text-xs"
                          />
                          <input
                            type="text"
                            value={customAngleDesc}
                            onChange={(e) => setCustomAngleDesc(e.target.value)}
                            placeholder="角度说明（可选）"
                            className="flex-1 rounded-lg border border-[#D5D1C8] bg-[#FAF9F6] px-2 py-1 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const n = customAngleName.trim();
                              if (!n) return;
                              updateBuild({
                                customAngles: [
                                  ...activeProfile.build.customAngles,
                                  {
                                    id: crypto.randomUUID(),
                                    n,
                                    d: customAngleDesc.trim(),
                                    on: true,
                                    f: 'often',
                                    kind: isNarr ? 'Narrator' : 'Character',
                                  },
                                ],
                              });
                              setCustomAngleName('');
                              setCustomAngleDesc('');
                            }}
                            className="rounded-lg border border-[#D5D1C8] px-2.5 py-1 text-xs hover:bg-[#EFECE6]"
                          >
                            添加角度
                          </button>
                        </div>
                      </div>

                      {/* 5. 规则 */}
                      <div className="rounded-2xl border border-[#E2DFD7] bg-white p-4 space-y-2">
                        <div className="text-xs font-semibold text-[#18181B]">5. 核心约束规则</div>
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          {UT_RULES.map((r) => (
                            <label
                              key={r.id}
                              title={r.d}
                              className="flex cursor-pointer items-start gap-2 rounded-xl border border-[#F0EEE8] bg-[#FAF9F6] px-2.5 py-2 text-xs"
                            >
                              <input
                                type="checkbox"
                                checked={activeProfile.build.rules[r.id] !== false}
                                onChange={(e) =>
                                  updateBuild({
                                    rules: { ...activeProfile.build.rules, [r.id]: e.target.checked },
                                  })
                                }
                                className="mt-0.5 accent-[#8C5122]"
                              />
                              <div>
                                <div className="font-medium text-[#18181B]">{r.n}</div>
                                <div className="text-[10px] text-[#71717A]">{r.d}</div>
                              </div>
                            </label>
                          ))}
                        </div>
                      </div>

                      {/* 6. 示例与生成 */}
                      <div className="rounded-2xl border border-[#E2DFD7] bg-white p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#18181B]">
                            6. 示例与生成提示词
                          </span>
                          <div className="flex items-center gap-2">
                            <select
                              value={activeProfile.build.exCount}
                              onChange={(e) => updateBuild({ exCount: Number(e.target.value) })}
                              className="rounded-lg border border-[#D5D1C8] bg-[#FAF9F6] px-2 py-1 text-[11px]"
                            >
                              {[1, 2, 3, 4].map((n) => (
                                <option key={n} value={n}>
                                  {n} 条示例
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={exBusy}
                              onClick={() => void handleGenerateExamples()}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#D5D1C8] bg-[#FAF9F6] px-2.5 py-1 text-[11px] hover:bg-[#EFECE6] disabled:opacity-50"
                            >
                              {exBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                              AI 生成示例
                            </button>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          {exampleList.map((ex, i) => (
                            <div key={i} className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={ex}
                                onChange={(e) => {
                                  const next = [...exampleList];
                                  next[i] = e.target.value;
                                  updateBuild(isNarr ? { narrExamples: next } : { examples: next });
                                }}
                                className="flex-1 rounded-lg border border-[#E4E2DC] bg-[#FAF9F6] px-2.5 py-1 text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const next = exampleList.filter((_, idx) => idx !== i);
                                  updateBuild(isNarr ? { narrExamples: next } : { examples: next });
                                }}
                                className="rounded p-1 text-[#A1A1AA] hover:text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              value={newExampleInput}
                              onChange={(e) => setNewExampleInput(e.target.value)}
                              placeholder="手写补充一条示例想法…"
                              className="flex-1 rounded-lg border border-[#D5D1C8] bg-[#FAF9F6] px-2.5 py-1 text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                if (!newExampleInput.trim()) return;
                                const next = [...exampleList, newExampleInput.trim()];
                                updateBuild(isNarr ? { narrExamples: next } : { examples: next });
                                setNewExampleInput('');
                              }}
                              className="rounded-lg border border-[#D5D1C8] px-2.5 py-1 text-xs hover:bg-[#EFECE6]"
                            >
                              添加
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F0EEE8] pt-3">
                          <button
                            type="button"
                            disabled={buildBusy}
                            onClick={() => void handleGeneratePrompt()}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#18181B] px-4 py-2 text-xs font-medium text-white hover:bg-[#27272A] disabled:opacity-50"
                          >
                            {buildBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Sparkles className="h-3.5 w-3.5" />
                            )}
                            {buildBusy
                              ? '正在生成提示词…'
                              : activeProfile.versions.length > 0
                                ? '生成新版本'
                                : '生成提示词'}
                          </button>

                          {curVersionText && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={curVersionIdx <= 0}
                                onClick={() => setViewingVersionIdx(curVersionIdx - 1)}
                                className="rounded border border-[#D5D1C8] p-1 disabled:opacity-30"
                              >
                                <ChevronLeft className="h-3.5 w-3.5" />
                              </button>
                              <span className="text-[11px] text-[#52525B]">
                                版本 {curVersionIdx + 1}/{activeProfile.versions.length}
                              </span>
                              <button
                                type="button"
                                disabled={curVersionIdx >= activeProfile.versions.length - 1}
                                onClick={() => setViewingVersionIdx(curVersionIdx + 1)}
                                className="rounded border border-[#D5D1C8] p-1 disabled:opacity-30"
                              >
                                <ChevronRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>

                        {curVersionText && (
                          <div className="space-y-2 rounded-xl border border-[#E4E2DC] bg-[#FAF9F6] p-3">
                            <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#27272A]">
                              {curVersionText}
                            </pre>
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  const nextV = activeProfile.versions.filter(
                                    (_, i) => i !== curVersionIdx
                                  );
                                  setViewingVersionIdx(Math.max(0, nextV.length - 1));
                                  updateCurrentProfile((p) => ({ ...p, versions: nextV }));
                                }}
                                className="rounded-lg border border-rose-200 px-2.5 py-1 text-[11px] text-rose-600 hover:bg-rose-50"
                              >
                                删除此版
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  updateCurrentProfile((p) => ({
                                    ...p,
                                    prompt: curVersionText,
                                    appliedIdx: curVersionIdx,
                                    mode: 'default',
                                  }));
                                  onShowToast('已应用到默认！该角色现在使用此提示词');
                                }}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#8C5122] px-3 py-1 text-[11px] font-medium text-white hover:opacity-90"
                              >
                                <Check className="h-3 w-3" /> 应用到默认
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {/* ============ 2. 我的想法 ============ */}
          {tab === 'myThoughts' && (
            <div className="space-y-4">
              <section className="rounded-2xl border border-[#E2DFD7] bg-white p-4 space-y-3">
                <div>
                  <h3 className="text-xs font-semibold text-[#18181B]">我的消息的想法模式</h3>
                  <p className="mt-0.5 text-[11px] text-[#71717A]">
                    为你发送的消息加上虚线边框的内心独白气泡（也支持在消息里直接手写 &lt;thought&gt;…&lt;/thought&gt;）
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      {
                        id: 'button',
                        title: '按钮',
                        desc: '最新消息下方出现“添加想法”',
                      },
                      {
                        id: 'auto',
                        title: '自动',
                        desc: '每次发送后自动生成想法',
                      },
                      {
                        id: 'off',
                        title: '关闭',
                        desc: '不自动生成，也不显示按钮',
                      },
                    ] as Array<{ id: UserThoughtMode; title: string; desc: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => persistUt({ userThoughtMode: m.id })}
                      className={`rounded-xl border p-3 text-left transition ${
                        ut.userThoughtMode === m.id
                          ? 'border-[#8C5122] bg-[#FAF9F6] ring-1 ring-[#8C5122]/20'
                          : 'border-[#E6E4DE] bg-white hover:border-[#CFCAC0]'
                      }`}
                    >
                      <div className="text-xs font-semibold text-[#18181B]">{m.title}</div>
                      <div className="mt-1 text-[10px] leading-relaxed text-[#71717A]">
                        {m.desc}
                      </div>
                    </button>
                  ))}
                </div>

                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] px-3 py-2.5 text-xs">
                  <div>
                    <div className="font-medium text-[#18181B]">对 AI 隐藏我的想法（推荐）</div>
                    <div className="text-[11px] text-[#71717A]">
                      即使开启了「在上下文中保留想法」，角色也无法偷看或读取你的私密内心独白
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={ut.hideUserThoughts}
                    onChange={(e) => persistUt({ hideUserThoughts: e.target.checked })}
                    className="ml-3 accent-[#8C5122]"
                  />
                </label>
              </section>

              <section className="rounded-2xl border border-[#E2DFD7] bg-white p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-[#18181B]">我的想法提示词</label>
                  <span className="text-[11px] text-[#71717A]">
                    {'{{user}}'} 会替换为「{settings.userName || '旅人'}」
                  </span>
                </div>
                <textarea
                  rows={4}
                  value={ut.userThoughtPrompt}
                  onChange={(e) => persistUt({ userThoughtPrompt: e.target.value })}
                  className="w-full resize-y rounded-xl border border-[#D5D1C8] bg-[#FAF9F6] px-3 py-2 text-xs leading-relaxed text-[#18181B] focus:border-[#8C5122] focus:outline-none"
                />

                <label className="flex cursor-pointer items-center justify-between border-t border-[#F0EEE8] pt-3 text-xs">
                  <span className="font-medium text-[#18181B]">为不同人设名单独配置提示词</span>
                  <input
                    type="checkbox"
                    checked={ut.userPerPersonaOn}
                    onChange={(e) => persistUt({ userPerPersonaOn: e.target.checked })}
                    className="accent-[#8C5122]"
                  />
                </label>

                {ut.userPerPersonaOn && (
                  <div className="space-y-2 rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] p-3">
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={personaDraftName}
                        onChange={(e) => setPersonaDraftName(e.target.value)}
                        placeholder={`人设名（如：${settings.userName || '旅人'}）`}
                        className="flex-1 rounded-lg border border-[#D5D1C8] bg-white px-2.5 py-1 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const n = personaDraftName.trim() || settings.userName || '旅人';
                          if (!(n in ut.userPersonaPrompts)) {
                            persistUt({
                              userPersonaPrompts: {
                                ...ut.userPersonaPrompts,
                                [n]: ut.userThoughtPrompt,
                              },
                            });
                          }
                          setPersonaDraftName('');
                        }}
                        className="rounded-lg border border-[#D5D1C8] bg-white px-2.5 py-1 text-xs hover:bg-[#EFECE6]"
                      >
                        添加人设
                      </button>
                    </div>
                    {Object.entries(ut.userPersonaPrompts).map(([pName, pPrompt]) => (
                      <div key={pName} className="space-y-1 rounded-lg border border-[#E2DFD7] bg-white p-2.5">
                        <div className="flex items-center justify-between text-xs font-semibold">
                          <span>人设：{pName}</span>
                          <button
                            type="button"
                            onClick={() => {
                              const next = { ...ut.userPersonaPrompts };
                              delete next[pName];
                              persistUt({ userPersonaPrompts: next });
                            }}
                            className="text-[11px] text-rose-600 hover:underline"
                          >
                            移除
                          </button>
                        </div>
                        <textarea
                          rows={2}
                          value={pPrompt}
                          onChange={(e) =>
                            persistUt({
                              userPersonaPrompts: {
                                ...ut.userPersonaPrompts,
                                [pName]: e.target.value,
                              },
                            })
                          }
                          className="w-full resize-none rounded-lg border border-[#E4E2DC] bg-[#FAF9F6] px-2 py-1 text-xs"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ============ 3. 想法日志 ============ */}
          {tab === 'log' && (
            <div className="space-y-3">
              {/* 工具栏 */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[160px] flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#A1A1AA]" />
                  <input
                    type="text"
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                    placeholder="搜索内心想法内容…"
                    className="w-full rounded-xl border border-[#D5D1C8] bg-white py-1.5 pr-3 pl-8 text-xs focus:border-[#8C5122] focus:outline-none"
                  />
                </div>
                <select
                  value={logFilterRole}
                  onChange={(e) => setLogFilterRole(e.target.value as 'all' | 'assistant' | 'user')}
                  className="rounded-xl border border-[#D5D1C8] bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="all">全部角色</option>
                  <option value="assistant">{card?.name || 'AI 角色'}</option>
                  <option value="user">{settings.userName || '我'}</option>
                </select>
                <button
                  type="button"
                  onClick={() => setLogOnlyFav((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs ${
                    logOnlyFav
                      ? 'border-amber-300 bg-amber-50 text-amber-700'
                      : 'border-[#D5D1C8] bg-white text-[#52525B]'
                  }`}
                >
                  <Star className={`h-3.5 w-3.5 ${logOnlyFav ? 'fill-current' : ''}`} />
                  收藏
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#71717A]">
                <span>共 {logEntries.length} 条想法记录</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!logEntries.length}
                    onClick={() =>
                      void handleCopyText(
                        'log-all',
                        logEntries
                          .map((e) => `#${e.floor} [${e.speaker}]\n${e.current}`)
                          .join('\n\n')
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-[#D5D1C8] bg-white px-2.5 py-1 text-[#27272A] hover:bg-[#EFECE6] disabled:opacity-40"
                  >
                    <Copy className="h-3 w-3" />
                    {copiedKey === 'log-all' ? '已全部复制' : '全部复制'}
                  </button>
                  <button
                    type="button"
                    disabled={!chat || !logEntries.length}
                    onClick={handleExportJson}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#D5D1C8] bg-white px-2.5 py-1 text-[#27272A] hover:bg-[#EFECE6] disabled:opacity-40"
                  >
                    <Download className="h-3 w-3" /> 导出 JSON
                  </button>
                  <button
                    type="button"
                    disabled={!chat}
                    onClick={() => setImportOpen((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#D5D1C8] bg-white px-2.5 py-1 text-[#27272A] hover:bg-[#EFECE6] disabled:opacity-40"
                  >
                    <Upload className="h-3 w-3" /> 导入 JSON
                  </button>
                </div>
              </div>

              {importOpen && (
                <div className="space-y-2 rounded-xl border border-[#D5D1C8] bg-white p-3">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span>导入想法日志 JSON</span>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="text-[11px] text-[#8C5122] hover:underline"
                    >
                      选择 .json 文件
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) await handleImportJson(await f.text());
                        e.target.value = '';
                      }}
                    />
                  </div>
                  <textarea
                    rows={3}
                    value={importJsonText}
                    onChange={(e) => setImportJsonText(e.target.value)}
                    placeholder="在这里粘贴导出的 JSON 内容…"
                    className="w-full rounded-lg border border-[#E4E2DC] bg-[#FAF9F6] p-2 text-xs"
                  />
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setImportOpen(false)}
                      className="rounded-lg border border-[#D5D1C8] px-2.5 py-1 text-[11px]"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={!importJsonText.trim()}
                      onClick={() => void handleImportJson(importJsonText)}
                      className="rounded-lg bg-[#18181B] px-3 py-1 text-[11px] text-white disabled:opacity-40"
                    >
                      导入恢复
                    </button>
                  </div>
                </div>
              )}

              {logEntries.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#DFDCD3] bg-[#F3F2EE]/60 p-8 text-center text-xs text-[#71717A]">
                  {chat ? '当前筛选条件下没有想法记录。' : '请先打开一个对话。'}
                </div>
              ) : (
                <div className="space-y-2">
                  {logEntries.map((entry) => {
                    const showVer = Boolean(expandedVersions[entry.message.id]);
                    return (
                      <div
                        key={entry.message.id}
                        className="rounded-xl border border-[#E2DFD7] bg-white p-3 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[#71717A]">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-[#18181B]">{entry.speaker}</span>
                            <span>消息 #{entry.floor}</span>
                            {entry.history.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedVersions((prev) => ({
                                    ...prev,
                                    [entry.message.id]: !showVer,
                                  }))
                                }
                                className="rounded bg-[#F3F2EE] px-1.5 py-0.5 text-[10px] text-[#8C5122] hover:bg-[#EAE6DD]"
                              >
                                {showVer ? '收起版本' : `${entry.history.length} 个版本`}
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                const favs = entry.isFav
                                  ? meta.favourites.filter((id) => id !== entry.message.id)
                                  : [...meta.favourites, entry.message.id];
                                persistMeta({ favourites: favs });
                              }}
                              className={entry.isFav ? 'text-amber-500' : 'text-[#A1A1AA]'}
                            >
                              <Star className={`h-3.5 w-3.5 ${entry.isFav ? 'fill-current' : ''}`} />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopyText(entry.message.id, entry.current)}
                              className="hover:text-[#18181B]"
                            >
                              {copiedKey === entry.message.id ? '已复制' : '复制'}
                            </button>
                          </div>
                        </div>

                        <div className="text-xs leading-relaxed whitespace-pre-wrap text-[#27272A]">
                          {entry.current}
                        </div>

                        {showVer && (
                          <div className="mt-2 space-y-1 border-t border-[#F0EEE8] pt-2">
                            {entry.history.map((v, vi) => (
                              <div
                                key={vi}
                                className={`rounded-lg px-2.5 py-1.5 text-[11px] ${
                                  vi === entry.activeIndex
                                    ? 'bg-[#F3F2EE] font-medium text-[#18181B]'
                                    : 'text-[#71717A]'
                                }`}
                              >
                                <span className="mr-1.5 text-[10px] text-[#8C5122]">v{vi + 1}</span>
                                {v}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ============ 4. 通用设置 ============ */}
          {tab === 'settings' && (
            <div className="space-y-3.5">
              <div className="rounded-2xl border border-[#E2DFD7] bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-[#18181B]">快速动作</h3>
                    <p className="text-[11px] text-[#71717A]">
                      针对最新一条 AI 回复补写或追加一条内心独白
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!chat || !card || revealBusy}
                    onClick={() => void handleRevealLatest()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#18181B] px-3 py-2 text-xs font-medium text-white hover:bg-[#27272A] disabled:opacity-40"
                  >
                    {revealBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    {revealBusy ? '正在揭示…' : '揭示最新回复的想法'}
                  </button>
                </div>
              </div>

              <div className="rounded-2xl border border-[#E2DFD7] bg-white p-4 space-y-2.5">
                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#F0EEE8] bg-[#FAF9F6] px-3 py-2.5 text-xs">
                  <div>
                    <div className="font-medium text-[#18181B]">自动在回复中加入想法指令</div>
                    <div className="text-[11px] text-[#71717A]">
                      无需修改角色卡或预设，自动让 AI 在每条回复末尾生成 &lt;thought&gt;
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={ut.autoInstructions}
                    onChange={(e) => persistUt({ autoInstructions: e.target.checked })}
                    className="ml-3 accent-[#8C5122]"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#F0EEE8] bg-[#FAF9F6] px-3 py-2.5 text-xs">
                  <div>
                    <div className="font-medium text-[#18181B]">在上下文中保留想法</div>
                    <div className="text-[11px] text-[#71717A]">
                      关闭（默认）：想法只展示在气泡，不发给 AI 省 Token；开启：角色会参考自己的历史想法
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={ut.keepThoughtInContext}
                    onChange={(e) => persistUt({ keepThoughtInContext: e.target.checked })}
                    className="ml-3 accent-[#8C5122]"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#F0EEE8] bg-[#FAF9F6] px-3 py-2.5 text-xs">
                  <div>
                    <div className="font-medium text-[#18181B]">隐藏正文中的 &lt;thought&gt; 标签</div>
                    <div className="text-[11px] text-[#71717A]">
                      自动在正文中隐藏裸露的想法标签，只通过下方的专用气泡展示（等价于显示隐藏正则）
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={ut.hideDisplayTags}
                    onChange={(e) => persistUt({ hideDisplayTags: e.target.checked })}
                    className="ml-3 accent-[#8C5122]"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#F0EEE8] bg-[#FAF9F6] px-3 py-2.5 text-xs">
                  <div>
                    <div className="font-medium text-[#18181B]">启用角色想法档案</div>
                    <div className="text-[11px] text-[#71717A]">
                      允许每个角色在「想法档案」页签使用独立定制的提示词与开关
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={ut.profilesOn}
                    onChange={(e) => persistUt({ profilesOn: e.target.checked })}
                    className="ml-3 accent-[#8C5122]"
                  />
                </label>
              </div>

              <div className="rounded-2xl border border-[#E2DFD7] bg-white p-4 space-y-2">
                <label className="block text-xs font-semibold text-[#18181B]">
                  全局默认想法提示词
                </label>
                <p className="text-[11px] text-[#71717A]">
                  当角色没有专属想法档案，且角色卡/预设中未包含 &lt;thought_prompt&gt; 时使用
                </p>
                <textarea
                  rows={4}
                  value={ut.defaultThoughtPrompt}
                  onChange={(e) => persistUt({ defaultThoughtPrompt: e.target.value })}
                  className="w-full resize-y rounded-xl border border-[#D5D1C8] bg-[#FAF9F6] px-3 py-2 text-xs leading-relaxed text-[#18181B] focus:border-[#8C5122] focus:outline-none"
                />
              </div>

              <div className="rounded-2xl border border-[#E2DFD7] bg-white p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setTemplatesExpanded((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#18181B]"
                  >
                    <BookOpen className="h-3.5 w-3.5 text-[#8C5122]" />
                    内置示例提示词模板（单人 / 含旁白群聊）
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyText('tpl', UT_BUILTIN_TEMPLATES)}
                    className="text-[11px] text-[#8C5122] hover:underline"
                  >
                    {copiedKey === 'tpl' ? '已复制模板' : '复制模板'}
                  </button>
                </div>
                {templatesExpanded && (
                  <pre className="max-h-60 overflow-y-auto rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] p-3 whitespace-pre-wrap font-sans text-[11px] leading-relaxed text-[#52525B]">
                    {UT_BUILTIN_TEMPLATES}
                  </pre>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
