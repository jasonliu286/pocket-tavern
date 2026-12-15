import { useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  Server,
  Shield,
  Sliders,
  Trash2,
  Upload,
  X,
  AlertCircle,
} from 'lucide-react';
import type { ApiProfile, AppSettings, BackupBundle, ProviderKind } from '../types/tavern';
import { testApiConnection } from '../lib/llmClient';
import { exportFullBackup, importFullBackup } from '../lib/db';

interface SettingsModalProps {
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
  onDataRestored: () => Promise<void>;
  onClose: () => void;
}

const PROVIDER_TEMPLATES: Record<ProviderKind, Omit<ApiProfile, 'id'>> = {
  'gemini-relay-openai': {
    name: 'Gemini 中转站 (OpenAI格式)',
    kind: 'gemini-relay-openai',
    baseUrl: 'https://your-relay.example.com/v1',
    apiKey: '',
    model: 'gemini-2.5-pro',
    useProxy: true,
    stream: true,
    temperature: 0.85,
    topP: 0.95,
    maxTokens: 8192,
    contextLimit: 60000,
    geminiDisableSafety: true,
  },
  'gemini-native': {
    name: 'Gemini 中转站 (原生格式)',
    kind: 'gemini-native',
    baseUrl: 'https://your-relay.example.com',
    apiKey: '',
    model: 'gemini-2.5-pro',
    useProxy: true,
    stream: true,
    temperature: 0.85,
    topP: 0.95,
    maxTokens: 8192,
    contextLimit: 60000,
    geminiDisableSafety: true,
  },
  'deepseek-official': {
    name: 'DeepSeek 官方接口',
    kind: 'deepseek-official',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    useProxy: true,
    stream: true,
    temperature: 1.0,
    topP: 0.95,
    maxTokens: 8192,
    contextLimit: 60000,
    geminiDisableSafety: false,
  },
  'openai-relay': {
    name: '通用中转站 (OpenAI格式)',
    kind: 'openai-relay',
    baseUrl: 'https://your-relay.example.com/v1',
    apiKey: '',
    model: 'claude-3-7-sonnet-20250219',
    useProxy: true,
    stream: true,
    temperature: 0.85,
    topP: 0.95,
    maxTokens: 8192,
    contextLimit: 60000,
    geminiDisableSafety: false,
  },
};

const QUICK_MODELS = [
  'gemini-2.5-pro',
  'gemini-2.5-flash',
  'deepseek-chat',
  'deepseek-reasoner',
  'claude-3-7-sonnet-20250219',
  'gpt-4o',
];

