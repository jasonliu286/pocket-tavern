import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  Download,
  Eye,
  EyeOff,
  Link2,
  Loader2,
  MoreVertical,
  Plus,
  RefreshCw,
  Search,
  Server,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ApiProfile, AppSettings, BackupBundle } from '../types/tavern';
import {
  fetchAvailableModels,
  normalizeProtocolKind,
  testApiConnection,
} from '../lib/llmClient';
import { exportFullBackup, importFullBackup } from '../lib/db';

interface SettingsModalProps {
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
  onDataRestored: () => Promise<void>;
  onClose: () => void;
}

type ProviderChoice = 'custom' | 'deepseek';
type ProtocolChoice =
  | 'openai-chat'
  | 'openai-responses'
  | 'anthropic-messages'
  | 'google-gemini'
  | 'auto';

function inferProviderChoice(api: ApiProfile): ProviderChoice {
  if (api.providerPreset === 'deepseek') return 'deepseek';
  if (api.providerPreset === 'custom') return 'custom';
  if (api.baseUrl.includes('api.deepseek.com')) return 'deepseek';
  return 'custom';
}

function getProtocolTag(api: ApiProfile): string {
  if (inferProviderChoice(api) === 'deepseek') return 'deepseek';
  const norm = normalizeProtocolKind(api.kind);
  switch (norm) {
    case 'google-gemini':
      return 'gemini_protocol';
    case 'anthropic-messages':
      return 'anthropic_messages';
    case 'openai-responses':
      return 'openai_responses';
    case 'auto':
      return 'auto_detect';
    case 'openai-chat':
    default:
      return 'openai_protocol';
  }
}

