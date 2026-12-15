import { useEffect, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  ExternalLink,
  Layers,
  Lightbulb,
  MapPin,
  MessageCircleHeart,
  MessageSquareQuote,
  Package,
  Puzzle,
  Settings,
  SlidersHorizontal,
  Sparkles,
  UserCheck,
  Users,
  Variable,
  X,
} from 'lucide-react';
import type { ApiProfile, AppSettings, ChatSession } from '../types/tavern';
import {
  API_PROVIDERS,
  readInspirationSettings,
} from '../lib/inspirationPlugin';
import {
  readUtChatMeta,
  readUtSettings,
} from '../lib/unspokenThoughts';
import type { InspirationTab } from './InspirationModal';
import type { UnspokenThoughtsTab } from './UnspokenThoughtsModal';
import {
  BUILTIN_PLUGINS,
  getBaibaiBookHostApi,
  loadBuiltinPlugins,
  type STBaiBaiBookHostApi,
} from '../lib/pluginBridge';

interface PluginsModalProps {
  hasActiveChat: boolean;
  chat: ChatSession | null;
  settings: AppSettings;
  activeApi: ApiProfile | null;
  onOpenInspiration: (tab?: InspirationTab) => void;
  onOpenUnspokenThoughts: (tab?: UnspokenThoughtsTab) => void;
  onClose: () => void;
}

const BOOK_SHORTCUTS = [
  { page: 'summary', label: '摘要', icon: Layers },
  { page: 'items', label: '物品', icon: Package },
  { page: 'scenes', label: '场景', icon: MapPin },
  { page: 'npcs', label: '角色', icon: Users },
  { page: 'vars', label: '变量', icon: Variable },
  { page: 'settings', label: '设置', icon: Settings },
] as const;

const INSPIRATION_SHORTCUTS: Array<{
  tab: InspirationTab;
  label: string;
  icon: typeof Sparkles;
}> = [
  { tab: 'plot', label: '剧情灵感', icon: Sparkles },
  { tab: 'reply', label: '我怎么回', icon: MessageSquareQuote },
  { tab: 'settings', label: '后台设定', icon: SlidersHorizontal },
];

const UNSPOKEN_SHORTCUTS: Array<{
  tab: UnspokenThoughtsTab;
  label: string;
  icon: typeof Sparkles;
}> = [
  { tab: 'profiles', label: '想法档案', icon: MessageCircleHeart },
  { tab: 'myThoughts', label: '我的想法', icon: UserCheck },
  { tab: 'log', label: '想法日志', icon: BookOpen },
  { tab: 'settings', label: '通用设置', icon: Settings },
];

