import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  Lightbulb,
  Loader2,
  MessageSquareQuote,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Sparkles,
  SquarePen,
  X,
} from 'lucide-react';
import type {
  ApiProfile,
  AppSettings,
  CharacterCard,
  ChatSession,
  PresetProfile,
  Worldbook,
} from '../types/tavern';
import {
  API_PROVIDERS,
  buildIdeaPrompt,
  buildInspirationMaterial,
  buildPlotCarryCommand,
  fetchInspirationModels,
  getRoutes,
  INSPIRATION_CHAT_META_KEY,
  INSPIRATION_EXT_KEY,
  inspirationTaskBudget,
  parseIdeaBundle,
  readChatInspirationStore,
  readInspirationSettings,
  runInspirationCompletion,
  writeInspirationSettingsPatch,
  type ApiProviderId,
  type ChatInspirationStore,
  type InspirationItem,
  type InspirationMode,
  type InspirationSettings,
  type TokenBudgetMode,
} from '../lib/inspirationPlugin';

export type InspirationTab = 'plot' | 'reply' | 'settings';

interface InspirationModalProps {
  initialTab?: InspirationTab;
  card: CharacterCard | null;
  chat: ChatSession | null;
  preset: PresetProfile | null;
  worldbooks: Worldbook[];
  settings: AppSettings;
  activeApi: ApiProfile | null;
  onSaveExtensionSettings: (nextExtSettings: Record<string, unknown>) => Promise<void>;
  onSaveChatMetadata: (chatId: string, nextChatMetadata: Record<string, unknown>) => Promise<void>;
  onFillInput: (text: string) => void;
  onSendToChat: (text: string) => Promise<void>;
  onShowToast: (msg: string) => void;
  onClose: () => void;
}