export function SettingsModal({ settings, onSave, onDataRestored, onClose }: SettingsModalProps) {
  const [tab, setTab] = useState<'api' | 'preset' | 'backup'>('api');
  const [draft, setDraft] = useState<AppSettings>(() => JSON.parse(JSON.stringify(settings)));
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [backupMsg, setBackupMsg] = useState<string>('');
  const importInputRef = useRef<HTMLInputElement>(null);

  const activeApi =
    draft.apiProfiles.find((p) => p.id === draft.activeApiId) || draft.apiProfiles[0];
  const activePreset =
    draft.presets.find((p) => p.id === draft.activePresetId) || draft.presets[0];

  const updateActiveApi = (patch: Partial<ApiProfile>) => {
    setDraft((prev) => ({
      ...prev,
      apiProfiles: prev.apiProfiles.map((p) => (p.id === activeApi.id ? { ...p, ...patch } : p)),
    }));
  };

  const addApiProfile = (kind: ProviderKind) => {
    const id = `${kind}-${Date.now()}`;
    const tpl = PROVIDER_TEMPLATES[kind];
    setDraft((prev) => ({
      ...prev,
      activeApiId: id,
      apiProfiles: [...prev.apiProfiles, { id, ...tpl }],
    }));
    setTestResult(null);
  };

  const removeActiveApi = () => {
    if (draft.apiProfiles.length <= 1) return;
    const remaining = draft.apiProfiles.filter((p) => p.id !== activeApi.id);
    setDraft((prev) => ({
      ...prev,
      apiProfiles: remaining,
      activeApiId: remaining[0].id,
    }));
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    const start = Date.now();
    try {
      const reply = await testApiConnection(activeApi, draft.proxyAccessPassword);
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-3 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E4E2DC] bg-white text-[#18181B] shadow-xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#ECEAE4] px-5 py-3.5">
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
        <div className="flex border-b border-[#ECEAE4] bg-[#FAF9F6] px-4">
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
                onClick={() => setTab(item.id)}
                className={`flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-sm font-medium transition ${
                  active
                    ? 'border-[#18181B] text-[#18181B]'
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
        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-sm">
          {tab === 'api' && activeApi && (
            <>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-medium text-[#71717A]">当前激活配置</label>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => addApiProfile('gemini-relay-openai')}
                      className="flex items-center gap-1 rounded-lg border border-[#E4E2DC] bg-[#FAF9F6] px-2 py-1 text-[11px] text-[#3F3F46] hover:bg-[#F0EFEA]"
                    >
                      <Plus className="h-3 w-3" /> Gemini中转(OpenAI)
                    </button>
                    <button
                      type="button"
                      onClick={() => addApiProfile('gemini-native')}
                      className="flex items-center gap-1 rounded-lg border border-[#E4E2DC] bg-[#FAF9F6] px-2 py-1 text-[11px] text-[#3F3F46] hover:bg-[#F0EFEA]"
                    >
                      <Plus className="h-3 w-3" /> Gemini原生
                    </button>
                    <button
                      type="button"
                      onClick={() => addApiProfile('deepseek-official')}
                      className="flex items-center gap-1 rounded-lg border border-[#E4E2DC] bg-[#FAF9F6] px-2 py-1 text-[11px] text-[#3F3F46] hover:bg-[#F0EFEA]"
                    >
                      <Plus className="h-3 w-3" /> DeepSeek官方
                    </button>
                  </div>
                </div>
                <div className="flex gap-2">
                  <select
                    value={activeApi.id}
                    onChange={(e) => {
                      setDraft((prev) => ({ ...prev, activeApiId: e.target.value }));
                      setTestResult(null);
                    }}
                    className="flex-1 rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] px-3 py-2 text-sm text-[#18181B] focus:border-[#18181B] focus:outline-none"
                  >
                    {draft.apiProfiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.model})
                      </option>
                    ))}
                  </select>
                  {draft.apiProfiles.length > 1 && (
                    <button
                      type="button"
                      onClick={removeActiveApi}
                      className="rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] px-3 text-[#71717A] hover:border-rose-300 hover:text-rose-600"
                      title="删除当前接口配置"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-[#71717A]">配置名称</label>
                  <input
                    type="text"
                    value={activeApi.name}
                    onChange={(e) => updateActiveApi({ name: e.target.value })}
                    className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] px-3 py-2 text-[#18181B] focus:border-[#18181B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#71717A]">协议类型</label>
                  <select
                    value={activeApi.kind}
                    onChange={(e) => updateActiveApi({ kind: e.target.value as ProviderKind })}
                    className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] px-3 py-2 text-[#18181B] focus:border-[#18181B] focus:outline-none"
                  >
                    <option value="gemini-relay-openai">Gemini 中转站 (OpenAI 兼容)</option>
                    <option value="gemini-native">Gemini 中转站 (原生 generateContent)</option>
                    <option value="deepseek-official">DeepSeek 官方接口</option>
                    <option value="openai-relay">通用中转站 (OpenAI 兼容)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#71717A]">
                  接口地址 (Base URL)
                  <span className="ml-2 text-[#A1A1AA]">
                    {activeApi.kind === 'gemini-native'
                      ? '填到域名或 /v1beta 即可'
                      : '填到域名或 /v1 即可，会自动补全 /chat/completions'}
                  </span>
                </label>
                <input
                  type="text"
                  value={activeApi.baseUrl}
                  onChange={(e) => updateActiveApi({ baseUrl: e.target.value })}
                  placeholder="https://api.deepseek.com/v1"
                  className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] px-3 py-2 font-mono text-xs text-[#18181B] focus:border-[#18181B] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#71717A]">API Key</label>
                <div className="relative">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={activeApi.apiKey}
                    onChange={(e) => updateActiveApi({ apiKey: e.target.value })}
                    placeholder="sk-..."
                    className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] py-2 pr-10 pl-3 font-mono text-xs text-[#18181B] focus:border-[#18181B] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[#71717A] hover:text-[#18181B]"
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#71717A]">模型名称 (Model)</label>
                <input
                  type="text"
                  value={activeApi.model}
                  onChange={(e) => updateActiveApi({ model: e.target.value })}
                  className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] px-3 py-2 font-mono text-xs text-[#18181B] focus:border-[#18181B] focus:outline-none"
                />
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {QUICK_MODELS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => updateActiveApi({ model: m })}
                      className={`rounded-lg px-2 py-0.5 text-[11px] transition ${
                        activeApi.model === m
                          ? 'bg-[#18181B] text-white'
                          : 'border border-[#E4E2DC] bg-[#FAF9F6] text-[#52525B] hover:bg-[#EFECE6]'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] p-3 sm:grid-cols-2">
                <label className="flex cursor-pointer items-center justify-between gap-2 text-xs text-[#3F3F46]">
                  <span>走本站代理转发（防跨域）</span>
                  <input
                    type="checkbox"
                    checked={activeApi.useProxy}
                    onChange={(e) => updateActiveApi({ useProxy: e.target.checked })}
                    className="h-4 w-4 accent-[#18181B]"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-2 text-xs text-[#3F3F46]">
                  <span>流式输出 (Stream)</span>
                  <input
                    type="checkbox"
                    checked={activeApi.stream}
                    onChange={(e) => updateActiveApi({ stream: e.target.checked })}
                    className="h-4 w-4 accent-[#18181B]"
                  />
                </label>
                {activeApi.kind === 'gemini-native' && (
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-xs text-[#3F3F46] sm:col-span-2">
                    <span>关闭 Gemini 安全过滤 (BLOCK_NONE)</span>
                    <input
                      type="checkbox"
                      checked={activeApi.geminiDisableSafety}
                      onChange={(e) => updateActiveApi({ geminiDisableSafety: e.target.checked })}
                      className="h-4 w-4 accent-[#18181B]"
                    />
                  </label>
                )}
              </div>

              {activeApi.useProxy && (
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
                    className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] px-3 py-2 text-xs text-[#18181B] focus:border-[#18181B] focus:outline-none"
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
                    value={activeApi.temperature}
                    onChange={(e) => updateActiveApi({ temperature: Number(e.target.value) })}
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
                    value={activeApi.topP}
                    onChange={(e) => updateActiveApi({ topP: Number(e.target.value) })}
                    className="w-full rounded-lg border border-[#E2DFD7] bg-[#FAF9F6] px-2.5 py-1.5 text-xs text-[#18181B]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#71717A]">Max Tokens</label>
                  <input
                    type="number"
                    step="512"
                    min="256"
                    value={activeApi.maxTokens}
                    onChange={(e) => updateActiveApi({ maxTokens: Number(e.target.value) })}
                    className="w-full rounded-lg border border-[#E2DFD7] bg-[#FAF9F6] px-2.5 py-1.5 text-xs text-[#18181B]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#71717A]">上下文预算</label>
                  <input
                    type="number"
                    step="4000"
                    min="4000"
                    value={activeApi.contextLimit}
                    onChange={(e) => updateActiveApi({ contextLimit: Number(e.target.value) })}
                    className="w-full rounded-lg border border-[#E2DFD7] bg-[#FAF9F6] px-2.5 py-1.5 text-xs text-[#18181B]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleTest}
                  disabled={testing}
                  className="flex items-center gap-1.5 rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] px-4 py-2 text-xs font-medium text-[#18181B] hover:bg-[#EFECE6] disabled:opacity-50"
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
            </>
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
                    className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] px-3 py-2 text-[#18181B] focus:border-[#18181B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#71717A]">当前对话预设</label>
                  <select
                    value={activePreset.id}
                    onChange={(e) => setDraft((p) => ({ ...p, activePresetId: e.target.value }))}
                    className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] px-3 py-2 text-[#18181B] focus:border-[#18181B] focus:outline-none"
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
                  className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] p-3 text-xs text-[#18181B] focus:border-[#18181B] focus:outline-none"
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
                      className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] p-3 text-xs leading-relaxed text-[#18181B] focus:border-[#18181B] focus:outline-none"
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
                      className="w-full rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] p-3 text-xs text-[#18181B] focus:border-[#18181B] focus:outline-none"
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
                  所有角色卡、世界书、正则、主题、变量快照、对话记录和 API 配置都保存在你当前浏览器的 IndexedDB
                  中。换手机或电脑继续玩时，点击导出备份文件再导入即可同步。
                </p>
                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    onClick={handleExportBackup}
                    className="flex items-center gap-1.5 rounded-xl bg-[#18181B] px-4 py-2 text-xs font-medium text-white hover:bg-[#27272A]"
                  >
                    <Download className="h-4 w-4" /> 导出全量备份 (.json)
                  </button>
                  <button
                    type="button"
                    onClick={() => importInputRef.current?.click()}
                    className="flex items-center gap-1.5 rounded-xl border border-[#E2DFD7] bg-white px-4 py-2 text-xs font-medium text-[#18181B] hover:bg-[#F3F2EE]"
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
        <div className="flex justify-end gap-2 border-t border-[#ECEAE4] bg-[#FAF9F6] px-5 py-3">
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
            className="rounded-xl bg-[#18181B] px-5 py-2 text-xs font-medium text-white hover:bg-[#27272A]"
          >
            保存设置
          </button>
        </div>
      </div>
    </div>
  );
}