export function PluginsModal({
  hasActiveChat,
  chat,
  settings,
  activeApi,
  onOpenInspiration,
  onOpenUnspokenThoughts,
  onClose,
}: PluginsModalProps) {
  const [hostApi, setHostApi] = useState<STBaiBaiBookHostApi | null>(() => getBaibaiBookHostApi());
  const [loading, setLoading] = useState(!hostApi);

  useEffect(() => {
    let cancelled = false;
    if (!hostApi) {
      setLoading(true);
      void loadBuiltinPlugins().then(() => {
        if (!cancelled) {
          setHostApi(getBaibaiBookHostApi());
          setLoading(false);
        }
      });
    }
    const timer = window.setInterval(() => {
      const api = getBaibaiBookHostApi();
      if (api) {
        setHostApi(api);
        setLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [hostApi]);

  const handleOpenBook = async (page?: string) => {
    let api = getBaibaiBookHostApi();
    if (!api) {
      setLoading(true);
      await loadBuiltinPlugins();
      api = getBaibaiBookHostApi();
      setLoading(false);
    }
    if (!api) return;
    onClose();
    api.openBook(page);
  };

  const bbsSettings = hostApi?.getSettings?.();
  const engineState = hostApi?.getEngineState?.();
  const derivedMeta = hostApi?.getDerivedMeta?.();
  const inspSettings = readInspirationSettings(settings);
  const utSettings = readUtSettings(settings);
  const utChatMeta = readUtChatMeta(chat);

  const handleOpenInspirationPanel = (tab?: InspirationTab) => {
    onClose();
    onOpenInspiration(tab);
  };

  const handleOpenUnspokenPanel = (tab?: UnspokenThoughtsTab) => {
    onClose();
    onOpenUnspokenThoughts(tab);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-3 backdrop-blur-[1px] sm:p-5"
      onClick={onClose}
    >
      <div
        className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#DFDCD3] bg-[#FAF9F6] text-[#18181B] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-[#E6E4DE] bg-[#F3F2EE] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#D5D1C8] bg-white text-[#27272A]">
              <Puzzle className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-[#18181B]">插件中心</h2>
              <p className="text-[11px] text-[#71717A]">
                管理与打开已适配的扩展插件 · 共 {BUILTIN_PLUGINS.length} 个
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

        {/* 插件列表 */}
        <div className="flex-1 space-y-3.5 overflow-y-auto p-4 sm:p-5">
          {BUILTIN_PLUGINS.map((plugin) => {
            if (plugin.id === 'pt-story-inspiration') {
              const apiLabel =
                inspSettings.apiMode === 'custom'
                  ? `独立 API：${API_PROVIDERS[inspSettings.apiProvider]?.label || inspSettings.apiProvider}${
                      inspSettings.apiModel ? ` (${inspSettings.apiModel})` : ''
                    }`
                  : `跟随主接口${activeApi?.model ? ` (${activeApi.model})` : ''}`;
              const tierLabel =
                inspSettings.tokenMode === 'saver'
                  ? '省量优先'
                  : inspSettings.tokenMode === 'quality'
                    ? '质量优先'
                    : '均衡模式';

              return (
                <div
                  key={plugin.id}
                  className="rounded-2xl border border-[#E2DFD7] bg-white p-4 shadow-xs transition hover:border-[#CFCAC0]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E4E2DC] bg-[#F3F2EE] text-[#8C5122]">
                        <Lightbulb className="h-5 w-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-[#18181B]">{plugin.name}</h3>
                          <span className="rounded-full border border-[#E4E2DC] bg-[#FAF9F6] px-2 py-0.5 text-[10px] font-medium text-[#71717A]">
                            v{plugin.version}
                          </span>
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                            已就绪
                          </span>
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-[#52525B]">
                          {plugin.summary}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleOpenInspirationPanel()}
                      className="flex shrink-0 items-center gap-1.5 rounded-xl border border-[#27272A] bg-[#18181B] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-[#27272A]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      打开面板
                    </button>
                  </div>

                  <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-[#F0EEE8] pt-3 text-[11px] text-[#52525B]">
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[#F5F4F0] px-2 py-1">
                      <SlidersHorizontal className="h-3 w-3 text-[#8C5122]" />
                      {apiLabel}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[#F5F4F0] px-2 py-1">
                      生成模式：{tierLabel}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[#F5F4F0] px-2 py-1">
                      语言：{inspSettings.lang === 'en' ? 'English' : '简体中文'}
                    </span>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-[11px] text-[#71717A]">快捷直达：</span>
                    {INSPIRATION_SHORTCUTS.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.tab}
                          type="button"
                          onClick={() => handleOpenInspirationPanel(item.tab)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E4E2DC] bg-[#FAF9F6] px-2.5 py-1 text-[11px] font-medium text-[#27272A] transition hover:border-[#CFCAC0] hover:bg-[#EFECE6]"
                        >
                          <Icon className="h-3 w-3 text-[#71717A]" />
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            }

            if (plugin.id === 'pt-unspoken-thoughts') {
              const userModeLabel =
                utSettings.userThoughtMode === 'auto'
                  ? '自动生成'
                  : utSettings.userThoughtMode === 'off'
                    ? '关闭'
                    : '按钮触发';
              const favCount = utChatMeta.favourites.length;

              return (
                <div
                  key={plugin.id}
                  className="rounded-2xl border border-[#E2DFD7] bg-white p-4 shadow-xs transition hover:border-[#CFCAC0]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E4E2DC] bg-[#F3F2EE] text-[#8C5122]">
                        <MessageCircleHeart className="h-5 w-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-[#18181B]">{plugin.name}</h3>
                          <span className="rounded-full border border-[#E4E2DC] bg-[#FAF9F6] px-2 py-0.5 text-[10px] font-medium text-[#71717A]">
                            v{plugin.version}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              utChatMeta.chatOffAll
                                ? 'bg-zinc-100 text-[#71717A]'
                                : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {utChatMeta.chatOffAll ? '本聊天已关闭' : '已就绪'}
                          </span>
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-[#52525B]">
                          {plugin.summary}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleOpenUnspokenPanel()}
                      className="flex shrink-0 items-center gap-1.5 rounded-xl border border-[#27272A] bg-[#18181B] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-[#27272A]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      打开面板
                    </button>
                  </div>

                  <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-[#F0EEE8] pt-3 text-[11px] text-[#52525B]">
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[#F5F4F0] px-2 py-1">
                      随文生成：{utSettings.autoInstructions ? '已开启' : '未开启'}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[#F5F4F0] px-2 py-1">
                      我的想法：{userModeLabel}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[#F5F4F0] px-2 py-1">
                      记住想法：{utSettings.keepThoughtInContext ? '保留在上下文' : '每轮后移除'}
                    </span>
                    {hasActiveChat && favCount > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-1 text-amber-800">
                        已收藏想法：{favCount}
                      </span>
                    )}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-[11px] text-[#71717A]">快捷直达：</span>
                    {UNSPOKEN_SHORTCUTS.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.tab}
                          type="button"
                          onClick={() => handleOpenUnspokenPanel(item.tab)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E4E2DC] bg-[#FAF9F6] px-2.5 py-1 text-[11px] font-medium text-[#27272A] transition hover:border-[#CFCAC0] hover:bg-[#EFECE6]"
                        >
                          <Icon className="h-3 w-3 text-[#71717A]" />
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            }

            const isAutoOn = Boolean(bbsSettings?.autoSummaryEnabled);
            const isVectorOn = Boolean(bbsSettings?.vector?.enabled);
            const leavesCount = derivedMeta?.leaves?.length ?? 0;
            const pendingCount = derivedMeta?.pendingFloors?.length ?? 0;
            const storyTime = derivedMeta?.latestStoryTime || '';

            return (
              <div
                key={plugin.id}
                className="rounded-2xl border border-[#E2DFD7] bg-white p-4 shadow-xs transition hover:border-[#CFCAC0]"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E4E2DC] bg-[#F3F2EE] text-[#8C5122]">
                      <BookMarked className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-[#18181B]">{plugin.name}</h3>
                        <span className="rounded-full border border-[#E4E2DC] bg-[#FAF9F6] px-2 py-0.5 text-[10px] font-medium text-[#71717A]">
                          v{plugin.version}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            loading
                              ? 'bg-amber-50 text-amber-700'
                              : hostApi
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {loading ? '加载中…' : hostApi ? '已就绪' : '未就绪'}
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[#52525B]">{plugin.summary}</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void handleOpenBook()}
                    className="flex shrink-0 items-center gap-1.5 rounded-xl border border-[#27272A] bg-[#18181B] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-[#27272A] disabled:opacity-50"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    打开面板
                  </button>
                </div>

                {/* 状态指标条 */}
                <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-[#F0EEE8] pt-3 text-[11px] text-[#52525B]">
                  <span className="inline-flex items-center gap-1 rounded-lg bg-[#F5F4F0] px-2 py-1">
                    <Sparkles className="h-3 w-3 text-[#8C5122]" />
                    自动摘要：{isAutoOn ? '已开启' : '未开启'}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-lg bg-[#F5F4F0] px-2 py-1">
                    向量记忆：{isVectorOn ? '已开启' : '未开启'}
                  </span>
                  {hasActiveChat && (
                    <>
                      <span className="inline-flex items-center gap-1 rounded-lg bg-[#F5F4F0] px-2 py-1">
                        已摘要楼层：{leavesCount}
                      </span>
                      {pendingCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-1 text-amber-700">
                          待补摘：{pendingCount}
                        </span>
                      )}
                      {storyTime && (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-[#F5F4F0] px-2 py-1">
                          故事时间：{storyTime}
                        </span>
                      )}
                    </>
                  )}
                  {engineState?.running && (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2 py-1 text-blue-700">
                      正在后台处理：{engineState.task || '记忆更新'}
                    </span>
                  )}
                </div>

                {engineState?.lastError && (
                  <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] text-rose-700">
                    最近报错：{engineState.lastError}
                  </div>
                )}

                {/* 快捷直达 */}
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-[11px] text-[#71717A]">快捷直达：</span>
                  {BOOK_SHORTCUTS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.page}
                        type="button"
                        disabled={loading}
                        onClick={() => void handleOpenBook(item.page)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E4E2DC] bg-[#FAF9F6] px-2.5 py-1 text-[11px] font-medium text-[#27272A] transition hover:border-[#CFCAC0] hover:bg-[#EFECE6] disabled:opacity-50"
                      >
                        <Icon className="h-3 w-3 text-[#71717A]" />
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          <div className="rounded-xl border border-dashed border-[#DFDCD3] bg-[#F3F2EE]/60 px-4 py-3 text-[11px] leading-relaxed text-[#71717A]">
            提示：柏宝书的设置与当前对话记忆数据均自动持久化到你的浏览器本地数据库，并随设置中的「完整备份导出/导入」一同保存。开启引擎后，可在柏宝书「设置」页选择「跟随主 API」零配置使用，或配置独立的副 API 渠道。
          </div>
        </div>
      </div>
    </div>
  );
}