export function InspirationModal({
  initialTab,
  card,
  chat,
  preset,
  worldbooks,
  settings,
  activeApi,
  onSaveExtensionSettings,
  onSaveChatMetadata,
  onFillInput,
  onSendToChat,
  onShowToast,
  onClose,
}: InspirationModalProps) {
  const [cfg, setCfg] = useState<InspirationSettings>(() => readInspirationSettings(settings));
  const [store, setStore] = useState<ChatInspirationStore>(() => readChatInspirationStore(chat));
  const [tab, setTab] = useState<InspirationTab>(() =>
    initialTab ? initialTab : readChatInspirationStore(chat).lastMode
  );

  const [busy, setBusy] = useState(false);
  const [busyText, setBusyText] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [adjustIndex, setAdjustIndex] = useState<number>(-1);
  const [adjustText, setAdjustText] = useState('');
  const [copiedId, setCopiedId] = useState('');

  // 独立 API 设置状态
  const [showKey, setShowKey] = useState(false);
  const [modelsList, setModelsList] = useState<string[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState('');
  const [testingApi, setTestingApi] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const lastChatIdRef = useRef<string>(chat?.id || '');
  const cfgRef = useRef<InspirationSettings>(cfg);
  cfgRef.current = cfg;
  const storeRef = useRef<ChatInspirationStore>(store);
  storeRef.current = store;

  useEffect(() => {
    if ((chat?.id || '') !== lastChatIdRef.current) {
      lastChatIdRef.current = chat?.id || '';
      const loaded = readChatInspirationStore(chat);
      storeRef.current = loaded;
      setStore(loaded);
      setAdjustIndex(-1);
      setAdjustText('');
      setErrorMsg('');
      setSuccessMsg('');
    }
  }, [chat]);

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  const en = cfg.lang === 'en';
  const L = (zh: string, enStr: string) => (en ? enStr : zh);

  const persistCfg = async (patch: Partial<InspirationSettings>) => {
    const next = writeInspirationSettingsPatch(cfgRef.current, patch);
    cfgRef.current = next;
    setCfg(next);
    await onSaveExtensionSettings({ [INSPIRATION_EXT_KEY]: next });
  };

  const persistStore = async (nextStore: ChatInspirationStore) => {
    storeRef.current = nextStore;
    setStore(nextStore);
    if (!chat) return;
    await onSaveChatMetadata(chat.id, { [INSPIRATION_CHAT_META_KEY]: nextStore });
  };

  const currentMode: InspirationMode = tab === 'reply' ? 'reply' : 'plot';
  const currentIdeas = store[currentMode];
  const currentGuidance = store.guidance[currentMode];

  const handleModeTab = (nextTab: InspirationTab) => {
    setTab(nextTab);
    setAdjustIndex(-1);
    setAdjustText('');
    setErrorMsg('');
    setSuccessMsg('');
    if (nextTab === 'plot' || nextTab === 'reply') {
      if (store.lastMode !== nextTab) {
        void persistStore({ ...store, lastMode: nextTab, updatedAt: Date.now() });
      }
    }
  };

  const handleGuidanceChange = (val: string) => {
    const trimmed = val.slice(0, 2400);
    const nextStore: ChatInspirationStore = {
      ...storeRef.current,
      lastMode: currentMode,
      guidance: {
        ...storeRef.current.guidance,
        [currentMode]: trimmed,
      },
      updatedAt: Date.now(),
    };
    void persistStore(nextStore);
  };

  const handleGenerate = async (singleIndex?: number, feedback?: string) => {
    if (busy) return;
    setErrorMsg('');
    setSuccessMsg('');

    const routes = getRoutes(currentMode, cfg.lang);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);

    try {
      const material = buildInspirationMaterial(
        { card, chat, preset, worldbooks, settings, activeApi },
        cfg.tokenMode,
        cfg.lang
      );

      if (singleIndex === undefined) {
        setAdjustIndex(-1);
        setAdjustText('');
        setBusyText(
          currentMode === 'plot'
            ? L('正在推演三条剧情灵感…', 'Generating 3 story ideas…')
            : L('正在生成三条回应…', 'Generating 3 replies…')
        );
        const placeholders: InspirationItem[] = routes.map((r) => ({
          id: crypto.randomUUID(),
          title: r.name,
          body: '',
          routeKind: r.kind,
          loading: true,
        }));
        setStore((prev) => ({ ...prev, [currentMode]: placeholders }));

        const prompt = buildIdeaPrompt(currentMode, cfg.lang, routes, currentGuidance, material);
        const budget = inspirationTaskBudget(currentMode, cfg.tokenMode, prompt);
        const answer = await runInspirationCompletion(prompt, {
          cfg,
          activeApi,
          proxyAccessPassword: settings.proxyAccessPassword,
          maxTokens: budget,
          temperature: currentMode === 'reply' ? 0.76 : 0.74,
          signal: ctrl.signal,
        });

        const parsed = parseIdeaBundle(answer, routes, currentMode);
        const finalItems: InspirationItem[] = routes.map((r, idx) => {
          const hit = parsed[idx];
          if (hit) return { ...hit, loading: false, error: '' };
          return {
            id: crypto.randomUUID(),
            title: r.name,
            body: '',
            routeKind: r.kind,
            loading: false,
            error: L('模型没有完整返回这一条', 'The model did not return this option completely.'),
          };
        });

        const nextStore: ChatInspirationStore = {
          ...store,
          lastMode: currentMode,
          [currentMode]: finalItems,
          updatedAt: Date.now(),
        };
        await persistStore(nextStore);
        const failedCount = finalItems.filter((x) => x.error).length;
        if (failedCount > 0) {
          setErrorMsg(
            L(
              '部分选项未能完整生成，已保留成功生成的条目，可单独重试失败项。',
              'Some options were incomplete; completed ones were saved.'
            )
          );
        } else {
          setSuccessMsg(
            currentMode === 'plot'
              ? L('三条剧情灵感已就绪。', 'Three story ideas are ready.')
              : L('三条回应已生成。', 'Three replies are ready.')
          );
        }
      } else {
        const targetRoute = routes[singleIndex];
        const previous = currentIdeas[singleIndex];
        const cleanFeedback = String(feedback || '').trim();
        setBusyText(
          cleanFeedback
            ? L('正在按要求调整这一条…', 'Applying your adjustments…')
            : L('正在重试这一条…', 'Retrying this option…')
        );

        const loadingCopy = [...currentIdeas];
        loadingCopy[singleIndex] = {
          id: previous?.id || crypto.randomUUID(),
          title: previous?.title || targetRoute.name,
          body: '',
          routeKind: targetRoute.kind,
          loading: true,
        };
        setStore((prev) => ({ ...prev, [currentMode]: loadingCopy }));

        const prompt = buildIdeaPrompt(
          currentMode,
          cfg.lang,
          [targetRoute],
          currentGuidance,
          material,
          cleanFeedback && previous?.body ? { previous, feedback: cleanFeedback } : undefined
        );
        const budget = inspirationTaskBudget(currentMode, cfg.tokenMode, prompt);
        const answer = await runInspirationCompletion(prompt, {
          cfg,
          activeApi,
          proxyAccessPassword: settings.proxyAccessPassword,
          maxTokens: budget,
          temperature: currentMode === 'reply' ? 0.74 : 0.72,
          signal: ctrl.signal,
        });

        const parsed = parseIdeaBundle(answer, [targetRoute], currentMode);
        const updated = [...currentIdeas];
        if (parsed[0]) {
          updated[singleIndex] = { ...parsed[0], loading: false, error: '' };
          setSuccessMsg(
            cleanFeedback
              ? L('这一条已按你的要求调整完成。', 'This option has been updated.')
              : L('这一条已重新生成。', 'This option has been regenerated.')
          );
        } else {
          updated[singleIndex] = previous?.body
            ? {
                ...previous,
                loading: false,
                error: L('调整失败：模型未返回完整内容', 'Model returned incomplete output.'),
              }
            : {
                id: crypto.randomUUID(),
                title: targetRoute.name,
                body: '',
                routeKind: targetRoute.kind,
                loading: false,
                error: L('模型没有返回完整内容', 'The model did not return a complete option.'),
              };
          setErrorMsg(L('该条未能完整返回。', 'This option was incomplete.'));
        }
        await persistStore({
          ...store,
          lastMode: currentMode,
          [currentMode]: updated,
          updatedAt: Date.now(),
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (singleIndex === undefined) {
        setStore((prev) => ({
          ...prev,
          [currentMode]: routes.map((r) => ({
            id: crypto.randomUUID(),
            title: r.name,
            body: '',
            routeKind: r.kind,
            loading: false,
            error: msg,
          })),
        }));
      }
      setErrorMsg(msg);
    } finally {
      abortRef.current = null;
      setBusy(false);
      setBusyText('');
    }
  };

  const handleCopy = async (item: InspirationItem) => {
    try {
      await navigator.clipboard.writeText(item.body);
      setCopiedId(item.id);
      setTimeout(() => setCopiedId((cur) => (cur === item.id ? '' : cur)), 1500);
    } catch {
      onShowToast(L('复制失败', 'Copy failed'));
    }
  };

  const handleUseDirect = async (item: InspirationItem) => {
    if (!item.body.trim()) return;
    const text =
      currentMode === 'plot'
        ? buildPlotCarryCommand(item, currentGuidance, cfg.lang)
        : item.body.trim();
    onClose();
    await onSendToChat(text);
  };

  const handleFill = (item: InspirationItem) => {
    if (!item.body.trim()) return;
    onFillInput(item.body.trim());
    onShowToast(
      L('已放入输入框，你可以修改后再发送', 'Placed in the input box for editing.')
    );
  };

  const handleFetchModels = async () => {
    if (modelsLoading) return;
    setModelsError('');
    if (!cfg.apiBaseUrl.trim() || !cfg.apiKey.trim()) {
      setModelsError(L('请先填写 Base URL 和 API Key', 'Enter Base URL and API Key first.'));
      return;
    }
    setModelsLoading(true);
    try {
      const list = await fetchInspirationModels(cfg, settings.proxyAccessPassword);
      if (!list.length) {
        throw new Error(L('接口没有返回可用模型', 'No usable models returned.'));
      }
      setModelsList(list);
      setSuccessMsg(L(`已拉取 ${list.length} 个可用模型`, `Loaded ${list.length} models.`));
    } catch (err) {
      setModelsError(err instanceof Error ? err.message : String(err));
    } finally {
      setModelsLoading(false);
    }
  };

  const handleTestConnection = async () => {
    if (testingApi) return;
    setTestingApi(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const probe = en ? 'Connection test. Reply with only OK.' : '连接测试。只回复 OK。';
      const reply = await runInspirationCompletion(probe, {
        cfg,
        activeApi,
        proxyAccessPassword: settings.proxyAccessPassword,
        maxTokens: 64,
        temperature: 0,
      });
      setSuccessMsg(
        cfg.apiMode === 'custom'
          ? L(
              `独立第二 API 可用（返回：${reply.slice(0, 30)}）；主聊天仍使用你的默认接口。`,
              `Independent API works (${reply.slice(0, 30)}).`
            )
          : L(
              `跟随主模型测试通过（返回：${reply.slice(0, 30)}）。`,
              `Main chat API works (${reply.slice(0, 30)}).`
            )
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setTestingApi(false);
    }
  };

  const modeBadgeLabel = useMemo(() => {
    const channelLabel =
      cfg.apiMode === 'custom'
        ? `${API_PROVIDERS[cfg.apiProvider]?.label || cfg.apiProvider}${
            cfg.apiModel ? ` · ${cfg.apiModel}` : ''
          }`
        : activeApi?.model
          ? `${L('跟随主接口', 'Main API')} · ${activeApi.model}`
          : L('跟随主接口（未选）', 'Main API (none)');
    const budgetLabel =
      cfg.tokenMode === 'saver'
        ? L('省量优先', 'Saver')
        : cfg.tokenMode === 'quality'
          ? L('质量优先', 'Quality')
          : L('均衡模式', 'Balanced');
    return `${channelLabel} · ${budgetLabel}`;
  }, [cfg, activeApi, en]);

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
              <Lightbulb className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold tracking-tight text-[#18181B]">
                  {L('灵感推演', 'Story Inspiration')}
                </h2>
                <span className="hidden rounded-full border border-[#E2DFD7] bg-white px-2 py-0.5 text-[10px] text-[#71717A] sm:inline-block">
                  Galaxy Tool 移植
                </span>
              </div>
              <p className="truncate text-[11px] text-[#71717A]">{modeBadgeLabel}</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void persistCfg({ lang: en ? 'zh' : 'en' })}
              className="rounded-lg border border-[#D5D1C8] bg-white px-2 py-1 text-[11px] font-medium text-[#27272A] transition hover:bg-[#EFECE6]"
              title={L('切换界面与生成语言', 'Switch UI & output language')}
            >
              {en ? 'EN / 中' : '中 / EN'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[#71717A] transition hover:bg-[#EAE6DD] hover:text-[#18181B]"
              title={L('关闭', 'Close')}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 三页签导航 */}
        <div className="grid grid-cols-3 gap-1.5 border-b border-[#E6E4DE] bg-[#F3F2EE]/60 px-4 py-2 sm:px-5">
          <button
            type="button"
            onClick={() => handleModeTab('plot')}
            className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
              tab === 'plot'
                ? 'border border-[#D5D1C8] bg-white text-[#18181B] shadow-xs'
                : 'text-[#52525B] hover:bg-[#EAE6DD]/60'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 text-[#8C5122]" />
            {L('剧情灵感', 'Story Ideas')}
          </button>
          <button
            type="button"
            onClick={() => handleModeTab('reply')}
            className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
              tab === 'reply'
                ? 'border border-[#D5D1C8] bg-white text-[#18181B] shadow-xs'
                : 'text-[#52525B] hover:bg-[#EAE6DD]/60'
            }`}
          >
            <MessageSquareQuote className="h-3.5 w-3.5 text-[#8C5122]" />
            {L('我怎么回', 'Reply Ideas')}
          </button>
          <button
            type="button"
            onClick={() => handleModeTab('settings')}
            className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
              tab === 'settings'
                ? 'border border-[#D5D1C8] bg-white text-[#18181B] shadow-xs'
                : 'text-[#52525B] hover:bg-[#EAE6DD]/60'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#52525B]" />
            {L('后台设定', 'API & Budget')}
          </button>
        </div>

        {/* 主体内容区 */}
        <div className="flex-1 space-y-3.5 overflow-y-auto p-4 sm:p-5">
          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
              {errorMsg}
            </div>
          )}
          {successMsg && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700">
              {successMsg}
            </div>
          )}

          {tab === 'settings' ? (
            <div className="space-y-4">
              {/* 独立后台 API 设置 */}
              <section className="rounded-2xl border border-[#E2DFD7] bg-white p-4">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-[#18181B]">
                      {L('后台连接（独立第二 API / 跟随主对话）', 'Background Connection')}
                    </h3>
                    <p className="mt-0.5 text-[11px] text-[#71717A]">
                      {L(
                        '决定「剧情灵感」和「我怎么回」使用哪条 AI 通道；主聊天继续使用你的默认接口。',
                        'Choose which AI connection powers Story Ideas and Reply Ideas.'
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={testingApi}
                    onClick={() => void handleTestConnection()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#D5D1C8] bg-[#FAF9F6] px-3 py-1.5 text-[11px] font-medium text-[#27272A] transition hover:bg-[#EFECE6] disabled:opacity-50"
                  >
                    {testingApi && <Loader2 className="h-3 w-3 animate-spin" />}
                    {testingApi ? L('测试中…', 'Testing…') : L('测试后台连接', 'Test Connection')}
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => void persistCfg({ apiMode: 'follow' })}
                    className={`rounded-xl border p-3 text-left transition ${
                      cfg.apiMode === 'follow'
                        ? 'border-[#18181B] bg-[#FAF9F6] ring-1 ring-[#18181B]/10'
                        : 'border-[#E6E4DE] bg-white hover:border-[#CFCAC0]'
                    }`}
                  >
                    <div className="text-xs font-semibold text-[#18181B]">
                      {L('跟随主对话当前 API', 'Follow Current Chat API')}
                    </div>
                    <div className="mt-1 text-[11px] text-[#71717A]">
                      {L(
                        '零配置，直接使用你当前在顶栏选中的模型。',
                        'Zero setup; uses the model currently selected in the top bar.'
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void persistCfg({ apiMode: 'custom' })}
                    className={`rounded-xl border p-3 text-left transition ${
                      cfg.apiMode === 'custom'
                        ? 'border-[#18181B] bg-[#FAF9F6] ring-1 ring-[#18181B]/10'
                        : 'border-[#E6E4DE] bg-white hover:border-[#CFCAC0]'
                    }`}
                  >
                    <div className="text-xs font-semibold text-[#18181B]">
                      {L('独立第二 API', 'Independent Second API')}
                    </div>
                    <div className="mt-1 text-[11px] text-[#71717A]">
                      {L(
                        '与主聊天彻底分流，可指派更省钱或擅长推演的专用模型。',
                        'Separate channel for inspiration tasks while main chat uses its own model.'
                      )}
                    </div>
                  </button>
                </div>

                {cfg.apiMode === 'custom' && (
                  <div className="mt-3.5 space-y-3 border-t border-[#F0EEE8] pt-3.5">
                    <div>
                      <div className="mb-1.5 text-[11px] font-medium text-[#52525B]">
                        {L('API 厂商预设（各厂商配置分别保存）', 'API Provider Preset')}
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(Object.keys(API_PROVIDERS) as ApiProviderId[]).map((pid) => (
                          <button
                            key={pid}
                            type="button"
                            onClick={() => {
                              setModelsList([]);
                              setModelsError('');
                              void persistCfg({ apiProvider: pid });
                            }}
                            className={`rounded-xl border px-2.5 py-2 text-[11px] font-medium transition ${
                              cfg.apiProvider === pid
                                ? 'border-[#18181B] bg-[#18181B] text-white'
                                : 'border-[#E4E2DC] bg-[#FAF9F6] text-[#27272A] hover:bg-[#EFECE6]'
                            }`}
                          >
                            {pid === 'custom' ? L('自定义', 'Custom') : API_PROVIDERS[pid].label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[11px] font-medium text-[#52525B]">
                          Base URL
                        </label>
                        <input
                          type="text"
                          value={cfg.apiBaseUrl}
                          onChange={(e) => void persistCfg({ apiBaseUrl: e.target.value })}
                          placeholder="https://api.openai.com/v1"
                          className="w-full rounded-xl border border-[#D5D1C8] bg-[#FAF9F6] px-3 py-2 text-xs text-[#18181B] focus:border-[#8C5122] focus:outline-none"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[11px] font-medium text-[#52525B]">
                          API Key
                        </label>
                        <div className="relative">
                          <input
                            type={showKey ? 'text' : 'password'}
                            value={cfg.apiKey}
                            onChange={(e) => void persistCfg({ apiKey: e.target.value })}
                            placeholder="sk-..."
                            className="w-full rounded-xl border border-[#D5D1C8] bg-[#FAF9F6] py-2 pr-9 pl-3 text-xs text-[#18181B] focus:border-[#8C5122] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowKey((v) => !v)}
                            className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[#71717A] hover:text-[#18181B]"
                          >
                            {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                      </div>

                      <div className="sm:col-span-2">
                        <div className="mb-1 flex items-center justify-between">
                          <label className="text-[11px] font-medium text-[#52525B]">
                            {L('模型名称', 'Model')}
                          </label>
                          <button
                            type="button"
                            disabled={modelsLoading}
                            onClick={() => void handleFetchModels()}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#8C5122] hover:underline disabled:opacity-50"
                          >
                            {modelsLoading && <Loader2 className="h-3 w-3 animate-spin" />}
                            {modelsLoading ? L('拉取中…', 'Fetching…') : L('拉取模型列表', 'Fetch Models')}
                          </button>
                        </div>
                        {modelsList.length > 0 && (
                          <select
                            value={cfg.apiModel}
                            onChange={(e) => void persistCfg({ apiModel: e.target.value })}
                            className="mb-2 w-full rounded-xl border border-[#D5D1C8] bg-[#FAF9F6] px-3 py-2 text-xs text-[#18181B] focus:border-[#8C5122] focus:outline-none"
                          >
                            <option value="">{L('— 选择拉取到的模型 —', '— Choose model —')}</option>
                            {modelsList.map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                          </select>
                        )}
                        <input
                          type="text"
                          value={cfg.apiModel}
                          onChange={(e) => void persistCfg({ apiModel: e.target.value })}
                          placeholder="gpt-4o-mini / deepseek-chat / gemini-2.5-flash"
                          className="w-full rounded-xl border border-[#D5D1C8] bg-[#FAF9F6] px-3 py-2 text-xs text-[#18181B] focus:border-[#8C5122] focus:outline-none"
                        />
                        {modelsError && (
                          <p className="mt-1 text-[11px] text-rose-600">{modelsError}</p>
                        )}
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-[#52525B]">
                          {L('请求超时（秒，0=默认180s）', 'Timeout (sec)')}
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={1200}
                          value={cfg.apiTimeoutSeconds}
                          onChange={(e) =>
                            void persistCfg({ apiTimeoutSeconds: Number(e.target.value) || 180 })
                          }
                          className="w-full rounded-xl border border-[#D5D1C8] bg-[#FAF9F6] px-3 py-2 text-xs text-[#18181B] focus:border-[#8C5122] focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* 三档预算设置 */}
              <section className="rounded-2xl border border-[#E2DFD7] bg-white p-4">
                <h3 className="text-xs font-semibold text-[#18181B]">
                  {L('生成模式（三档 Token 预算）', 'Generation Mode (3-Tier Token Budget)')}
                </h3>
                <p className="mt-0.5 text-[11px] text-[#71717A]">
                  {L(
                    '按档位自动调节读取的最近剧情量、相关世界书与预设条数，以及推演输出的 token 空间。',
                    'Automatically scales recent scene context, matched lorebooks/preset rules, and output token budget.'
                  )}
                </p>

                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {(
                    [
                      {
                        id: 'saver',
                        title: L('省量优先', 'Saver'),
                        badge: L('更省 Token', 'Lower usage'),
                        desc: L(
                          '读取近期约 2,200 tokens 剧情 + 1 本最相关世界书 + 2 条预设规则；剧情输出上限 2,200 tokens。',
                          'Compact recent scene (~2.2k tokens), top 1 lorebook & 2 preset rules; 2.2k output cap.'
                        ),
                      },
                      {
                        id: 'balanced',
                        title: L('均衡', 'Balanced'),
                        badge: L('日常推荐', 'Recommended'),
                        desc: L(
                          '读取近期约 3,200 tokens 剧情 + 3 本相关世界书 + 4 条预设规则；剧情输出上限 3,200 tokens，回应按输入动态扩容。',
                          'Balanced scene (~3.2k tokens), up to 3 lorebooks & 4 preset rules; dynamic reply budget.'
                        ),
                      },
                      {
                        id: 'quality',
                        title: L('质量优先', 'Quality'),
                        badge: L('更多细节', 'More detail'),
                        desc: L(
                          '读取近期约 4,200 tokens 剧情 + 完整人设/设定（最高 3,800 tokens）；剧情输出上限 4,800 tokens，回应最高 14,000 tokens。',
                          'Rich scene (~4.2k tokens) + expanded character/lore context; up to 4.8k–14k output.'
                        ),
                      },
                    ] as Array<{ id: TokenBudgetMode; title: string; badge: string; desc: string }>
                  ).map((tier) => (
                    <button
                      key={tier.id}
                      type="button"
                      onClick={() => void persistCfg({ tokenMode: tier.id })}
                      className={`flex flex-col rounded-xl border p-3 text-left transition ${
                        cfg.tokenMode === tier.id
                          ? 'border-[#8C5122] bg-[#FAF9F6] ring-1 ring-[#8C5122]/25'
                          : 'border-[#E6E4DE] bg-white hover:border-[#CFCAC0]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-[#18181B]">{tier.title}</span>
                        <span className="rounded-full bg-[#F3F2EE] px-2 py-0.5 text-[10px] text-[#8C5122]">
                          {tier.badge}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-[#52525B]">{tier.desc}</p>
                    </button>
                  ))}
                </div>
              </section>
            </div>
          ) : (
            <>
              {/* 引导要求区 */}
              <div className="rounded-2xl border border-[#E2DFD7] bg-white p-3.5">
                <label className="mb-1.5 block text-xs font-medium text-[#18181B]">
                  {currentMode === 'plot'
                    ? L('本次剧情要求（选填）', 'Story direction request (optional)')
                    : L('本次回应要求（选填）', 'Reply style & stance request (optional)')}
                </label>
                <textarea
                  rows={2}
                  value={currentGuidance}
                  onChange={(e) => handleGuidanceChange(e.target.value)}
                  placeholder={
                    currentMode === 'plot'
                      ? L(
                          '可写这次想发生的事件、关系走向、氛围、节奏或禁区；留空则由 AI 顺着当前剧情推演三条不同方向。',
                          'Optional: desired event, relationship shift, pacing, or restrictions…'
                        )
                      : L(
                          '可写想要的回复风格、态度、分寸、主动程度、是否说透或想避开的措辞；三条都会优先遵守。',
                          'Optional: desired tone, attitude, restraint, initiative, or phrasing to avoid…'
                        )
                  }
                  className="w-full resize-y rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] px-3 py-2 text-xs leading-relaxed text-[#18181B] placeholder:text-[#A1A1AA] focus:border-[#8C5122] focus:outline-none"
                />

                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-[#71717A]">
                    {currentMode === 'plot'
                      ? L(
                          '固定三条路线：剧情推进 · 关系变化 · 转折/伏笔',
                          '3 routes: Progression · Relationship · Turn/Foreshadowing'
                        )
                      : L(
                          '固定三条路线：自然直觉 · 不同态度 · 含蓄潜台词',
                          '3 routes: Natural · Alt Stance · Subtext'
                        )}
                  </span>
                  <div className="flex items-center gap-2">
                    {busy && (
                      <button
                        type="button"
                        onClick={() => abortRef.current?.abort()}
                        className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
                      >
                        {L('停止', 'Stop')}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy || !card || !chat}
                      onClick={() => void handleGenerate()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#18181B] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-[#27272A] disabled:opacity-50"
                    >
                      {busy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      {busy
                        ? busyText || L('正在生成…', 'Generating…')
                        : currentIdeas.length > 0
                          ? L('重新生成三条', 'Regenerate 3')
                          : L('生成三条', 'Generate 3')}
                    </button>
                  </div>
                </div>
              </div>

              {/* 结果卡片列表 */}
              {currentIdeas.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#DFDCD3] bg-[#F3F2EE]/50 px-5 py-10 text-center">
                  <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-[#E4E2DC] bg-white text-[#8C5122]">
                    {currentMode === 'plot' ? (
                      <Sparkles className="h-5 w-5" />
                    ) : (
                      <MessageSquareQuote className="h-5 w-5" />
                    )}
                  </div>
                  <p className="text-xs font-medium text-[#18181B]">
                    {L('还没有生成内容', 'Nothing generated yet')}
                  </p>
                  <p className="mx-auto mt-1 max-w-sm text-[11px] leading-relaxed text-[#71717A]">
                    {currentMode === 'plot'
                      ? L(
                          '点击上方「生成三条」，将自动读取当前角色设定、相关性世界书/预设和最近剧情，为你推演三个不同走向。',
                          'Click Generate 3 to infer three distinct plot directions from the current scene.'
                        )
                      : L(
                          '点击上方「生成三条」，以你的角色身份生成三条可直接发送的不同回应。',
                          'Click Generate 3 to craft three sendable replies in your persona.'
                        )}
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {currentIdeas.map((item, idx) => {
                    const isAdjusting = adjustIndex === idx && !item.loading;
                    return (
                      <div
                        key={item.id}
                        className="rounded-2xl border border-[#E2DFD7] bg-white p-4 shadow-xs"
                      >
                        <div className="flex items-start gap-3">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#F3F2EE] text-[11px] font-bold text-[#8C5122]">
                            0{idx + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <h4 className="text-xs font-semibold text-[#18181B]">
                                {item.title ||
                                  (currentMode === 'reply'
                                    ? L(`回应 ${idx + 1}`, `Reply ${idx + 1}`)
                                    : L(`走向 ${idx + 1}`, `Direction ${idx + 1}`))}
                              </h4>
                            </div>

                            {item.loading ? (
                              <div className="mt-2 flex items-center gap-2 text-xs text-[#71717A]">
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                {L('正在推演这一条…', 'Generating this option…')}
                              </div>
                            ) : item.error ? (
                              <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                                {item.error}
                              </div>
                            ) : (
                              <div className="mt-1.5 text-xs leading-relaxed whitespace-pre-wrap text-[#27272A]">
                                {item.body}
                              </div>
                            )}

                            {/* 单条微调输入框 */}
                            {isAdjusting && (
                              <div className="mt-3 space-y-2 rounded-xl border border-[#E4E2DC] bg-[#FAF9F6] p-3">
                                <label className="block text-[11px] font-medium text-[#52525B]">
                                  {currentMode === 'reply'
                                    ? L('想怎么调整这条回应？', 'How should this reply be adjusted?')
                                    : L('想怎么调整这条灵感？', 'How should this idea be adjusted?')}
                                </label>
                                <textarea
                                  rows={2}
                                  value={adjustText}
                                  onChange={(e) => setAdjustText(e.target.value)}
                                  placeholder={L(
                                    '例如：语气再克制一点 / 把地点改成雨夜书房 / 加入旧约定的线索',
                                    'Example: make the tone softer / shift to the study / add a clue…'
                                  )}
                                  className="w-full resize-none rounded-lg border border-[#D5D1C8] bg-white px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#8C5122] focus:outline-none"
                                />
                                <div className="flex justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAdjustIndex(-1);
                                      setAdjustText('');
                                    }}
                                    className="rounded-lg border border-[#D5D1C8] px-2.5 py-1 text-[11px] text-[#52525B] hover:bg-[#EFECE6]"
                                  >
                                    {L('取消', 'Cancel')}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!adjustText.trim() || busy}
                                    onClick={() => {
                                      const fb = adjustText.trim();
                                      setAdjustIndex(-1);
                                      setAdjustText('');
                                      void handleGenerate(idx, fb);
                                    }}
                                    className="rounded-lg bg-[#18181B] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#27272A] disabled:opacity-40"
                                  >
                                    {L('按要求调整', 'Apply')}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* 操作栏 */}
                        {!item.loading && (
                          <div className="mt-3 flex flex-wrap items-center justify-end gap-1.5 border-t border-[#F0EEE8] pt-2.5">
                            {item.error ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleGenerate(idx)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#D5D1C8] px-2.5 py-1 text-[11px] text-[#27272A] hover:bg-[#EFECE6] disabled:opacity-50"
                              >
                                <RefreshCw className="h-3 w-3" />
                                {L('重试这条', 'Retry')}
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setAdjustIndex(isAdjusting ? -1 : idx);
                                    setAdjustText('');
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] text-[#52525B] hover:bg-[#EFECE6] disabled:opacity-50"
                                >
                                  <RefreshCw className="h-3 w-3" />
                                  {L('调整这条', 'Adjust')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleCopy(item)}
                                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] text-[#52525B] hover:bg-[#EFECE6]"
                                >
                                  {copiedId === item.id ? (
                                    <Check className="h-3 w-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                  {copiedId === item.id ? L('已复制', 'Copied') : L('复制', 'Copy')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleFill(item)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#D5D1C8] bg-[#FAF9F6] px-2.5 py-1 text-[11px] font-medium text-[#27272A] hover:bg-[#EFECE6]"
                                >
                                  <SquarePen className="h-3 w-3" />
                                  {L('放进输入框', 'Put in input')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleUseDirect(item)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#18181B] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#27272A]"
                                >
                                  <Send className="h-3 w-3" />
                                  {currentMode === 'plot'
                                    ? L('直接推进', 'Start Event')
                                    : L('直接发送', 'Send Reply')}
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
