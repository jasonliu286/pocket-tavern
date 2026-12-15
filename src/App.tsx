import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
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
  deleteWorldbook,
  getAllCards,
  getAllChats,
  getAllGlobalRegexScripts,
  getAllWorldbooks,
  loadSettings,
  saveCard,
  saveChat,
  saveGlobalRegexScript,
  saveGlobalRegexScriptsBatch,
  saveSettings,
  saveWorldbook,
} from './lib/db';
import { parseCharacterFile } from './lib/pngParser';
import { applyMvuUpdateFromText, getLatestMvuData, initializeMvuData } from './lib/mvuEngine';
import { buildPromptMessages } from './lib/promptBuilder';
import { streamChatCompletion } from './lib/llmClient';
import { MessageBubble } from './components/MessageBubble';
import { SettingsModal } from './components/SettingsModal';
import { CardInspectorModal } from './components/CardInspectorModal';
import { ResourceLibraryModal } from './components/ResourceLibraryModal';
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
  const [settings, setSettings] = useState<AppSettings>(() => createDefaultSettings());
  const [activeCardId, setActiveCardId] = useState<string>('');
  const [activeChatId, setActiveChatId] = useState<string>('');
  const [input, setInput] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<'info' | 'lore' | 'regex' | 'mvu' | 'prompt'>('lore');
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryTab, setLibraryTab] = useState<'presets' | 'worldbooks' | 'regex'>('presets');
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
    const [loadedCards, loadedChats, loadedWbs, loadedRx, loadedSettings] = await Promise.all([
      getAllCards(),
      getAllChats(),
      getAllWorldbooks(),
      getAllGlobalRegexScripts(),
      loadSettings(),
    ]);
    setCards(loadedCards);
    setChats(loadedChats);
    setWorldbooks(loadedWbs);
    setGlobalRegexScripts(loadedRx);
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

  const attachedWorldbookIds = useMemo(() => {
    if (activeChat?.attachedWorldbookIds) return activeChat.attachedWorldbookIds;
    return activeCard?.attachedWorldbookIds || [];
  }, [activeChat, activeCard]);

  const attachedWorldbooks = useMemo(
    () => worldbooks.filter((w) => attachedWorldbookIds.includes(w.id)),
    [worldbooks, attachedWorldbookIds]
  );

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
    showToast('角色卡已更新');
  };

  const handleSaveWorldbook = async (wb: Worldbook) => {
    await saveWorldbook(wb);
    setWorldbooks((prev) => {
      const exists = prev.some((w) => w.id === wb.id);
      const next = exists ? prev.map((w) => (w.id === wb.id ? wb : w)) : [wb, ...prev];
      return next;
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

  const handleTogglePresetRegex = async (id: string) => {
    if (!activePreset?.regexScripts) return;
    const nextRx = activePreset.regexScripts.map((r) =>
      r.id === id ? { ...r, disabled: !r.disabled } : r
    );
    const nextSettings: AppSettings = {
      ...settings,
      presets: settings.presets.map((p) =>
        p.id === activePreset.id ? { ...p, regexScripts: nextRx } : p
      ),
    };
    setSettings(nextSettings);
    await saveSettings(nextSettings);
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

  const handleQuickPresetChange = async (presetId: string) => {
    const next = { ...settings, activePresetId: presetId };
    setSettings(next);
    await saveSettings(next);
  };

  const openInspector = (tab: 'info' | 'lore' | 'regex' | 'mvu' | 'prompt') => {
    setInspectorTab(tab);
    setInspectorOpen(true);
  };

  const openLibrary = (tab: 'presets' | 'worldbooks' | 'regex') => {
    setLibraryTab(tab);
    setLibraryOpen(true);
  };

  const cardEnabledLore = activeCard?.character_book?.entries.filter((e) => e.enabled).length || 0;
  const attachedEnabledLore = attachedWorldbooks.reduce(
    (s, w) => s + w.entries.filter((e) => e.enabled).length,
    0
  );

  return (
    <div
      className="flex h-full w-full overflow-hidden bg-[#0d1017] text-slate-100"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        handleImportFiles(e.dataTransfer.files);
      }}
    >
      {/* 移动端遮罩 */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* 左侧边栏：角色库 & 存档 */}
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

                  {/* 当前角色下的会话存档 */}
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

        {/* 底部入口：预设/世界书/正则中心 + 系统设置 */}
        <div className="space-y-2 border-t border-slate-800/80 p-3">
          <button
            type="button"
            onClick={() => {
              openLibrary('presets');
              setSidebarOpen(false);
            }}
            className="flex w-full items-center justify-between rounded-xl bg-indigo-600/15 px-3 py-2 text-xs text-indigo-200 ring-1 ring-indigo-500/30 hover:bg-indigo-600/25"
          >
            <span className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-indigo-400" />
              预设 · 世界书 · 正则中心
            </span>
            <span className="text-[10px] text-indigo-300/80">导入</span>
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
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

      {/* 主聊天区 */}
      <main className="flex min-w-0 flex-1 flex-col">
        {/* 顶部栏 */}
        <header className="flex items-center justify-between gap-2 border-b border-slate-800/80 bg-[#111520]/80 px-3 py-2.5 backdrop-blur sm:px-5">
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
                {activeCard ? activeCard.name : '欢迎来到 Pocket Tavern'}
              </div>
              <div className="truncate text-[11px] text-slate-400">
                {activeCard
                  ? `世界书已启用 ${cardEnabledLore + attachedEnabledLore} 条`
                  : '请先在左侧导入一张 PNG 角色卡'}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* 快捷切换预设 */}
            <select
              value={activePreset?.id || ''}
              onChange={(e) => handleQuickPresetChange(e.target.value)}
              className="hidden sm:block max-w-[160px] truncate rounded-lg border border-slate-700/80 bg-slate-900 px-2 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
              title="快速切换对话预设"
            >
              {settings.presets.map((p) => (
                <option key={p.id} value={p.id}>
                  预设: {p.name}
                </option>
              ))}
            </select>

            {/* 快捷切换 API 接口 */}
            <select
              value={activeApi?.id || ''}
              onChange={(e) => handleQuickApiChange(e.target.value)}
              className="max-w-[125px] sm:max-w-[180px] truncate rounded-lg border border-slate-700/80 bg-slate-900 px-2 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
              title="快速切换模型接口"
            >
              {settings.apiProfiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            {activeCard && (
              <button
                type="button"
                onClick={() => openInspector('lore')}
                className="flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 ring-1 ring-slate-700 hover:bg-slate-700"
                title="勾选世界书合集、正则与 MVU 变量"
              >
                <BookOpen className="h-3.5 w-3.5 text-indigo-400" />
                <span className="hidden md:inline">世界书/变量</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => openLibrary('presets')}
              className="rounded-lg bg-slate-800 p-1.5 text-slate-300 ring-1 ring-slate-700 hover:bg-slate-700"
              title="预设 / 世界书 / 正则导入中心"
            >
              <Layers className="h-4 w-4 text-indigo-400" />
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="rounded-lg bg-slate-800 p-1.5 text-slate-300 ring-1 ring-slate-700 hover:bg-slate-700"
              title="接口与备份设置"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* 消息流 */}
        <div className="flex-1 overflow-y-auto">
          {!activeCard ? (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center">
              <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-600/20 text-indigo-300 ring-1 ring-indigo-500/30">
                <Bot className="h-8 w-8" />
              </div>
              <h2 className="mb-2 text-lg font-semibold text-slate-100">把你的角色卡拖进来就能开玩</h2>
              <p className="mb-5 max-w-md text-xs leading-relaxed text-slate-400">
                支持 V2 / V3 PNG 原图与 JSON 角色卡、完整 SillyTavern 预设、独立世界书合集挂载与勾选、全局正则脚本、HTML 状态栏沙盒及 MVU 变量更新。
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
                  onClick={() => openLibrary('presets')}
                  className="flex items-center gap-2 rounded-xl bg-slate-800 px-4 py-2.5 text-xs font-medium text-slate-200 ring-1 ring-slate-700 hover:bg-slate-700"
                >
                  <Layers className="h-4 w-4" /> 导入预设/世界书/正则
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  className="flex items-center gap-2 rounded-xl bg-slate-800 px-4 py-2.5 text-xs font-medium text-slate-200 ring-1 ring-slate-700 hover:bg-slate-700"
                >
                  <Settings className="h-4 w-4" /> 配置 API Key
                </button>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-4xl divide-y divide-slate-800/50 pb-6">
              {(activeChat?.messages || []).map((msg, idx) => (
                <MessageBubble
                  key={msg.id}
                  message={msg}
                  messageIndex={idx}
                  allMessages={activeChat?.messages || []}
                  card={activeCard}
                  extraRegexScripts={extraDisplayRegexScripts}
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

        {/* 底部输入区 */}
        {activeCard && (
          <div className="border-t border-slate-800/80 bg-[#111520]/90 px-3 py-3 sm:px-5">
            <div className="mx-auto flex max-w-4xl items-end gap-2">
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
                placeholder={`以「${settings.userName}」的身份输入对话或行动...（Enter 发送，Shift+Enter 换行）`}
                className="max-h-40 min-h-[48px] flex-1 resize-none rounded-2xl border border-slate-700/80 bg-slate-900/90 px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              {streamingMsgId ? (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="flex h-12 shrink-0 items-center gap-1.5 rounded-2xl bg-rose-600 px-4 text-xs font-medium text-white hover:bg-rose-500"
                >
                  <Square className="h-3.5 w-3.5 fill-current" /> 停止
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => sendMessage()}
                  disabled={!input.trim()}
                  className="flex h-12 shrink-0 items-center gap-1.5 rounded-2xl bg-indigo-600 px-4 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Send className="h-4 w-4" />
                  <span className="hidden sm:inline">发送</span>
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

      {/* 设置弹窗 */}
      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onSave={handleSaveSettings}
          onDataRestored={reloadAll}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {/* 预设 / 世界书 / 正则资源中心 */}
      {libraryOpen && (
        <ResourceLibraryModal
          initialTab={libraryTab}
          settings={settings}
          worldbooks={worldbooks}
          globalRegexScripts={globalRegexScripts}
          activeCard={activeCard}
          onUpdateSettings={async (next) => {
            setSettings(next);
            await saveSettings(next);
          }}
          onSaveWorldbook={handleSaveWorldbook}
          onDeleteWorldbook={handleDeleteWorldbook}
          onSaveGlobalRegexBatch={handleSaveGlobalRegexBatch}
          onToggleGlobalRegex={handleToggleGlobalRegex}
          onDeleteGlobalRegex={handleDeleteGlobalRegex}
          onClose={() => setLibraryOpen(false)}
        />
      )}

      {/* 卡片与世界书合集检视弹窗 */}
      {inspectorOpen && activeCard && (
        <CardInspectorModal
          initialTab={inspectorTab}
          card={activeCard}
          messages={activeChat?.messages || []}
          worldbooks={worldbooks}
          attachedWorldbookIds={attachedWorldbookIds}
          globalRegexScripts={globalRegexScripts}
          presetRegexScripts={activePreset?.regexScripts || []}
          lastPromptPreview={lastPromptPreview}
          lastActivatedLore={lastActivatedLore}
          onUpdateCard={handleUpdateCard}
          onSaveWorldbook={handleSaveWorldbook}
          onToggleAttachWorldbook={handleToggleAttachWorldbook}
          onToggleGlobalRegex={handleToggleGlobalRegex}
          onTogglePresetRegex={handleTogglePresetRegex}
          onUpdateLatestMvu={handleUpdateLatestMvu}
          onOpenResourceLibrary={(t) => openLibrary(t)}
          onClose={() => setInspectorOpen(false)}
        />
      )}
    </div>
  );
}
