import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  Bot,
  ImagePlus,
  Layers,
  Menu,
  MessageSquarePlus,
  Send,
  Settings,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  AppTheme,
  CharacterCard,
  ChatMessage,
  ChatSession,
  PromptPreviewMessage,
  RegexScript,
  Worldbook,
} from './types/tavern';
import {
  createDefaultSettings,
  deleteCard,
  deleteChat,
  deleteGlobalRegexScript,
  deleteTheme,
  deleteWorldbook,
  getAllCards,
  getAllChats,
  getAllGlobalRegexScripts,
  getAllThemes,
  getAllWorldbooks,
  loadSettings,
  saveCard,
  saveChat,
  saveGlobalRegexScript,
  saveGlobalRegexScriptsBatch,
  saveSettings,
  saveTheme,
  saveWorldbook,
} from './lib/db';
import { parseCharacterFile } from './lib/pngParser';
import { applyMvuUpdateFromText, getLatestMvuData, initializeMvuData } from './lib/mvuEngine';
import { buildPromptMessages } from './lib/promptBuilder';
import { streamChatCompletion } from './lib/llmClient';
import { argbIntToCss, parseThemeArchive, scopeThemeCustomCss } from './lib/themeParser';
import { MessageBubble } from './components/MessageBubble';
import { SettingsModal } from './components/SettingsModal';
import { BUILT_IN_THEMES, ControlHubModal } from './components/ControlHubModal';
import type { SandboxActionEvent } from './components/SandboxFrame';

function createSessionForCard(card: CharacterCard): ChatSession {
  const swipes = [card.first_mes, ...(card.alternate_greetings || [])].filter(
    (s) => typeof s === 'string' && s.length > 0
  );
  const initialMvu = initializeMvuData(card);
  const messages: ChatMessage[] = [];
  if (swipes.length > 0) {
    messages.push({
      id: crypto.randomUUID(),
      role: 'assistant',
      name: card.name,
      content: swipes[0],
      swipes,
      swipeId: 0,
      mvuData: initialMvu,
      timestamp: Date.now(),
    });
  }
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    cardId: card.id,
    title: `${card.name} · ${new Date(now).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`,
    messages,
    chatVariables: {},
    attachedWorldbookIds: card.attachedWorldbookIds ? [...card.attachedWorldbookIds] : [],
    createdAt: now,
    updatedAt: now,
  };
}

