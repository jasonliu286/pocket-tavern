import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  ImagePlus,
  Layers,
  Menu,
  MessageSquarePlus,
  Puzzle,
  Send,
  Settings,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ApiProfile,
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
import { ControlHubModal } from './components/ControlHubModal';
import { GreetingPickerModal } from './components/GreetingPickerModal';
import { InspirationModal, type InspirationTab } from './components/InspirationModal';
import {
  UnspokenThoughtsModal,
  type UnspokenThoughtsTab,
} from './components/UnspokenThoughtsModal';
import { PluginsModal } from './components/PluginsModal';
import {
  UT_CHAT_META_KEY,
  UT_EXT_KEY,
  buildThoughtInstructionForMainGeneration,
  generateThoughtForMessage,
  processAssistantReplyThought,
  readUtChatMeta,
  readUtSettings,
  saveThoughtVersionOnMessage,
  scanThoughtBlocks,
  type UnspokenThoughtsChatMeta,
  type UnspokenThoughtsSettings,
} from './lib/unspokenThoughts';
import type { SandboxActionEvent } from './components/SandboxFrame';
import {
  getExtensionPrompts,
  getExtensionRegexScripts,
  loadBuiltinPlugins,
  runGenerationInterceptors,
  ST_EVENT_TYPES,
  stEventSource,
  syncPluginHostState,
} from './lib/pluginBridge';

interface GreetingModalTask {
  card: CharacterCard;
  greetings: string[];
  mode: 'import' | 'new-chat';
}

function isConfiguredApi(p: ApiProfile): boolean {
  if (p.apiKey.trim().length > 0) return true;
  if (p.baseUrl.trim().length > 0 && !p.baseUrl.includes('your-relay.example.com')) return true;
  return false;
}

function getCardGreetings(card: CharacterCard): string[] {
  return [card.first_mes, ...(card.alternate_greetings || [])].filter(
    (s) => typeof s === 'string' && s.trim().length > 0
  );
}