export function SettingsModal({ settings, onSave, onDataRestored, onClose }: SettingsModalProps) {
  const [tab, setTab] = useState<'api' | 'preset' | 'backup'>('api');
  const [draft, setDraft] = useState<AppSettings>(() => JSON.parse(JSON.stringify(settings)));

  const [apiView, setApiView] = useState<'list' | 'edit'>('list');
  const [editingApiId, setEditingApiId] = useState<string>(settings.activeApiId);
  const [apiSearch, setApiSearch] = useState('');
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [backupMsg, setBackupMsg] = useState<string>('');

  const [modelsList, setModelsList] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsError, setModelsError] = useState('');
  const [manualModelMode, setManualModelMode] = useState(false);

  const importInputRef = useRef<HTMLInputElement>(null);

  const editingApi = draft.apiProfiles.find((p) => p.id === editingApiId);
  const activePreset =
    draft.presets.find((p) => p.id === draft.activePresetId) || draft.presets[0];

  const updateEditingApi = useCallback(
    (patch: Partial<ApiProfile>) => {
      setDraft((prev) => ({
        ...prev,
        apiProfiles: prev.apiProfiles.map((p) =>
          p.id === editingApiId ? { ...p, ...patch } : p
        ),
      }));
    },
    [editingApiId]
  );

  const handleCreateNewApi = () => {
    const id = `api-${Date.now()}`;
    const newProfile: ApiProfile = {
      id,
      name: `API ${draft.apiProfiles.length + 1}`,
      providerPreset: 'custom',
      kind: 'auto',
      baseUrl: '',
      apiKey: '',
      model: '',
      useProxy: true,
      stream: true,
      temperature: 0.85,
      topP: 0.95,
      maxTokens: 8192,
      contextLimit: 60000,
      geminiDisableSafety: true,
    };
    setDraft((prev) => ({
      ...prev,
      activeApiId: prev.activeApiId || id,
      apiProfiles: [...prev.apiProfiles, newProfile],
    }));
    setEditingApiId(id);
    setApiView('edit');
    setModelsList([]);
    setModelsError('');
    setTestResult(null);
    setManualModelMode(false);
  };

  const handleOpenEditApi = (id: string) => {
    setEditingApiId(id);
    setApiView('edit');
    setOpenMenuId(null);
    setModelsList([]);
    setModelsError('');
    setTestResult(null);
    setManualModelMode(false);
  };

  const handleSetDefaultApi = (id: string) => {
    const next = { ...draft, activeApiId: id };
    setDraft(next);
    onSave(next);
    setOpenMenuId(null);
  };

  const handleDeleteApi = (id: string) => {
    const remaining = draft.apiProfiles.filter((p) => p.id !== id);
    const nextActiveId =
      draft.activeApiId === id ? remaining[0]?.id || '' : draft.activeApiId;
    const next = {
      ...draft,
      apiProfiles: remaining,
      activeApiId: nextActiveId,
    };
    setDraft(next);
    onSave(next);
    setOpenMenuId(null);
    if (apiView === 'edit' && editingApiId === id) {
      setApiView('list');
    }
  };

  const handleProviderChange = (provider: ProviderChoice) => {
    if (provider === 'deepseek') {
      updateEditingApi({
        providerPreset: 'deepseek',
        kind: 'openai-chat',
        baseUrl: 'https://api.deepseek.com/v1',
      });
    } else {
      updateEditingApi({ providerPreset: 'custom' });
    }
  };

  const handleProtocolChange = (protocol: ProtocolChoice) => {
    updateEditingApi({ kind: protocol });
  };

  const loadModels = useCallback(
    async (profile: ApiProfile, proxyPwd: string) => {
      if (!profile.baseUrl.trim() || !profile.apiKey.trim()) {
        setModelsList([]);
        setModelsError('');
        return;
      }
      setLoadingModels(true);
      setModelsError('');
      try {
        const list = await fetchAvailableModels(profile, proxyPwd);
        setModelsList(list);
        if (list.length > 0 && !profile.model.trim()) {
          updateEditingApi({ model: list[0] });
        }
      } catch (err) {
        setModelsList([]);
        setModelsError(err instanceof Error ? err.message : '无法拉取模型列表');
      } finally {
        setLoadingModels(false);
      }
    },
    [updateEditingApi]
  );

  useEffect(() => {
    if (tab !== 'api' || apiView !== 'edit' || !editingApi) return;
    if (!editingApi.baseUrl.trim() || !editingApi.apiKey.trim()) {
      setModelsList([]);
      setModelsError('');
      return;
    }
    if (editingApi.baseUrl.includes('your-relay.example.com')) {
      return;
    }
    const timer = setTimeout(() => {
      loadModels(editingApi, draft.proxyAccessPassword);
    }, 600);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    tab,
    apiView,
    editingApi?.id,
    editingApi?.baseUrl,
    editingApi?.apiKey,
    editingApi?.kind,
    editingApi?.useProxy,
    draft.proxyAccessPassword,
  ]);

  const handleTest = async () => {
    if (!editingApi) return;
    setTesting(true);
    setTestResult(null);
    const start = Date.now();
    try {
      const reply = await testApiConnection(editingApi, draft.proxyAccessPassword);
      const ms = Date.now() - start;
      setTestResult({ ok: true, msg: `连接成功 (${ms}ms): ${reply.slice(0, 60)}` });
    } catch (err) {
      setTestResult({
        ok: false,
        msg: err instanceof Error ? err.message : '连接失败',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveEditedApi = () => {
    const next = {
      ...draft,
      activeApiId: draft.activeApiId || editingApi?.id || '',
    };
    setDraft(next);
    onSave(next);
    setApiView('list');
  };

  const handleExportBackup = async () => {
    onSave(draft);
    const bundle = await exportFullBackup();
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pocket-tavern-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupMsg(
      `已导出 ${bundle.cards.length} 张角色卡、${bundle.chats.length} 段对话、${bundle.worldbooks?.length || 0} 本世界书与 ${bundle.regexScripts?.length || 0} 条全局正则`
    );
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as BackupBundle;
      const res = await importFullBackup(parsed, 'merge');
      await onDataRestored();
      setBackupMsg(
        `已合并恢复 ${res.cardsCount} 张角色卡、${res.chatsCount} 段对话、${res.worldbooksCount} 本世界书、${res.regexCount} 条正则`
      );
    } catch (err) {
      setBackupMsg(err instanceof Error ? err.message : '导入失败');
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveAndClose = () => {
    onSave(draft);
    onClose();
  };

  const filteredApis = draft.apiProfiles.filter((p) => {
    if (!apiSearch.trim()) return true;
    const q = apiSearch.trim().toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      p.model.toLowerCase().includes(q) ||
      getProtocolTag(p).toLowerCase().includes(q)
    );
  });

  const currentProvider: ProviderChoice = editingApi ? inferProviderChoice(editingApi) : 'custom';
  const currentProtocol: ProtocolChoice = editingApi
    ? normalizeProtocolKind(editingApi.kind)
    : 'auto';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-3 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-[82vh] max-h-[720px] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E4E2DC] bg-white text-[#18181B] shadow-xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#ECEAE4] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-[#52525B]" />
            <h2 className="text-[15px] font-semibold text-[#18181B]">接口与备份设置</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#71717A] hover:bg-[#F4F3EF] hover:text-[#18181B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex shrink-0 border-b border-[#ECEAE4] bg-[#FAF9F6] px-4">
          {[
            { id: 'api' as const, label: '大模型接口', icon: Server },
            { id: 'preset' as const, label: '人设与预设', icon: Shield },
            { id: 'backup' as const, label: '备份与部署', icon: Download },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setOpenMenuId(null);
                }}
                className={`flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-sm font-medium transition ${
                  active
                    ? 'border-[#78716C] text-[#18181B]'
                    : 'border-transparent text-[#71717A] hover:text-[#18181B]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          {/* ===== 聊天 API 列表页 ===== */}
          {tab === 'api' && apiView === 'list' && (
            <div className="space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[#18181B]">聊天 API</span>
                <button
                  type="button"
                  onClick={handleCreateNewApi}
                  className="flex items-center gap-1 rounded-full border border-[#D5D1C8] bg-transparent px-3.5 py-1.5 text-xs font-medium text-[#27272A] transition hover:bg-[#EFECE6]"
                >
                  <Plus className="h-3.5 w-3.5" /> 新建
                </button>
              </div>

              <div className="relative">
                <Search className="absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#A1A1AA]" />
                <input
                  type="text"
                  value={apiSearch}
                  onChange={(e) => setApiSearch(e.target.value)}
                  placeholder="搜索聊天 API"
                  className="w-full rounded-xl border border-[#E2DFD7] bg-[#F5F4F0] py-2 pr-3 pl-10 text-xs text-[#18181B] placeholder:text-[#A1A1AA] focus:border-[#78716C] focus:bg-white focus:outline-none"
                />
              </div>

              {filteredApis.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#E2DFD7] py-12 text-center text-xs text-[#71717A]">
                  {draft.apiProfiles.length === 0
                    ? '暂无已配置的大模型接口，点击右上角「+ 新建」添加'
                    : '没有匹配的接口'}
                </div>
              ) : (
                <div className="divide-y divide-[#F0EEE8]">
                  {filteredApis.map((p) => {
                    const isDefault = p.id === draft.activeApiId;
                    const isDeepSeek = inferProviderChoice(p) === 'deepseek';
                    const tag = getProtocolTag(p);
                    return (
                      <div
                        key={p.id}
                        onClick={() => handleOpenEditApi(p.id)}
                        className="relative flex cursor-pointer items-center gap-3 rounded-xl px-2 py-3 transition hover:bg-[#FAF9F6]"
                      >
                        <div
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                            isDeepSeek
                              ? 'bg-sky-50 text-sky-600'
                              : 'bg-[#F3F2EE] text-[#52525B]'
                          }`}
                        >
                          {isDeepSeek ? (
                            <Sparkles className="h-4 w-4" />
                          ) : (
                            <Link2 className="h-4 w-4" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span
                              className={`truncate text-sm font-medium ${
                                isDefault ? 'text-amber-700' : 'text-[#18181B]'
                              }`}
                            >
                              {p.name || '未命名接口'}
                            </span>
                            {isDefault && (
                              <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                                默认
                              </span>
                            )}
                          </div>
                          <div className="truncate text-xs text-[#71717A]">
                            {tag}: {p.model || '未选择模型'}
                          </div>
                        </div>

                        <div
                          className="relative shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setOpenMenuId((cur) => (cur === p.id ? null : p.id))
                            }
                            className="rounded-lg p-1.5 text-[#71717A] hover:bg-[#EFECE6] hover:text-[#18181B]"
                          >
                            <MoreVertical className="h-4 w-4" />
                          </button>

                          {openMenuId === p.id && (
                            <div className="absolute top-9 right-0 z-20 w-32 overflow-hidden rounded-xl border border-[#E4E2DC] bg-white py-1 text-xs shadow-lg">
                              {!isDefault && (
                                <button
                                  type="button"
                                  onClick={() => handleSetDefaultApi(p.id)}
                                  className="block w-full px-3 py-2 text-left text-[#18181B] hover:bg-[#FAF9F6]"
                                >
                                  设为默认
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenEditApi(p.id)}
                                className="block w-full px-3 py-2 text-left text-[#18181B] hover:bg-[#FAF9F6]"
                              >
                                编辑接口
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteApi(p.id)}
                                className="block w-full px-3 py-2 text-left text-rose-600 hover:bg-rose-50"
                              >
                                删除
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ===== 编辑聊天 API 子视图 ===== */}
          {tab === 'api' && apiView === 'edit' && editingApi && (
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-[#EFECE6] pb-3">
                <button
                  type="button"
                  onClick={() => setApiView('list')}
                  className="flex items-center gap-0.5 rounded-lg px-2 py-1 text-xs font-medium text-[#52525B] hover:bg-[#F3F2EE] hover:text-[#18181B]"
                >
                  <ChevronLeft className="h-4 w-4" /> 返回列表
                </button>
                <span className="text-sm font-semibold text-[#18181B]">编辑聊天 API</span>
                <div className="flex items-center gap-1.5">
                  {editingApi.id !== draft.activeApiId && (
                    <button
                      type="button"
                      onClick={() => handleSetDefaultApi(editingApi.id)}
                      className="rounded-lg border border-[#E2DFD7] bg-transparent px-2.5 py-1 text-[11px] font-medium text-[#18181B] hover:bg-[#FAF9F6]"
                    >
                      设为默认
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDeleteApi(editingApi.id)}
                    className="rounded-lg p-1.5 text-[#71717A] hover:bg-rose-50 hover:text-rose-600"
                    title="删除此接口"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="space-y-3.5">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#71717A]">名称</label>
                  <input
                    type="text"
                    value={editingApi.name}
                    onChange={(e) => updateEditingApi({ name: e.target.value })}
                    placeholder="例如：Gemini3.8"
                    className="w-full rounded-xl border border-[#E2DFD7] bg-[#F5F4F0] px-3.5 py-2.5 text-sm text-[#18181B] focus:border-[#78716C] focus:bg-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#71717A]">服务提供方</label>
                  <select
                    value={currentProvider}
                    onChange={(e) => handleProviderChange(e.target.value as ProviderChoice)}
                    className="w-full rounded-xl border border-[#E2DFD7] bg-[#F5F4F0] px-3.5 py-2.5 text-sm text-[#18181B] focus:border-[#78716C] focus:bg-white focus:outline-none"
                  >
                    <option value="custom">自定义</option>
                    <option value="deepseek">DeepSeek 官方</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#71717A]">协议</label>
                  <select
                    value={currentProtocol}
                    onChange={(e) => handleProtocolChange(e.target.value as ProtocolChoice)}
                    className="w-full rounded-xl border border-[#E2DFD7] bg-[#F5F4F0] px-3.5 py-2.5 text-sm text-[#18181B] focus:border-[#78716C] focus:bg-white focus:outline-none"
                  >
                    <option value="openai-chat">OpenAI Chat Completions</option>
                    <option value="openai-responses">OpenAI Responses</option>
                    <option value="anthropic-messages">Anthropic Messages</option>
                    <option value="google-gemini">Google Gemini</option>
                    <option value="auto">自动检测</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#71717A]">接口地址</label>
                  <input
                    type="text"
                    value={editingApi.baseUrl}
                    onChange={(e) => updateEditingApi({ baseUrl: e.target.value })}
                    placeholder={
                      currentProtocol === 'google-gemini'
                        ? 'https://api3.gemai.cc/v1beta'
                        : 'https://api.deepseek.com/v1'
                    }
                    className="w-full rounded-xl border border-[#E2DFD7] bg-[#F5F4F0] px-3.5 py-2.5 font-mono text-xs text-[#18181B] focus:border-[#78716C] focus:bg-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#71717A]">API 密钥</label>
                  <div className="relative">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={editingApi.apiKey}
                      onChange={(e) => updateEditingApi({ apiKey: e.target.value })}
                      placeholder="sk-..."
                      className="w-full rounded-xl border border-[#E2DFD7] bg-[#F5F4F0] py-2.5 pr-10 pl-3.5 font-mono text-xs text-[#18181B] focus:border-[#78716C] focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((v) => !v)}
                      className="absolute top-1/2 right-3 -translate-y-1/2 text-[#71717A] hover:text-[#18181B]"
                    >
                      {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="text-xs font-medium text-[#71717A]">模型</label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => loadModels(editingApi, draft.proxyAccessPassword)}
                        disabled={
                          loadingModels || !editingApi.baseUrl.trim() || !editingApi.apiKey.trim()
                        }
                        className="flex items-center gap-1 text-[11px] text-[#52525B] hover:text-[#18181B] disabled:opacity-40"
                      >
                        <RefreshCw className={`h-3 w-3 ${loadingModels ? 'animate-spin' : ''}`} />
                        {loadingModels ? '拉取中...' : '刷新模型列表'}
                      </button>
                      {modelsList.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setManualModelMode((v) => !v)}
                          className="text-[11px] text-[#71717A] underline hover:text-[#18181B]"
                        >
                          {manualModelMode ? '切回下拉选择' : '手动填写'}
                        </button>
                      )}
                    </div>
                  </div>

                  {modelsList.length > 0 && !manualModelMode ? (
                    <select
                      value={editingApi.model}
                      onChange={(e) => updateEditingApi({ model: e.target.value })}
                      className="w-full rounded-xl border border-[#E2DFD7] bg-[#F5F4F0] px-3.5 py-2.5 font-mono text-xs text-[#18181B] focus:border-[#78716C] focus:bg-white focus:outline-none"
                    >
                      {editingApi.model && !modelsList.includes(editingApi.model) && (
                        <option value={editingApi.model}>{editingApi.model}</option>
                      )}
                      {modelsList.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={editingApi.model}
                      onChange={(e) => updateEditingApi({ model: e.target.value })}
                      placeholder={
                        loadingModels
                          ? '正在从接口拉取可用模型...'
                          : '填好接口地址和密钥后自动拉取可选模型，也可直接输入'
                      }
                      className="w-full rounded-xl border border-[#E2DFD7] bg-[#F5F4F0] px-3.5 py-2.5 font-mono text-xs text-[#18181B] focus:border-[#78716C] focus:bg-white focus:outline-none"
                    />
                  )}
                  {modelsError && (
                    <p className="mt-1 text-[11px] text-amber-700">
                      {modelsError}（你仍可在上方输入框手动填写模型名）
                    </p>
                  )}
                </div>
              </div>

              {/* 代理与流式开关卡片 */}
              <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] p-3 sm:grid-cols-2">
                <label className="flex cursor-pointer items-center justify-between gap-2 text-xs text-[#3F3F46]">
                  <span>走本站代理转发（防跨域）</span>
                  <input
                    type="checkbox"
                    checked={editingApi.useProxy}
                    onChange={(e) => updateEditingApi({ useProxy: e.target.checked })}
                    className="h-4 w-4 accent-[#78716C]"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-2 text-xs text-[#3F3F46]">
                  <span>流式输出 (Stream)</span>
                  <input
                    type="checkbox"
                    checked={editingApi.stream}
                    onChange={(e) => updateEditingApi({ stream: e.target.checked })}
                    className="h-4 w-4 accent-[#78716C]"
                  />
                </label>
                {(currentProtocol === 'google-gemini' || currentProtocol === 'auto') && (
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-xs text-[#3F3F46] sm:col-span-2">
                    <span>关闭 Gemini 安全过滤 (BLOCK_NONE)</span>
                    <input
                      type="checkbox"
                      checked={editingApi.geminiDisableSafety}
                      onChange={(e) =>
                        updateEditingApi({ geminiDisableSafety: e.target.checked })
                      }
                      className="h-4 w-4 accent-[#78716C]"
                    />
                  </label>
                )}
              </div>

              {editingApi.useProxy && (
                <div>
                  <label className="mb-1 block text-xs text-[#71717A]">
                    代理访问密码（仅当你在 Netlify 配置了 ACCESS_PASSWORD 环境变量时填写）
                  </label>
                  <input
                    type="password"
                    value={draft.proxyAccessPassword}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, proxyAccessPassword: e.target.value }))
                    }
                    placeholder="未设置环境变量则留空"
                    className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] px-3 py-2 text-xs text-[#18181B] focus:border-[#78716C] focus:outline-none"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-[11px] text-[#71717A]">Temperature</label>
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    max="2"
                    value={editingApi.temperature}
                    onChange={(e) => updateEditingApi({ temperature: Number(e.target.value) })}
                    className="w-full rounded-lg border border-[#E2DFD7] bg-[#FAF9F6] px-2.5 py-1.5 text-xs text-[#18181B]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#71717A]">Top P</label>
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    max="1"
                    value={editingApi.topP}
                    onChange={(e) => updateEditingApi({ topP: Number(e.target.value) })}
                    className="w-full rounded-lg border border-[#E2DFD7] bg-[#FAF9F6] px-2.5 py-1.5 text-xs text-[#18181B]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#71717A]">Max Tokens</label>
                  <input
                    type="number"
                    step="512"
                    min="256"
                    value={editingApi.maxTokens}
                    onChange={(e) => updateEditingApi({ maxTokens: Number(e.target.value) })}
                    className="w-full rounded-lg border border-[#E2DFD7] bg-[#FAF9F6] px-2.5 py-1.5 text-xs text-[#18181B]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#71717A]">上下文预算</label>
                  <input
                    type="number"
                    step="4000"
                    min="4000"
                    value={editingApi.contextLimit}
                    onChange={(e) => updateEditingApi({ contextLimit: Number(e.target.value) })}
                    className="w-full rounded-lg border border-[#E2DFD7] bg-[#FAF9F6] px-2.5 py-1.5 text-xs text-[#18181B]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handleTest}
                    disabled={testing}
                    className="flex items-center gap-1.5 rounded-xl border border-[#E2DFD7] bg-transparent px-4 py-2 text-xs font-medium text-[#18181B] hover:bg-[#EFECE6] disabled:opacity-50"
                  >
                    {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    测试连接
                  </button>
                  {testResult && (
                    <div
                      className={`flex items-center gap-1.5 text-xs ${
                        testResult.ok ? 'text-emerald-700' : 'text-rose-600'
                      }`}
                    >
                      {testResult.ok ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                      ) : (
                        <AlertCircle className="h-4 w-4 shrink-0" />
                      )}
                      <span className="break-all">{testResult.msg}</span>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleSaveEditedApi}
                  className="rounded-xl border border-[#D5D1C8] bg-transparent px-5 py-2 text-xs font-medium text-[#18181B] hover:bg-[#EFECE6]"
                >
                  保存此接口
                </button>
              </div>
            </div>
          )}

          {tab === 'preset' && activePreset && (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-[#71717A]">
                    你的称呼（替换 {'{{user}}'}）
                  </label>
                  <input
                    type="text"
                    value={draft.userName}
                    onChange={(e) => setDraft((p) => ({ ...p, userName: e.target.value }))}
                    className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] px-3 py-2 text-[#18181B] focus:border-[#78716C] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#71717A]">当前对话预设</label>
                  <select
                    value={activePreset.id}
                    onChange={(e) => setDraft((p) => ({ ...p, activePresetId: e.target.value }))}
                    className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] px-3 py-2 text-[#18181B] focus:border-[#78716C] focus:outline-none"
                  >
                    {draft.presets.map((pr) => (
                      <option key={pr.id} value={pr.id}>
                        {pr.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#71717A]">
                  个人人设补充（可选，替换 {'{{persona}}'}）
                </label>
                <textarea
                  rows={3}
                  value={draft.userPersona}
                  onChange={(e) => setDraft((p) => ({ ...p, userPersona: e.target.value }))}
                  placeholder="例如：性格沉稳、擅长观察细节..."
                  className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] p-3 text-xs text-[#18181B] focus:border-[#78716C] focus:outline-none"
                />
              </div>

              {activePreset.isSillyTavernPreset ? (
                <div className="rounded-xl border border-[#E4E2DC] bg-[#FAF9F6] p-3.5 text-xs leading-relaxed text-[#52525B]">
                  当前选中的是完整导入的酒馆预设「<b className="text-[#18181B]">{activePreset.name}</b>」（包含{' '}
                  {activePreset.prompts?.length || 0} 个提示词条目与{' '}
                  {activePreset.regexScripts?.length || 0} 条内嵌正则）。请点击右上角层叠菜单中的「预设」来开关或编辑各个条目。
                </div>
              ) : (
                <>
                  <div>
                    <label className="mb-1 block text-xs text-[#71717A]">预设系统提示词 (System Prompt)</label>
                    <textarea
                      rows={5}
                      value={activePreset.systemPrompt}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          presets: p.presets.map((pr) =>
                            pr.id === activePreset.id ? { ...pr, systemPrompt: e.target.value } : pr
                          ),
                        }))
                      }
                      className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] p-3 text-xs leading-relaxed text-[#18181B] focus:border-[#78716C] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs text-[#71717A]">
                      末尾强化指令 (Post-History Instructions)
                    </label>
                    <textarea
                      rows={3}
                      value={activePreset.postHistoryPrompt}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          presets: p.presets.map((pr) =>
                            pr.id === activePreset.id
                              ? { ...pr, postHistoryPrompt: e.target.value }
                              : pr
                          ),
                        }))
                      }
                      placeholder="会在对话历史最末尾注入，用于强调文风或变量输出格式"
                      className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] p-3 text-xs text-[#18181B] focus:border-[#78716C] focus:outline-none"
                    />
                  </div>
                </>
              )}
            </>
          )}

          {tab === 'backup' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] p-4">
                <h3 className="mb-1.5 text-sm font-semibold text-[#18181B]">纯本地数据备份与迁移</h3>
                <p className="mb-3 text-xs leading-relaxed text-[#71717A]">
                  所有角色卡、世界书、正则、变量快照、对话记录和 API 配置都保存在你当前浏览器的 IndexedDB
                  中。换手机或电脑继续玩时，点击导出备份文件再导入即可同步。
                </p>
                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    onClick={handleExportBackup}
                    className="flex items-center gap-1.5 rounded-xl border border-[#D5D1C8] bg-transparent px-4 py-2 text-xs font-medium text-[#18181B] hover:bg-[#EFECE6]"
                  >
                    <Download className="h-4 w-4" /> 导出全量备份 (.json)
                  </button>
                  <button
                    type="button"
                    onClick={() => importInputRef.current?.click()}
                    className="flex items-center gap-1.5 rounded-xl border border-[#E2DFD7] bg-transparent px-4 py-2 text-xs font-medium text-[#18181B] hover:bg-[#EFECE6]"
                  >
                    <Upload className="h-4 w-4" /> 导入备份恢复
                  </button>
                  <input
                    ref={importInputRef}
                    type="file"
                    accept=".json"
                    onChange={handleImportFile}
                    className="hidden"
                  />
                </div>
                {backupMsg && <p className="mt-2.5 text-xs text-emerald-700">{backupMsg}</p>}
              </div>

              <div className="rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] p-4 text-xs leading-relaxed text-[#71717A]">
                <h3 className="mb-1.5 text-sm font-semibold text-[#18181B]">Netlify 部署小贴士</h3>
                <ul className="list-disc space-y-1 pl-4">
                  <li>项目已内置 <code>netlify.toml</code> 与 <code>netlify/functions/proxy.mjs</code>，推送到 GitHub 后在 Netlify 关联仓库即可自动构建。</li>
                  <li>如果担心别人扫到你的网址偷用代理转发，可在 Netlify 后台 <b>Environment variables</b> 新增 <code>ACCESS_PASSWORD</code>，然后在本页面“代理访问密码”里填入相同密码。</li>
                  <li>若中转站本身已允许跨域，也可以关闭“走本站代理转发”直接从浏览器直连。</li>
                </ul>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 justify-end gap-2 border-t border-[#ECEAE4] bg-[#FAF9F6] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-xs text-[#71717A] hover:bg-[#EFECE6] hover:text-[#18181B]"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleSaveAndClose}
            className="rounded-xl border border-[#D5D1C8] bg-transparent px-5 py-2 text-xs font-medium text-[#18181B] hover:bg-[#EFECE6]"
          >
            保存设置
          </button>
        </div>
      </div>
    </div>
  );
}