export default function App() {
  const [cards, setCards] = useState<CharacterCard[]>([]);
  const [chats, setChats] = useState<ChatSession[]>([]);
  const [worldbooks, setWorldbooks] = useState<Worldbook[]>([]);
  const [globalRegexScripts, setGlobalRegexScripts] = useState<RegexScript[]>([]);
  const [themes, setThemes] = useState<AppTheme[]>([]);
  const [settings, setSettings] = useState<AppSettings>(() => createDefaultSettings());
  const [activeCardId, setActiveCardId] = useState<string>('');
  const [activeChatId, setActiveChatId] = useState<string>('');
  const [input, setInput] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hubOpen, setHubOpen] = useState(false);
  const [streamingMsgId, setStreamingMsgId] = useState<string | null>(null);
  const [toast, setToast] = useState<string>('');
  const [lastPromptPreview, setLastPromptPreview] = useState<PromptPreviewMessage[]>([]);
  const [lastActivatedLore, setLastActivatedLore] = useState<string[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chatBottomRef = useRef<HTMLDivElement>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3200);
  }, []);

  const reloadAll = useCallback(async () => {
    const [loadedCards, loadedChats, loadedWbs, loadedRx, loadedThemes, loadedSettings] =
      await Promise.all([
        getAllCards(),
        getAllChats(),
        getAllWorldbooks(),
        getAllGlobalRegexScripts(),
        getAllThemes(),
        loadSettings(),
      ]);
    setCards(loadedCards);
    setChats(loadedChats);
    setWorldbooks(loadedWbs);
    setGlobalRegexScripts(loadedRx);
    setThemes(loadedThemes);
    setSettings(loadedSettings);
    if (loadedCards.length > 0) {
      setActiveCardId((prev) =>
        loadedCards.some((c) => c.id === prev) ? prev : loadedCards[0].id
      );
    }
    if (loadedChats.length > 0) {
      setActiveChatId((prev) =>
        loadedChats.some((c) => c.id === prev) ? prev : loadedChats[0].id
      );
    }
  }, []);

  useEffect(() => {
    reloadAll();
  }, [reloadAll]);

  const activeCard = useMemo(
    () => cards.find((c) => c.id === activeCardId) || null,
    [cards, activeCardId]
  );

  const cardChats = useMemo(
    () => chats.filter((c) => c.cardId === activeCardId),
    [chats, activeCardId]
  );

  const activeChat = useMemo(
    () => chats.find((c) => c.id === activeChatId && c.cardId === activeCardId) || cardChats[0] || null,
    [chats, activeChatId, activeCardId, cardChats]
  );

  const activeApi = useMemo(
    () =>
      settings.apiProfiles.find((p) => p.id === settings.activeApiId) ||
      settings.apiProfiles[0],
    [settings]
  );

  const activePreset = useMemo(
    () =>
      settings.presets.find((p) => p.id === settings.activePresetId) || settings.presets[0],
    [settings]
  );

  const activeTheme = useMemo(
    () => themes.find((t) => t.id === settings.activeThemeId) || null,
    [themes, settings.activeThemeId]
  );

  // 若配置里选中了内置主题但本地尚未缓存，自动从 /thm/ 懒加载
  useEffect(() => {
    const tid = settings.activeThemeId;
    if (!tid || activeTheme) return;
    const meta = BUILT_IN_THEMES.find((b) => b.id === tid);
    if (!meta) return;
    fetch(encodeURI(meta.url))
      .then((res) => (res.ok ? res.blob() : Promise.reject(new Error('load failed'))))
      .then((blob) => parseThemeArchive(blob, meta.name, meta.id))
      .then(async (parsed) => {
        parsed.isBuiltIn = true;
        await saveTheme(parsed);
        setThemes((prev) => (prev.some((t) => t.id === parsed.id) ? prev : [parsed, ...prev]));
      })
      .catch(() => {});
  }, [settings.activeThemeId, activeTheme]);

  const scopedThemeCss = useMemo(
    () => (activeTheme?.customCss ? scopeThemeCustomCss(activeTheme.customCss) : ''),
    [activeTheme]
  );

  const attachedWorldbookIds = useMemo(() => {
    if (activeChat?.attachedWorldbookIds) return activeChat.attachedWorldbookIds;
    return activeCard?.attachedWorldbookIds || [];
  }, [activeChat, activeCard]);

  const extraDisplayRegexScripts = useMemo(
    () => [...globalRegexScripts, ...(activePreset?.regexScripts || [])],
    [globalRegexScripts, activePreset]
  );

  const persistChat = useCallback(async (updated: ChatSession) => {
    setChats((prev) => {
      const exists = prev.some((c) => c.id === updated.id);
      const next = exists
        ? prev.map((c) => (c.id === updated.id ? updated : c))
        : [updated, ...prev];
      return next.sort((a, b) => b.updatedAt - a.updatedAt);
    });
    await saveChat(updated);
  }, []);

  const handleImportFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    let lastCard: CharacterCard | null = null;
    for (const file of Array.from(files)) {
      try {
        const card = await parseCharacterFile(file);
        await saveCard(card);
        const session = createSessionForCard(card);
        await saveChat(session);
        setCards((prev) => [card, ...prev]);
        setChats((prev) => [session, ...prev]);
        lastCard = card;
        setActiveCardId(card.id);
        setActiveChatId(session.id);
      } catch (err) {
        showToast(err instanceof Error ? err.message : `导入 ${file.name} 失败`);
      }
    }
    if (lastCard) {
      showToast(`已导入「${lastCard.name}」`);
      setSidebarOpen(false);
    }
  };

  const handleNewChat = async (card: CharacterCard) => {
    const session = createSessionForCard(card);
    await persistChat(session);
    setActiveCardId(card.id);
    setActiveChatId(session.id);
    setSidebarOpen(false);
  };

  const handleSelectCard = async (card: CharacterCard) => {
    setActiveCardId(card.id);
    const existing = chats.find((c) => c.cardId === card.id);
    if (existing) {
      setActiveChatId(existing.id);
    } else {
      await handleNewChat(card);
    }
    setSidebarOpen(false);
  };

  const handleDeleteCard = async (card: CharacterCard) => {
    if (!window.confirm(`确定删除角色「${card.name}」及其所有对话存档吗？`)) return;
    await deleteCard(card.id);
    const nextCards = cards.filter((c) => c.id !== card.id);
    const nextChats = chats.filter((c) => c.cardId !== card.id);
    setCards(nextCards);
    setChats(nextChats);
    if (activeCardId === card.id) {
      const fallback = nextCards[0];
      setActiveCardId(fallback?.id || '');
      const fbChat = fallback ? nextChats.find((c) => c.cardId === fallback.id) : undefined;
      setActiveChatId(fbChat?.id || '');
    }
  };

  const handleDeleteChat = async (chat: ChatSession) => {
    await deleteChat(chat.id);
    const nextChats = chats.filter((c) => c.id !== chat.id);
    setChats(nextChats);
    if (activeChatId === chat.id) {
      const another = nextChats.find((c) => c.cardId === chat.cardId);
      setActiveChatId(another?.id || '');
    }
  };

  const runLlmForChat = useCallback(
    async (baseChat: ChatSession, targetAssistantMsgId: string, card: CharacterCard) => {
      if (!activeApi) return;
      const targetIdx = baseChat.messages.findIndex((m) => m.id === targetAssistantMsgId);
      if (targetIdx < 0) return;

      const historyBefore = baseChat.messages.slice(0, targetIdx);
      const prevMvu = getLatestMvuData(historyBefore);
      const chatWbIds = baseChat.attachedWorldbookIds ?? card.attachedWorldbookIds ?? [];
      const extraWbs = worldbooks.filter((w) => chatWbIds.includes(w.id));

      const { messages: promptMsgs, activatedLoreTitles } = buildPromptMessages({
        card,
        messages: historyBefore,
        preset: activePreset,
        userName: settings.userName,
        userPersona: settings.userPersona,
        chatVariables: baseChat.chatVariables,
        globalVariables: settings.globalVariables,
        extraWorldbooks: extraWbs,
        globalRegexScripts,
        contextLimitChars: activeApi.contextLimit,
      });

      setLastPromptPreview(promptMsgs);
      setLastActivatedLore(activatedLoreTitles);
      setStreamingMsgId(targetAssistantMsgId);

      const controller = new AbortController();
      abortRef.current = controller;

      let latestChat = baseChat;

      await streamChatCompletion(
        activeApi,
        promptMsgs,
        settings.proxyAccessPassword,
        {
          onToken: (fullText) => {
            setChats((prev) =>
              prev.map((c) => {
                if (c.id !== baseChat.id) return c;
                const nextMsgs = c.messages.map((m) => {
                  if (m.id !== targetAssistantMsgId) return m;
                  const swipes = [...(m.swipes || [''])];
                  swipes[m.swipeId] = fullText;
                  return { ...m, content: fullText, swipes };
                });
                latestChat = { ...c, messages: nextMsgs, updatedAt: Date.now() };
                return latestChat;
              })
            );
          },
          onReasoning: (fullReasoning) => {
            setChats((prev) =>
              prev.map((c) => {
                if (c.id !== baseChat.id) return c;
                const nextMsgs = c.messages.map((m) =>
                  m.id === targetAssistantMsgId ? { ...m, reasoning: fullReasoning } : m
                );
                latestChat = { ...c, messages: nextMsgs };
                return latestChat;
              })
            );
          },
          onDone: async (finalText, finalReasoning) => {
            setStreamingMsgId(null);
            abortRef.current = null;
            if (!finalText) {
              await persistChat(latestChat);
              return;
            }
            const { mvuData } = applyMvuUpdateFromText(finalText, prevMvu);
            const finalChat: ChatSession = {
              ...latestChat,
              updatedAt: Date.now(),
              messages: latestChat.messages.map((m) => {
                if (m.id !== targetAssistantMsgId) return m;
                const swipes = [...(m.swipes || [''])];
                swipes[m.swipeId] = finalText;
                return {
                  ...m,
                  content: finalText,
                  swipes,
                  reasoning: finalReasoning || m.reasoning,
                  mvuData: mvuData ?? prevMvu,
                };
              }),
            };
            await persistChat(finalChat);
          },
          onError: async (err) => {
            setStreamingMsgId(null);
            abortRef.current = null;
            showToast(err.message);
            const errText = `⚠️ 请求失败：${err.message}`;
            const failChat: ChatSession = {
              ...latestChat,
              updatedAt: Date.now(),
              messages: latestChat.messages.map((m) => {
                if (m.id !== targetAssistantMsgId) return m;
                const swipes = [...(m.swipes || [''])];
                if (!swipes[m.swipeId]) swipes[m.swipeId] = errText;
                return { ...m, content: swipes[m.swipeId], swipes };
              }),
            };
            await persistChat(failChat);
          },
        },
        controller.signal
      );
    },
    [activeApi, activePreset, settings, worldbooks, globalRegexScripts, persistChat, showToast]
  );

  const sendMessage = useCallback(
    async (overrideText?: string) => {
      const text = (overrideText ?? input).trim();
      if (!text || !activeCard || streamingMsgId) return;

      let currentChat = activeChat;
      if (!currentChat) {
        currentChat = createSessionForCard(activeCard);
      }

      if (!overrideText) setInput('');

      const userMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        name: settings.userName,
        content: text,
        swipes: [text],
        swipeId: 0,
        timestamp: Date.now(),
      };

      const aiMsgId = crypto.randomUUID();
      const aiMsg: ChatMessage = {
        id: aiMsgId,
        role: 'assistant',
        name: activeCard.name,
        content: '',
        swipes: [''],
        swipeId: 0,
        mvuData: getLatestMvuData(currentChat.messages),
        timestamp: Date.now(),
      };

      const nextChat: ChatSession = {
        ...currentChat,
        updatedAt: Date.now(),
        messages: [...currentChat.messages, userMsg, aiMsg],
      };

      await persistChat(nextChat);
      setActiveChatId(nextChat.id);
      setTimeout(() => chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);

      await runLlmForChat(nextChat, aiMsgId, activeCard);
    },
    [input, activeCard, activeChat, streamingMsgId, settings.userName, persistChat, runLlmForChat]
  );

  const handleRegenerate = async (msgId: string) => {
    if (!activeChat || !activeCard || streamingMsgId) return;
    const nextChat: ChatSession = {
      ...activeChat,
      updatedAt: Date.now(),
      messages: activeChat.messages.map((m) => {
        if (m.id !== msgId) return m;
        const swipes = [...(m.swipes || [m.content]), ''];
        return { ...m, swipes, swipeId: swipes.length - 1, content: '', reasoning: '' };
      }),
    };
    await persistChat(nextChat);
    await runLlmForChat(nextChat, msgId, activeCard);
  };

  const handleSwipe = async (msgId: string, dir: -1 | 1) => {
    if (!activeChat || streamingMsgId) return;
    const nextChat: ChatSession = {
      ...activeChat,
      updatedAt: Date.now(),
      messages: activeChat.messages.map((m) => {
        if (m.id !== msgId) return m;
        const count = m.swipes?.length || 1;
        const nextIdx = (m.swipeId + dir + count) % count;
        return { ...m, swipeId: nextIdx, content: m.swipes[nextIdx] ?? m.content };
      }),
    };
    await persistChat(nextChat);
  };

  const handleEditMessage = async (msgId: string, newContent: string) => {
    if (!activeChat) return;
    const idx = activeChat.messages.findIndex((m) => m.id === msgId);
    if (idx < 0) return;
    const prevMvu = getLatestMvuData(activeChat.messages, idx - 1);
    const { mvuData } = applyMvuUpdateFromText(newContent, prevMvu);

    const nextChat: ChatSession = {
      ...activeChat,
      updatedAt: Date.now(),
      messages: activeChat.messages.map((m) => {
        if (m.id !== msgId) return m;
        const swipes = [...(m.swipes || [m.content])];
        swipes[m.swipeId] = newContent;
        return { ...m, content: newContent, swipes, mvuData: mvuData ?? m.mvuData };
      }),
    };
    await persistChat(nextChat);
  };

  const handleDeleteMessage = async (msgId: string) => {
    if (!activeChat || streamingMsgId) return;
    const nextChat: ChatSession = {
      ...activeChat,
      updatedAt: Date.now(),
      messages: activeChat.messages.filter((m) => m.id !== msgId),
    };
    await persistChat(nextChat);
  };

  const handleSandboxAction = useCallback(
    async (event: SandboxActionEvent) => {
      if (!activeChat) return;

      if (event.action === 'setChatMessage') {
        const msgIndex = Number(event.payload.messageId ?? 0);
        const content = String(event.payload.content ?? '');
        const opts = (event.payload.options || {}) as { swipe_id?: number };
        const target = activeChat.messages[msgIndex];
        if (!target) return;

        const nextChat: ChatSession = {
          ...activeChat,
          updatedAt: Date.now(),
          messages: activeChat.messages.map((m, i) => {
            if (i !== msgIndex) return m;
            const swipes = [...(m.swipes || [m.content])];
            const nextSwipeId = typeof opts.swipe_id === 'number' ? opts.swipe_id : m.swipeId;
            if (content) {
              swipes[nextSwipeId] = content;
            }
            return {
              ...m,
              swipeId: nextSwipeId,
              content: swipes[nextSwipeId] ?? content,
              swipes,
            };
          }),
        };
        await persistChat(nextChat);
        return;
      }

      if (event.action === 'replaceMvuData') {
        const opts = (event.payload.options || {}) as { message_id?: number | 'latest' };
        const idx =
          opts.message_id === 'latest' || opts.message_id === undefined
            ? activeChat.messages.length - 1
            : Number(opts.message_id);
        const target = activeChat.messages[idx];
        if (!target) return;
        const nextChat: ChatSession = {
          ...activeChat,
          updatedAt: Date.now(),
          messages: activeChat.messages.map((m, i) =>
            i === idx ? { ...m, mvuData: event.payload.data as ChatMessage['mvuData'] } : m
          ),
        };
        await persistChat(nextChat);
        return;
      }

      if (event.action === 'triggerSlash') {
        const rawCmd = String(event.payload.command || '').trim();
        if (!rawCmd) return;
        const cmds = rawCmd.split(/\s*\|\s*/);
        for (const cmd of cmds) {
          if (cmd.startsWith('/send ')) {
            const msgText = cmd.slice(6).trim();
            if (msgText) {
              await sendMessage(msgText);
            }
          } else if (cmd.startsWith('/sys ')) {
            showToast(cmd.slice(5).trim());
          }
        }
      }
    },
    [activeChat, persistChat, sendMessage, showToast]
  );

  const handleSaveSettings = async (next: AppSettings) => {
    setSettings(next);
    await saveSettings(next);
    showToast('设置已保存');
  };

  const handleUpdateCard = async (nextCard: CharacterCard) => {
    await saveCard(nextCard);
    setCards((prev) => prev.map((c) => (c.id === nextCard.id ? nextCard : c)));
  };

  const handleSaveWorldbook = async (wb: Worldbook) => {
    await saveWorldbook(wb);
    setWorldbooks((prev) => {
      const exists = prev.some((w) => w.id === wb.id);
      return exists ? prev.map((w) => (w.id === wb.id ? wb : w)) : [wb, ...prev];
    });
  };

  const handleDeleteWorldbook = async (id: string) => {
    await deleteWorldbook(id);
    setWorldbooks((prev) => prev.filter((w) => w.id !== id));
    showToast('已删除世界书');
  };

  const handleToggleAttachWorldbook = async (wbId: string) => {
    if (!activeCard) return;
    const current = attachedWorldbookIds;
    const nextIds = current.includes(wbId)
      ? current.filter((x) => x !== wbId)
      : [...current, wbId];
    const updatedCard = { ...activeCard, attachedWorldbookIds: nextIds };
    await handleUpdateCard(updatedCard);
    if (activeChat) {
      await persistChat({ ...activeChat, attachedWorldbookIds: nextIds });
    }
  };

  const handleSaveGlobalRegexBatch = async (scripts: RegexScript[]) => {
    await saveGlobalRegexScriptsBatch(scripts);
    setGlobalRegexScripts((prev) => [...prev, ...scripts]);
  };

  const handleToggleGlobalRegex = async (id: string) => {
    const target = globalRegexScripts.find((r) => r.id === id);
    if (!target) return;
    const updated = { ...target, disabled: !target.disabled };
    await saveGlobalRegexScript(updated);
    setGlobalRegexScripts((prev) => prev.map((r) => (r.id === id ? updated : r)));
  };

  const handleDeleteGlobalRegex = async (id: string) => {
    await deleteGlobalRegexScript(id);
    setGlobalRegexScripts((prev) => prev.filter((r) => r.id !== id));
  };

  const handleSaveTheme = async (theme: AppTheme) => {
    await saveTheme(theme);
    setThemes((prev) => {
      const exists = prev.some((t) => t.id === theme.id);
      return exists ? prev.map((t) => (t.id === theme.id ? theme : t)) : [theme, ...prev];
    });
  };

  const handleDeleteTheme = async (id: string) => {
    await deleteTheme(id);
    setThemes((prev) => prev.filter((t) => t.id !== id));
    if (settings.activeThemeId === id) {
      await handleSaveSettings({ ...settings, activeThemeId: '' });
    }
  };

  const handleUpdateLatestMvu = async (nextStatData: Record<string, unknown>) => {
    if (!activeChat || activeChat.messages.length === 0) return;
    const lastIdx = activeChat.messages.length - 1;
    const nextChat: ChatSession = {
      ...activeChat,
      updatedAt: Date.now(),
      messages: activeChat.messages.map((m, idx) =>
        idx === lastIdx
          ? {
              ...m,
              mvuData: {
                stat_data: nextStatData,
                display_data: nextStatData,
                delta_data: m.mvuData?.delta_data || {},
              },
            }
          : m
      ),
    };
    await persistChat(nextChat);
  };

  const handleQuickApiChange = async (apiId: string) => {
    const next = { ...settings, activeApiId: apiId };
    setSettings(next);
    await saveSettings(next);
  };

  // 计算主题背景与输入框样式
  const stageBgStyle: CSSProperties | undefined = useMemo(() => {
    if (!activeTheme) return undefined;
    const bgColor = argbIntToCss(activeTheme.config.background?.color);
    return bgColor ? { backgroundColor: bgColor } : undefined;
  }, [activeTheme]);

  const composerShellStyle: CSSProperties | undefined = useMemo(() => {
    if (!activeTheme || scopedThemeCss) return undefined;
    const c = activeTheme.config.console;
    if (!c) return undefined;
    const bg = argbIntToCss(c.color);
    const fg = argbIntToCss(c.fontColor);
    return {
      backgroundColor: bg,
      backdropFilter: typeof c.blur === 'number' ? `blur(${c.blur}px)` : undefined,
      borderRadius: typeof c.radius === 'number' ? `${Math.max(12, c.radius * 2)}px` : undefined,
      color: fg,
    };
  }, [activeTheme, scopedThemeCss]);

  const showCharAvatarBg =
    Boolean(activeTheme && !activeTheme.backgroundDataUrl && activeTheme.config.background?.charAvatar && activeCard?.avatarDataUrl);

  return (
    <div
      className="flex h-full w-full overflow-hidden bg-[#0d1017] text-slate-100"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        handleImportFiles(e.dataTransfer.files);
      }}
    >
      {scopedThemeCss && <style id="pocket-tavern-theme-css">{scopedThemeCss}</style>}

      {/* 移动端遮罩 */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* 左侧边栏：角色库 & 存档 & 左下角设置 */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-slate-800/80 bg-[#111520] transition-transform duration-200 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3.5">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-600/30 text-indigo-300 ring-1 ring-indigo-500/40">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-wide text-slate-100">Pocket Tavern</h1>
              <p className="text-[10px] text-slate-500">私人玩卡空间 · 纯本地存储</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 导入按钮 */}
        <div className="p-3">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-indigo-500/50 bg-indigo-500/10 px-3 py-2.5 text-xs font-medium text-indigo-300 transition hover:bg-indigo-500/20"
          >
            <ImagePlus className="h-4 w-4" />
            导入角色卡 (.PNG / .JSON)
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".png,.json"
            multiple
            onChange={(e) => {
              handleImportFiles(e.target.files);
              e.target.value = '';
            }}
            className="hidden"
          />
        </div>

        {/* 角色列表 */}
        <div className="flex-1 space-y-1 overflow-y-auto px-2.5 pb-4">
          {cards.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs leading-relaxed text-slate-500">
              还没有导入任何角色卡
              <br />
              直接把 PNG 原图拖到页面上，或点上方按钮导入
            </div>
          ) : (
            cards.map((card) => {
              const selected = card.id === activeCardId;
              const sessions = chats.filter((c) => c.cardId === card.id);
              return (
                <div
                  key={card.id}
                  className={`rounded-xl border transition ${
                    selected
                      ? 'border-indigo-500/40 bg-slate-800/70'
                      : 'border-transparent hover:bg-slate-800/40'
                  }`}
                >
                  <div
                    onClick={() => handleSelectCard(card)}
                    className="flex cursor-pointer items-center gap-2.5 p-2.5"
                  >
                    {card.avatarDataUrl ? (
                      <img
                        src={card.avatarDataUrl}
                        alt={card.name}
                        className="h-10 w-10 shrink-0 rounded-lg object-cover ring-1 ring-slate-700"
                      />
                    ) : (
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-sm font-semibold text-slate-300">
                        {card.name.slice(0, 1)}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-slate-200">{card.name}</div>
                      <div className="truncate text-[10px] text-slate-500">
                        {sessions.length} 个存档 · {card.character_book?.entries.length || 0} 词条
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteCard(card);
                      }}
                      className="rounded p-1 text-slate-500 hover:bg-rose-950/60 hover:text-rose-400"
                      title="删除角色"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {selected && (
                    <div className="space-y-1 border-t border-slate-700/40 px-2 py-2">
                      <button
                        type="button"
                        onClick={() => handleNewChat(card)}
                        className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] text-indigo-300 hover:bg-indigo-500/15"
                      >
                        <MessageSquarePlus className="h-3.5 w-3.5" /> 新建存档对话
                      </button>
                      {sessions.map((s) => (
                        <div
                          key={s.id}
                          onClick={() => {
                            setActiveChatId(s.id);
                            setSidebarOpen(false);
                          }}
                          className={`flex cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-[11px] ${
                            activeChat?.id === s.id
                              ? 'bg-indigo-600/25 text-indigo-200'
                              : 'text-slate-400 hover:bg-slate-800/60'
                          }`}
                        >
                          <span className="truncate">
                            {s.title} ({s.messages.length}条)
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteChat(s);
                            }}
                            className="ml-1 rounded p-0.5 text-slate-500 hover:text-rose-400"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* 左下角：接口与备份设置（唯一入口，不与右上角重复） */}
        <div className="border-t border-slate-800/80 p-3">
          <button
            type="button"
            onClick={() => {
              setSettingsOpen(true);
              setSidebarOpen(false);
            }}
            className="flex w-full items-center justify-between rounded-xl bg-slate-800/70 px-3 py-2 text-xs text-slate-200 ring-1 ring-slate-700/60 hover:bg-slate-800"
          >
            <span className="flex items-center gap-2">
              <Settings className="h-4 w-4 text-indigo-400" />
              接口与备份设置
            </span>
            {!activeApi?.apiKey && (
              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                未填Key
              </span>
            )}
          </button>
        </div>
      </aside>

      {/* 主聊天舞台 */}
      <main
        id="tav-chat-stage"
        style={stageBgStyle}
        className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
      >
        {/* 主题背景图层 */}
        {activeTheme?.backgroundDataUrl && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-0 bg-cover bg-center"
            style={{
              backgroundImage: `url(${activeTheme.backgroundDataUrl})`,
              opacity: activeTheme.config.background?.imageOpacity ?? 1,
            }}
          />
        )}
        {showCharAvatarBg && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-0 bg-cover bg-center"
            style={{
              backgroundImage: `url(${activeCard?.avatarDataUrl})`,
              filter: 'blur(18px) brightness(0.45)',
              transform: 'scale(1.1)',
            }}
          />
        )}

        {/* 顶部栏（精简版：只留模型切换 + 极简控制面板按钮，已删右上角齿轮） */}
        <header className="relative z-10 flex items-center justify-between gap-2 border-b border-slate-800/60 bg-[#111520]/80 px-3 py-2.5 backdrop-blur-md sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-slate-100">
                {activeCard ? activeCard.name : 'Pocket Tavern'}
              </div>
              <div className="truncate text-[11px] text-slate-400">
                {activePreset?.name}
                {activeTheme ? ` · ${activeTheme.name}` : ''}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* 快捷切换 API 接口 */}
            <select
              value={activeApi?.id || ''}
              onChange={(e) => handleQuickApiChange(e.target.value)}
              className="max-w-[140px] sm:max-w-[200px] truncate rounded-lg border border-slate-700/80 bg-slate-900/90 px-2.5 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
              title="快速切换模型接口"
            >
              {settings.apiProfiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            {/* 重做后的层叠控制按钮：打开预设 / 世界书 / 正则 / 主题四行菜单 */}
            <button
              type="button"
              onClick={() => setHubOpen(true)}
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-800/80 text-indigo-400 transition hover:bg-slate-700"
              title="预设 / 世界书 / 正则 / 主题"
            >
              <Layers className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* 消息流 */}
        <div className="relative z-10 flex-1 overflow-y-auto">
          {!activeCard ? (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center">
              <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-600/20 text-indigo-300 ring-1 ring-indigo-500/30">
                <Bot className="h-8 w-8" />
              </div>
              <h2 className="mb-2 text-lg font-semibold text-slate-100">把你的角色卡拖进来就能开玩</h2>
              <p className="mb-5 max-w-md text-xs leading-relaxed text-slate-400">
                点击右上角层叠按钮可随时切换预设、挂载勾选世界书、管理正则与更换 `.thm` 主题；接口与备份在左侧栏左下角设置。
              </p>
              <div className="flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  <ImagePlus className="h-4 w-4" /> 选择 PNG 角色卡
                </button>
                <button
                  type="button"
                  onClick={() => setHubOpen(true)}
                  className="flex items-center gap-2 rounded-xl bg-slate-800 px-4 py-2.5 text-xs font-medium text-slate-200 ring-1 ring-slate-700 hover:bg-slate-700"
                >
                  <Layers className="h-4 w-4 text-indigo-400" /> 预设 / 世界书 / 正则 / 主题
                </button>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-4xl pb-6">
              {(activeChat?.messages || []).map((msg, idx) => (
                <MessageBubble
                  key={msg.id}
                  message={msg}
                  messageIndex={idx}
                  allMessages={activeChat?.messages || []}
                  card={activeCard}
                  extraRegexScripts={extraDisplayRegexScripts}
                  activeTheme={activeTheme}
                  userName={settings.userName}
                  userPersona={settings.userPersona}
                  chatVariables={activeChat?.chatVariables || {}}
                  globalVariables={settings.globalVariables}
                  isStreaming={streamingMsgId === msg.id}
                  onSwipe={handleSwipe}
                  onEdit={handleEditMessage}
                  onDelete={handleDeleteMessage}
                  onRegenerate={msg.role === 'assistant' ? handleRegenerate : undefined}
                  onSandboxAction={handleSandboxAction}
                />
              ))}
              <div ref={chatBottomRef} />
            </div>
          )}
        </div>

        {/* 底部输入区（兼容 .tav-composer-shell 类名与 Tavo console 配色） */}
        {activeCard && (
          <div className="relative z-10 px-3 py-3 sm:px-5">
            <div
              style={composerShellStyle}
              className={`tav-composer-shell mx-auto flex max-w-4xl items-end gap-2 rounded-2xl border p-2 ${
                activeTheme ? 'border-white/15 bg-slate-900/50 backdrop-blur-md' : 'border-slate-700/80 bg-[#111520]/90'
              }`}
            >
              <div className="tav-composer flex flex-1 items-end">
                <textarea
                  rows={2}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      sendMessage();
                    }
                  }}
                  placeholder={`以「${settings.userName}」的身份输入对话或行动...`}
                  className="tav-composer-input max-h-40 min-h-[44px] w-full flex-1 resize-none bg-transparent px-2.5 py-2 text-sm text-inherit placeholder:text-slate-400/70 focus:outline-none"
                />
              </div>
              {streamingMsgId ? (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="tav-composer-stop-icon flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-medium text-white hover:bg-rose-500"
                >
                  <Square className="h-3.5 w-3.5 fill-current" /> 停止
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => sendMessage()}
                  disabled={!input.trim()}
                  className="tav-composer-send-icon flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Send className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Toast 提示 */}
      {toast && (
        <div className="fixed top-4 right-4 z-50 rounded-xl border border-slate-700 bg-slate-900/95 px-4 py-2.5 text-xs text-slate-100 shadow-xl">
          {toast}
        </div>
      )}

      {/* 左下角触发的接口与备份设置弹窗 */}
      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onSave={handleSaveSettings}
          onDataRestored={reloadAll}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {/* 右上角层叠按钮触发的统一控制面板（预设/世界书/正则/主题/卡片工具） */}
      {hubOpen && (
        <ControlHubModal
          settings={settings}
          worldbooks={worldbooks}
          globalRegexScripts={globalRegexScripts}
          themes={themes}
          activeCard={activeCard}
          messages={activeChat?.messages || []}
          attachedWorldbookIds={attachedWorldbookIds}
          lastPromptPreview={lastPromptPreview}
          lastActivatedLore={lastActivatedLore}
          onUpdateSettings={async (next) => {
            setSettings(next);
            await saveSettings(next);
          }}
          onUpdateCard={handleUpdateCard}
          onSaveWorldbook={handleSaveWorldbook}
          onDeleteWorldbook={handleDeleteWorldbook}
          onToggleAttachWorldbook={handleToggleAttachWorldbook}
          onSaveGlobalRegexBatch={handleSaveGlobalRegexBatch}
          onToggleGlobalRegex={handleToggleGlobalRegex}
          onDeleteGlobalRegex={handleDeleteGlobalRegex}
          onSaveTheme={handleSaveTheme}
          onDeleteTheme={handleDeleteTheme}
          onUpdateLatestMvu={handleUpdateLatestMvu}
          onClose={() => setHubOpen(false)}
        />
      )}
    </div>
  );
}