function createSessionForCard(card: CharacterCard, greetingIndex = 0): ChatSession {
  const greetings = getCardGreetings(card);
  const chosenGreeting = greetings[greetingIndex] ?? greetings[0] ?? '';
  const initialMvu = initializeMvuData(card);
  const messages: ChatMessage[] = [];
  if (chosenGreeting) {
    messages.push({
      id: crypto.randomUUID(),
      role: 'assistant',
      name: card.name,
      content: chosenGreeting,
      swipes: [chosenGreeting],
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
  const [sidebarOpen, setSidebarOpen] = useState(false); // 移动端抽屉
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true); // 桌面端折叠
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hubOpen, setHubOpen] = useState(false);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [inspirationOpen, setInspirationOpen] = useState(false);
  const [inspirationTab, setInspirationTab] = useState<InspirationTab | undefined>(undefined);
  const [unspokenOpen, setUnspokenOpen] = useState(false);
  const [unspokenTab, setUnspokenTab] = useState<UnspokenThoughtsTab | undefined>(undefined);
  const [bootstrapped, setBootstrapped] = useState(false);
  const [greetingQueue, setGreetingQueue] = useState<GreetingModalTask[]>([]);
  const [streamingMsgId, setStreamingMsgId] = useState<string | null>(null);
  const [toast, setToast] = useState<string>('');
  const [lastPromptPreview, setLastPromptPreview] = useState<PromptPreviewMessage[]>([]);
  const [lastActivatedLore, setLastActivatedLore] = useState<string[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chatBottomRef = useRef<HTMLDivElement>(null);
  const chatsRef = useRef<ChatSession[]>(chats);
  chatsRef.current = chats;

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
    setBootstrapped(true);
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

  const configuredApis = useMemo(
    () => settings.apiProfiles.filter(isConfiguredApi),
    [settings.apiProfiles]
  );

  const activeApi = useMemo(
    () => configuredApis.find((p) => p.id === settings.activeApiId) || null,
    [configuredApis, settings.activeApiId]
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

  const extraDisplayRegexScripts = useMemo(
    () => [
      ...globalRegexScripts,
      ...(activePreset?.regexScripts || []),
      ...getExtensionRegexScripts(),
    ],
    [globalRegexScripts, activePreset, settings.extensionSettings]
  );

  const utSettings = useMemo(() => readUtSettings(settings), [settings]);
  const utChatMeta = useMemo(() => readUtChatMeta(activeChat), [activeChat]);
  const latestUserMsgId = useMemo(() => {
    const msgs = activeChat?.messages || [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === 'user') return msgs[i].id;
    }
    return '';
  }, [activeChat?.messages]);

  const handleSaveUtSettings = useCallback(
    async (
      nextOrPatch: UnspokenThoughtsSettings | Partial<UnspokenThoughtsSettings>,
      replace = false
    ) => {
      setSettings((prev) => {
        const cur = readUtSettings(prev);
        const merged = replace
          ? (nextOrPatch as UnspokenThoughtsSettings)
          : { ...cur, ...nextOrPatch };
        const nextSettings: AppSettings = {
          ...prev,
          extensionSettings: {
            ...(prev.extensionSettings ?? {}),
            [UT_EXT_KEY]: merged,
          },
        };
        void saveSettings(nextSettings);
        return nextSettings;
      });
    },
    []
  );

  const handleSaveUtChatMeta = useCallback(
    async (chatId: string, nextMeta: UnspokenThoughtsChatMeta) => {
      setChats((prev) =>
        prev.map((c) => {
          if (c.id !== chatId) return c;
          const updated: ChatSession = {
            ...c,
            chatMetadata: {
              ...(c.chatMetadata ?? {}),
              [UT_CHAT_META_KEY]: nextMeta,
            },
            updatedAt: Date.now(),
          };
          void saveChat(updated);
          return updated;
        })
      );
    },
    []
  );

  const handleUpdateSingleMessage = useCallback(
    async (chatId: string, updatedMsg: ChatMessage) => {
      setChats((prev) =>
        prev.map((c) => {
          if (c.id !== chatId) return c;
          const nextChat: ChatSession = {
            ...c,
            messages: c.messages.map((m) => (m.id === updatedMsg.id ? updatedMsg : m)),
            updatedAt: Date.now(),
          };
          void saveChat(nextChat);
          return nextChat;
        })
      );
    },
    []
  );

  const handleToggleFavouriteThought = useCallback(
    async (chatId: string, messageId: string) => {
      setChats((prev) =>
        prev.map((c) => {
          if (c.id !== chatId) return c;
          const curMeta = readUtChatMeta(c);
          const exists = curMeta.favourites.includes(messageId);
          const nextMeta: UnspokenThoughtsChatMeta = {
            ...curMeta,
            favourites: exists
              ? curMeta.favourites.filter((id) => id !== messageId)
              : [...curMeta.favourites, messageId],
          };
          const nextChat: ChatSession = {
            ...c,
            chatMetadata: {
              ...(c.chatMetadata ?? {}),
              [UT_CHAT_META_KEY]: nextMeta,
            },
            updatedAt: Date.now(),
          };
          void saveChat(nextChat);
          return nextChat;
        })
      );
    },
    []
  );

  const handleAppendInput = useCallback((text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return false;
    setInput((prev) => {
      if (!prev) return trimmed;
      if (prev.endsWith('\n\n')) return `${prev}${trimmed}`;
      if (prev.endsWith('\n')) return `${prev}\n${trimmed}`;
      return `${prev}\n\n${trimmed}`;
    });
    return true;
  }, []);

  const handleToggleSidebar = () => {
    if (window.innerWidth >= 1024) {
      setDesktopSidebarOpen((v) => !v);
    } else {
      setSidebarOpen((v) => !v);
    }
  };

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

  const syncHostWith = useCallback(
    (overrides?: { activeChat?: ChatSession | null; settings?: AppSettings }) => {
      const targetSettings = overrides?.settings ?? settings;
      const targetChat = overrides?.activeChat !== undefined ? overrides.activeChat : activeChat;
      syncPluginHostState({
        cards,
        activeCard,
        activeChat: targetChat,
        worldbooks,
        settings: targetSettings,
        activeApi,
        callbacks: {
          onCommitChat: async (committedChat, switchActive) => {
            await persistChat(committedChat);
            if (switchActive) {
              setActiveChatId(committedChat.id);
            }
          },
          onCommitSettings: async (extSettings) => {
            setSettings((prev) => {
              const next = {
                ...prev,
                extensionSettings: {
                  ...(prev.extensionSettings ?? {}),
                  ...extSettings,
                },
              };
              void saveSettings(next);
              return next;
            });
          },
          onShowToast: showToast,
          onAppendInput: handleAppendInput,
          onReloadChatView: () => {
            setChats((prev) => [...prev]);
          },
        },
      });
    },
    [cards, activeCard, activeChat, worldbooks, settings, activeApi, persistChat, showToast, handleAppendInput]
  );

  useEffect(() => {
    if (!bootstrapped) return;
    syncHostWith();
    void loadBuiltinPlugins();
  }, [bootstrapped, syncHostWith]);

  const handleImportFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    let lastCard: CharacterCard | null = null;
    const pendingGreetingTasks: GreetingModalTask[] = [];
    for (const file of Array.from(files)) {
      try {
        const card = await parseCharacterFile(file);
        await saveCard(card);
        setCards((prev) => [card, ...prev]);
        lastCard = card;
        setActiveCardId(card.id);

        const greetings = getCardGreetings(card);
        if (greetings.length > 1) {
          pendingGreetingTasks.push({ card, greetings, mode: 'import' });
        } else {
          const session = createSessionForCard(card, 0);
          await saveChat(session);
          setChats((prev) => [session, ...prev]);
          setActiveChatId(session.id);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : `导入 ${file.name} 失败`);
      }
    }
    if (pendingGreetingTasks.length > 0) {
      setGreetingQueue((prev) => [...prev, ...pendingGreetingTasks]);
    }
    if (lastCard) {
      showToast(`已导入「${lastCard.name}」`);
      setSidebarOpen(false);
    }
  };

  const handleNewChat = async (card: CharacterCard) => {
    const greetings = getCardGreetings(card);
    if (greetings.length > 1) {
      setGreetingQueue([{ card, greetings, mode: 'new-chat' }]);
      setSidebarOpen(false);
      return;
    }
    const session = createSessionForCard(card, 0);
    await persistChat(session);
    setActiveCardId(card.id);
    setActiveChatId(session.id);
    setSidebarOpen(false);
  };

  const activeGreetingTask = greetingQueue[0] || null;

  const handleConfirmGreeting = async (selectedIndex: number) => {
    if (!activeGreetingTask) return;
    const session = createSessionForCard(activeGreetingTask.card, selectedIndex);
    await persistChat(session);
    setActiveCardId(activeGreetingTask.card.id);
    setActiveChatId(session.id);
    setGreetingQueue((prev) => prev.slice(1));
  };

  const handleCancelGreeting = async () => {
    if (!activeGreetingTask) return;
    if (activeGreetingTask.mode === 'import') {
      const session = createSessionForCard(activeGreetingTask.card, 0);
      await persistChat(session);
      setActiveCardId(activeGreetingTask.card.id);
      setActiveChatId(session.id);
    }
    setGreetingQueue((prev) => prev.slice(1));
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
      if (!activeApi) {
        showToast('请先点左下角齿轮配置并选择一个大模型接口');
        return;
      }
      const targetIdx = baseChat.messages.findIndex((m) => m.id === targetAssistantMsgId);
      if (targetIdx < 0) return;

      const historyBefore = baseChat.messages.slice(0, targetIdx);
      const prevMvu = getLatestMvuData(historyBefore);
      const chatWbIds = baseChat.attachedWorldbookIds ?? card.attachedWorldbookIds ?? [];
      const extraWbs = worldbooks.filter((w) => chatWbIds.includes(w.id));

      const curUtSettings = readUtSettings(settings);
      const curUtChatMeta = readUtChatMeta(baseChat);
      const thoughtInstruction = buildThoughtInstructionForMainGeneration({
        card,
        preset: activePreset || null,
        userName: settings.userName,
        utSettings: curUtSettings,
        chatMeta: curUtChatMeta,
      });
      const combinedExtensionPrompts = [...getExtensionPrompts()];
      if (thoughtInstruction) {
        combinedExtensionPrompts.push({
          key: 'unspoken_thoughts',
          content: thoughtInstruction,
          depth: 0,
          order: 9500,
          role: 'system',
        });
      }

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
        extensionPrompts: combinedExtensionPrompts,
        thoughtContextRules: {
          stripAiThoughts: !curUtSettings.keepThoughtInContext,
          stripUserThoughts: curUtSettings.hideUserThoughts,
        },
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
            const freshestChat =
              chatsRef.current.find((c) => c.id === baseChat.id) ?? latestChat;
            const latestUtSettings = readUtSettings(settings);
            const finalChat: ChatSession = {
              ...freshestChat,
              updatedAt: Date.now(),
              messages: freshestChat.messages.map((m) => {
                if (m.id !== targetAssistantMsgId) return m;
                const swipes = [...(m.swipes || [''])];
                swipes[m.swipeId] = finalText;
                const rawUpdated: ChatMessage = {
                  ...m,
                  content: finalText,
                  swipes,
                  reasoning: finalReasoning || m.reasoning,
                  mvuData: mvuData ?? prevMvu,
                };
                return processAssistantReplyThought(rawUpdated, latestUtSettings);
              }),
            };
            await persistChat(finalChat);
            syncHostWith({ activeChat: finalChat });
            await stEventSource.emit(ST_EVENT_TYPES.CHARACTER_MESSAGE_RENDERED, targetIdx);
            await stEventSource.emit(ST_EVENT_TYPES.GENERATION_ENDED);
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
    [activeApi, activePreset, settings, worldbooks, globalRegexScripts, persistChat, showToast, syncHostWith]
  );

  const sendMessage = useCallback(
    async (overrideText?: string) => {
      const text = (overrideText ?? input).trim();
      if (!text || !activeCard || streamingMsgId) return;
      if (!activeApi) {
        showToast('当前未选择可用接口，请点击左下角齿轮设置并添加大模型接口');
        return;
      }

      let currentChat = activeChat;
      if (!currentChat) {
        currentChat = createSessionForCard(activeCard);
      }

      if (!overrideText) setInput('');

      const curUt = readUtSettings(settings);
      const curUtMeta = readUtChatMeta(currentChat);
      const handWrittenBlocks = scanThoughtBlocks(text);

      let userMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        name: settings.userName,
        content: text,
        swipes: [text],
        swipeId: 0,
        timestamp: Date.now(),
      };
      if (handWrittenBlocks.length > 0) {
        const mergedThought = handWrittenBlocks.map((b) => b.text).join('\n\n');
        userMsg = saveThoughtVersionOnMessage(userMsg, mergedThought, {
          keepInContext: !curUt.hideUserThoughts && curUt.keepThoughtInContext,
        });
      }

      const chatWithUser: ChatSession = {
        ...currentChat,
        updatedAt: Date.now(),
        messages: [...currentChat.messages, userMsg],
      };

      await persistChat(chatWithUser);
      setActiveChatId(chatWithUser.id);
      syncHostWith({ activeChat: chatWithUser });
      await stEventSource.emit(ST_EVENT_TYPES.MESSAGE_SENT, chatWithUser.messages.length - 1);
      await stEventSource.emit(ST_EVENT_TYPES.USER_MESSAGE_RENDERED, chatWithUser.messages.length - 1);
      setTimeout(() => chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);

      // 我的想法「自动生成」：后台非阻塞为本次玩家发言生成内心独白
      if (
        curUt.userThoughtMode === 'auto' &&
        !curUtMeta.chatOffAll &&
        handWrittenBlocks.length === 0
      ) {
        const userMsgIdx = chatWithUser.messages.length - 1;
        void (async () => {
          try {
            const generated = await generateThoughtForMessage({
              targetIndex: userMsgIdx,
              messages: chatWithUser.messages,
              card: activeCard,
              preset: activePreset || null,
              userName: settings.userName,
              userPersona: settings.userPersona,
              utSettings: curUt,
              chatMeta: curUtMeta,
              activeApi,
              proxyAccessPassword: settings.proxyAccessPassword,
            });
            if (!generated) return;
            const latestSession = chatsRef.current.find((c) => c.id === chatWithUser.id);
            const targetUserMsg = latestSession?.messages.find((m) => m.id === userMsg.id) ?? userMsg;
            const withThought = saveThoughtVersionOnMessage(targetUserMsg, generated, {
              keepInContext: !curUt.hideUserThoughts && curUt.keepThoughtInContext,
            });
            await handleUpdateSingleMessage(chatWithUser.id, withThought);
          } catch (err) {
            console.warn('[UnspokenThoughts] 自动生成玩家想法失败:', err);
          }
        })();
      }

      // 运行生成前拦截器（柏宝书补摘/积压拦截/向量召回）
      const intercepted = await runGenerationInterceptors('normal');
      if (intercepted) {
        return;
      }

      const aiMsgId = crypto.randomUUID();
      const aiMsg: ChatMessage = {
        id: aiMsgId,
        role: 'assistant',
        name: activeCard.name,
        content: '',
        swipes: [''],
        swipeId: 0,
        mvuData: getLatestMvuData(chatWithUser.messages),
        timestamp: Date.now(),
      };

      const nextChat: ChatSession = {
        ...chatWithUser,
        updatedAt: Date.now(),
        messages: [...chatWithUser.messages, aiMsg],
      };

      await persistChat(nextChat);
      syncHostWith({ activeChat: nextChat });
      setTimeout(() => chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);

      await runLlmForChat(nextChat, aiMsgId, activeCard);
    },
    [
      input,
      activeCard,
      activeApi,
      activeChat,
      activePreset,
      streamingMsgId,
      settings,
      persistChat,
      runLlmForChat,
      handleUpdateSingleMessage,
      showToast,
      syncHostWith,
    ]
  );

  const handleRegenerate = async (msgId: string) => {
    if (!activeChat || !activeCard || streamingMsgId) return;
    if (!activeApi) {
      showToast('当前未选择可用接口，请点击左下角齿轮配置大模型接口');
      return;
    }
    syncHostWith({ activeChat });
    const intercepted = await runGenerationInterceptors('regenerate');
    if (intercepted) return;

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
    syncHostWith({ activeChat: nextChat });
    await runLlmForChat(nextChat, msgId, activeCard);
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
    syncHostWith({ activeChat: nextChat });
    await stEventSource.emit(ST_EVENT_TYPES.MESSAGE_EDITED, idx);
  };

  const handleDeleteMessage = async (msgId: string) => {
    if (!activeChat || streamingMsgId) return;
    const nextChat: ChatSession = {
      ...activeChat,
      updatedAt: Date.now(),
      messages: activeChat.messages.filter((m) => m.id !== msgId),
    };
    await persistChat(nextChat);
    syncHostWith({ activeChat: nextChat });
    await stEventSource.emit(ST_EVENT_TYPES.MESSAGE_DELETED);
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

  return (
    <div
      className="flex h-full w-full overflow-hidden bg-[#FAF9F6] text-[#18181B]"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        handleImportFiles(e.dataTransfer.files);
      }}
    >
      {/* 移动端遮罩 */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/25 backdrop-blur-[1px] lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* 左侧边栏：暖纸张中性配色 */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-[#E6E4DE] bg-[#F3F2EE] transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        } ${
          desktopSidebarOpen
            ? 'lg:static lg:w-72 lg:translate-x-0'
            : 'lg:fixed lg:-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-[#E6E4DE] px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#DFDCD3] bg-white text-[#27272A]">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-[#18181B]">Pocket Tavern</h1>
              <p className="text-[10px] text-[#71717A]">私人玩卡空间 · 纯本地</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="rounded-lg p-1 text-[#71717A] hover:bg-[#EAE6DD] lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 导入按钮 */}
        <div className="p-3">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex w-full items-center justify-center rounded-xl border border-dashed border-[#D5D1C8] bg-transparent px-3 py-2.5 text-xs font-medium text-[#27272A] transition hover:border-[#A1A1AA] hover:bg-white/60"
          >
            导入角色卡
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
        <div className="flex-1 space-y-1.5 overflow-y-auto px-2.5 pb-4">
          {cards.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs leading-relaxed text-[#71717A]">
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
                      ? 'border-[#DFDCD3] bg-white shadow-xs'
                      : 'border-transparent hover:bg-[#EAE7E0]/60'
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
                        className="h-10 w-10 shrink-0 rounded-lg border border-[#E4E2DC] object-cover"
                      />
                    ) : (
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#EAE6DD] text-sm font-semibold text-[#18181B]">
                        {card.name.slice(0, 1)}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-[#18181B]">{card.name}</div>
                      <div className="truncate text-[10px] text-[#71717A]">
                        {sessions.length} 个存档 · {card.character_book?.entries.length || 0} 词条
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteCard(card);
                      }}
                      className="rounded p-1 text-[#71717A] hover:bg-rose-50 hover:text-rose-600"
                      title="删除角色"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {selected && (
                    <div className="space-y-1 border-t border-[#ECEAE4] px-2 py-2">
                      <button
                        type="button"
                        onClick={() => handleNewChat(card)}
                        className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium text-[#27272A] hover:bg-[#F3F2EE]"
                      >
                        <MessageSquarePlus className="h-3.5 w-3.5 text-[#52525B]" /> 新建存档对话
                      </button>
                      {sessions.map((s) => (
                        <div
                          key={s.id}
                          onClick={() => {
                            setActiveChatId(s.id);
                            setSidebarOpen(false);
                          }}
                          className={`flex cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-[11px] transition ${
                            activeChat?.id === s.id
                              ? 'border border-[#D5D1C8] bg-[#EAE6DD] font-medium text-[#18181B]'
                              : 'text-[#52525B] hover:bg-[#F3F2EE]'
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
                            className="ml-1 rounded p-0.5 text-[#71717A] hover:text-rose-600"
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

        {/* 左下角：只显示一个小齿轮 */}
        <div className="border-t border-[#E6E4DE] px-3 py-2.5">
          <button
            type="button"
            onClick={() => {
              setSettingsOpen(true);
              setSidebarOpen(false);
            }}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#D5D1C8] bg-transparent text-[#27272A] transition hover:bg-[#EAE6DD]"
            title="接口与备份设置"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </aside>

      {/* 主聊天区：暖纸张背景 */}
      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[#FAF9F6]">
        {/* 顶部栏 */}
        <header className="relative z-10 flex items-center justify-between gap-2 border-b border-[#E6E4DE] bg-[#FAF9F6]/90 px-3 py-2.5 backdrop-blur-sm sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={handleToggleSidebar}
              className="rounded-lg p-1.5 text-[#52525B] transition hover:bg-[#EFECE6] hover:text-[#18181B]"
              title="显示/隐藏侧边栏"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0 truncate text-[15px] font-semibold tracking-tight text-[#18181B]">
              {activeCard ? activeCard.name : 'Pocket Tavern'}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <select
              value={activeApi?.id || ''}
              onChange={(e) => handleQuickApiChange(e.target.value)}
              className="max-w-[140px] sm:max-w-[200px] truncate rounded-xl border border-[#D5D1C8] bg-white px-2.5 py-1.5 text-xs text-[#18181B] focus:border-[#A1A1AA] focus:outline-none"
              title="选择大模型接口"
            >
              {configuredApis.length === 0 ? (
                <option value="">无</option>
              ) : (
                <>
                  {!activeApi && <option value="">无</option>}
                  {configuredApis.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name || '未命名接口'}
                    </option>
                  ))}
                </>
              )}
            </select>

            <button
              type="button"
              onClick={() => setHubOpen(true)}
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#D5D1C8] bg-transparent text-[#27272A] transition hover:bg-[#EFECE6]"
              title="预设 / 世界书 / 正则"
            >
              <Layers className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setPluginsOpen(true)}
              className="flex h-8 items-center gap-1.5 rounded-xl border border-[#D5D1C8] bg-transparent px-2.5 text-xs font-medium text-[#27272A] transition hover:bg-[#EFECE6]"
              title="插件"
            >
              <Puzzle className="h-4 w-4" />
              <span>插件</span>
            </button>
          </div>
        </header>

        {/* 消息流 */}
        <div id="chat" className="relative z-10 flex-1 overflow-y-auto">
          {!activeCard ? (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#E4E2DC] bg-white text-[#52525B]">
                <Bot className="h-7 w-7" />
              </div>
              <h2 className="mb-2 text-lg font-semibold tracking-tight text-[#18181B]">
                把你的角色卡拖进来就能开玩
              </h2>
              <p className="mb-6 max-w-md text-xs leading-relaxed text-[#71717A]">
                点击右上角层叠按钮可切换预设、勾选与修改世界书、管理正则；点击左下角小齿轮配置大模型接口与导出备份。
              </p>
              <div className="flex flex-wrap justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-2 rounded-xl border border-[#D5D1C8] bg-transparent px-4 py-2.5 text-xs font-medium text-[#27272A] transition hover:bg-[#EFECE6]"
                >
                  <ImagePlus className="h-4 w-4 text-[#52525B]" /> 选择 PNG 角色卡
                </button>
                <button
                  type="button"
                  onClick={() => setHubOpen(true)}
                  className="flex items-center gap-2 rounded-xl border border-[#D5D1C8] bg-transparent px-4 py-2.5 text-xs font-medium text-[#27272A] transition hover:bg-[#EFECE6]"
                >
                  <Layers className="h-4 w-4 text-[#52525B]" /> 预设 / 世界书 / 正则
                </button>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl pb-6">
              {(activeChat?.messages || []).map((msg, idx) => (
                <MessageBubble
                  key={msg.id}
                  message={msg}
                  messageIndex={idx}
                  allMessages={activeChat?.messages || []}
                  card={activeCard}
                  preset={activePreset || null}
                  extraRegexScripts={extraDisplayRegexScripts}
                  userName={settings.userName}
                  userPersona={settings.userPersona}
                  chatVariables={activeChat?.chatVariables || {}}
                  globalVariables={settings.globalVariables}
                  utSettings={utSettings}
                  utChatMeta={utChatMeta}
                  activeApi={activeApi}
                  proxyAccessPassword={settings.proxyAccessPassword}
                  isStreaming={streamingMsgId === msg.id}
                  isLatestUserMessage={msg.id === latestUserMsgId}
                  onEdit={handleEditMessage}
                  onDelete={handleDeleteMessage}
                  onRegenerate={msg.role === 'assistant' ? handleRegenerate : undefined}
                  onSandboxAction={handleSandboxAction}
                  onUpdateMessage={(updatedMsg) =>
                    activeChat
                      ? handleUpdateSingleMessage(activeChat.id, updatedMsg)
                      : Promise.resolve()
                  }
                  onToggleFavouriteThought={(messageId) =>
                    activeChat
                      ? handleToggleFavouriteThought(activeChat.id, messageId)
                      : Promise.resolve()
                  }
                  onSaveUtSettings={(patch) => handleSaveUtSettings(patch)}
                  onShowToast={showToast}
                />
              ))}
              <div ref={chatBottomRef} />
            </div>
          )}
        </div>

        {/* 底部输入区 */}
        {activeCard && (
          <div className="relative z-10 px-3 py-3 sm:px-5">
            <div className="tav-composer-shell mx-auto flex max-w-3xl items-end gap-2 p-2">
              <div className="tav-composer flex flex-1 items-end">
                <textarea
                  id="send_textarea"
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
                  className="tav-composer-input max-h-40 min-h-[44px] w-full flex-1 resize-none bg-transparent px-3 py-2 text-sm focus:outline-none"
                />
              </div>
              {streamingMsgId ? (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="tav-composer-stop-icon flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-rose-300 bg-transparent px-3.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
                >
                  <Square className="h-3.5 w-3.5 fill-current" /> 停止
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => sendMessage()}
                  disabled={!input.trim()}
                  className="tav-composer-send-icon flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#D5D1C8] bg-transparent text-[#27272A] transition hover:bg-[#EFECE6] disabled:cursor-not-allowed disabled:opacity-35"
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
        <div className="fixed top-4 right-4 z-50 rounded-xl border border-[#E4E2DC] bg-white px-4 py-2.5 text-xs font-medium text-[#18181B] shadow-lg">
          {toast}
        </div>
      )}

      {/* 左下角齿轮触发的接口与备份设置弹窗 */}
      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onSave={handleSaveSettings}
          onDataRestored={reloadAll}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {/* 右上角层叠按钮触发的统一控制面板（预设 / 世界书 / 正则 / 卡片工具） */}
      {hubOpen && (
        <ControlHubModal
          settings={settings}
          worldbooks={worldbooks}
          globalRegexScripts={globalRegexScripts}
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
          onUpdateLatestMvu={handleUpdateLatestMvu}
          onClose={() => setHubOpen(false)}
        />
      )}

      {/* 右上角插件按钮触发的插件中心 */}
      {pluginsOpen && (
        <PluginsModal
          hasActiveChat={Boolean(activeChat)}
          chat={activeChat}
          settings={settings}
          activeApi={activeApi}
          onOpenInspiration={(tab) => {
            setInspirationTab(tab);
            setInspirationOpen(true);
          }}
          onOpenUnspokenThoughts={(tab) => {
            setUnspokenTab(tab);
            setUnspokenOpen(true);
          }}
          onClose={() => setPluginsOpen(false)}
        />
      )}

      {/* 第二个插件：灵感推演 */}
      {inspirationOpen && (
        <InspirationModal
          initialTab={inspirationTab}
          card={activeCard}
          chat={activeChat}
          preset={activePreset || null}
          worldbooks={worldbooks}
          settings={settings}
          activeApi={activeApi}
          onSaveExtensionSettings={async (nextExt) => {
            setSettings((prev) => {
              const next = {
                ...prev,
                extensionSettings: {
                  ...(prev.extensionSettings ?? {}),
                  ...nextExt,
                },
              };
              void saveSettings(next);
              return next;
            });
          }}
          onSaveChatMetadata={async (chatId, nextMeta) => {
            setChats((prev) =>
              prev.map((c) => {
                if (c.id !== chatId) return c;
                const updated: ChatSession = {
                  ...c,
                  chatMetadata: {
                    ...(c.chatMetadata ?? {}),
                    ...nextMeta,
                  },
                  updatedAt: Date.now(),
                };
                void saveChat(updated);
                return updated;
              })
            );
          }}
          onFillInput={(text) => setInput(text)}
          onSendToChat={async (text) => {
            await sendMessage(text);
          }}
          onShowToast={showToast}
          onClose={() => setInspirationOpen(false)}
        />
      )}

      {/* 第三个插件：未说出口的想法 */}
      {unspokenOpen && (
        <UnspokenThoughtsModal
          initialTab={unspokenTab}
          card={activeCard}
          chat={activeChat}
          preset={activePreset || null}
          settings={settings}
          activeApi={activeApi}
          onSaveUtSettings={async (next) => handleSaveUtSettings(next, true)}
          onSaveUtChatMeta={handleSaveUtChatMeta}
          onUpdateChatMessages={async (chatId, nextMessages, favourites) => {
            setChats((prev) =>
              prev.map((c) => {
                if (c.id !== chatId) return c;
                const curMeta = readUtChatMeta(c);
                const updated: ChatSession = {
                  ...c,
                  messages: nextMessages,
                  chatMetadata: favourites
                    ? {
                        ...(c.chatMetadata ?? {}),
                        [UT_CHAT_META_KEY]: { ...curMeta, favourites },
                      }
                    : c.chatMetadata,
                  updatedAt: Date.now(),
                };
                void saveChat(updated);
                return updated;
              })
            );
          }}
          onShowToast={showToast}
          onClose={() => setUnspokenOpen(false)}
        />
      )}

      {/* 多开场白角色卡导入/新建时的开场白选择弹窗 */}
      {activeGreetingTask && (
        <GreetingPickerModal
          card={activeGreetingTask.card}
          greetings={activeGreetingTask.greetings}
          userName={settings.userName}
          userPersona={settings.userPersona}
          globalVariables={settings.globalVariables}
          extraRegexScripts={extraDisplayRegexScripts}
          mode={activeGreetingTask.mode}
          onConfirm={handleConfirmGreeting}
          onCancel={handleCancelGreeting}
        />
      )}
    </div>
  );
}
