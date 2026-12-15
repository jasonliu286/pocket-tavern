import type {
  ApiProfile,
  AppSettings,
  AppTheme,
  BackupBundle,
  CharacterCard,
  ChatSession,
  PresetProfile,
  RegexScript,
  Worldbook,
} from '../types/tavern';

const DB_NAME = 'pocket_tavern_db';
const DB_VERSION = 3;

export const DEFAULT_API_PROFILES: ApiProfile[] = [
  {
    id: 'gemini-relay-openai',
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
  {
    id: 'gemini-native',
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
  {
    id: 'deepseek-official',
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
  {
    id: 'openai-relay',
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
];

export const DEFAULT_PRESETS: PresetProfile[] = [
  {
    id: 'balanced-rp',
    name: '默认沉浸预设（推荐）',
    systemPrompt:
      '你正在进行沉浸式互动小说/角色扮演演绎。请严格遵循角色设定、世界观条目与既定输出格式要求，以生动细腻的叙事推进剧情，不要代替 {{user}} 做决定或发言。如果角色设定或世界书要求在回复末尾输出状态更新标签（如 <updatevariable>、<state_bar> 等），请严格按格式输出，不要遗漏。',
    postHistoryPrompt: '',
    injectCharFields: true,
  },
  {
    id: 'card-native',
    name: '重度卡直通预设（零额外干预）',
    systemPrompt: '',
    postHistoryPrompt: '',
    injectCharFields: true,
  },
];

export function createDefaultSettings(): AppSettings {
  return {
    userName: '旅人',
    userPersona: '',
    proxyAccessPassword: '',
    activeApiId: DEFAULT_API_PROFILES[0].id,
    apiProfiles: DEFAULT_API_PROFILES.map((p) => ({ ...p })),
    activePresetId: DEFAULT_PRESETS[0].id,
    presets: DEFAULT_PRESETS.map((p) => ({ ...p })),
    globalVariables: {},
  };
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('cards')) {
        db.createObjectStore('cards', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('chats')) {
        db.createObjectStore('chats', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('kv')) {
        db.createObjectStore('kv', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('worldbooks')) {
        db.createObjectStore('worldbooks', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('regexScripts')) {
        db.createObjectStore('regexScripts', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('themes')) {
        db.createObjectStore('themes', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = fn(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAllCards(): Promise<CharacterCard[]> {
  const cards = await withStore<CharacterCard[]>('cards', 'readonly', (s) => s.getAll());
  return (cards || []).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveCard(card: CharacterCard): Promise<void> {
  await withStore('cards', 'readwrite', (s) => s.put({ ...card, updatedAt: Date.now() }));
}

export async function deleteCard(cardId: string): Promise<void> {
  await withStore('cards', 'readwrite', (s) => s.delete(cardId));
  const chats = await getAllChats();
  for (const c of chats) {
    if (c.cardId === cardId) {
      await deleteChat(c.id);
    }
  }
}

export async function getAllChats(): Promise<ChatSession[]> {
  const chats = await withStore<ChatSession[]>('chats', 'readonly', (s) => s.getAll());
  return (chats || []).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveChat(chat: ChatSession): Promise<void> {
  await withStore('chats', 'readwrite', (s) => s.put({ ...chat, updatedAt: Date.now() }));
}

export async function deleteChat(chatId: string): Promise<void> {
  await withStore('chats', 'readwrite', (s) => s.delete(chatId));
}

export async function getAllWorldbooks(): Promise<Worldbook[]> {
  const list = await withStore<Worldbook[]>('worldbooks', 'readonly', (s) => s.getAll());
  return (list || []).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveWorldbook(wb: Worldbook): Promise<void> {
  await withStore('worldbooks', 'readwrite', (s) => s.put({ ...wb, updatedAt: Date.now() }));
}

export async function deleteWorldbook(id: string): Promise<void> {
  await withStore('worldbooks', 'readwrite', (s) => s.delete(id));
}

export async function getAllGlobalRegexScripts(): Promise<RegexScript[]> {
  const list = await withStore<RegexScript[]>('regexScripts', 'readonly', (s) => s.getAll());
  return list || [];
}

export async function saveGlobalRegexScript(script: RegexScript): Promise<void> {
  await withStore('regexScripts', 'readwrite', (s) => s.put(script));
}

export async function saveGlobalRegexScriptsBatch(scripts: RegexScript[]): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('regexScripts', 'readwrite');
  const store = tx.objectStore('regexScripts');
  for (const s of scripts) {
    store.put(s);
  }
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteGlobalRegexScript(id: string): Promise<void> {
  await withStore('regexScripts', 'readwrite', (s) => s.delete(id));
}

export async function getAllThemes(): Promise<AppTheme[]> {
  const list = await withStore<AppTheme[]>('themes', 'readonly', (s) => s.getAll());
  return (list || []).sort((a, b) => b.importedAt - a.importedAt);
}

export async function saveTheme(theme: AppTheme): Promise<void> {
  await withStore('themes', 'readwrite', (s) => s.put(theme));
}

export async function deleteTheme(id: string): Promise<void> {
  await withStore('themes', 'readwrite', (s) => s.delete(id));
}

export async function loadSettings(): Promise<AppSettings> {
  const row = await withStore<{ key: string; value: AppSettings } | undefined>(
    'kv',
    'readonly',
    (s) => s.get('settings')
  );
  if (!row?.value) return createDefaultSettings();
  const defaults = createDefaultSettings();
  return {
    ...defaults,
    ...row.value,
    apiProfiles: row.value.apiProfiles?.length ? row.value.apiProfiles : defaults.apiProfiles,
    presets: row.value.presets?.length ? row.value.presets : defaults.presets,
  };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await withStore('kv', 'readwrite', (s) => s.put({ key: 'settings', value: settings }));
}

export async function exportFullBackup(): Promise<BackupBundle> {
  const [cards, chats, worldbooks, regexScripts, themes, settings] = await Promise.all([
    getAllCards(),
    getAllChats(),
    getAllWorldbooks(),
    getAllGlobalRegexScripts(),
    getAllThemes(),
    loadSettings(),
  ]);
  return {
    version: 3,
    app: 'pocket-tavern',
    exportedAt: Date.now(),
    cards,
    chats,
    worldbooks,
    regexScripts,
    themes,
    settings,
  };
}

export async function importFullBackup(
  bundle: BackupBundle,
  mode: 'merge' | 'replace' = 'merge'
): Promise<{ cardsCount: number; chatsCount: number; worldbooksCount: number; regexCount: number }> {
  if (!bundle || bundle.app !== 'pocket-tavern' || !Array.isArray(bundle.cards)) {
    throw new Error('备份文件格式不正确，无法导入');
  }
  const db = await openDb();
  const tx = db.transaction(['cards', 'chats', 'worldbooks', 'regexScripts', 'themes', 'kv'], 'readwrite');
  const cardStore = tx.objectStore('cards');
  const chatStore = tx.objectStore('chats');
  const wbStore = tx.objectStore('worldbooks');
  const rxStore = tx.objectStore('regexScripts');
  const thStore = tx.objectStore('themes');
  const kvStore = tx.objectStore('kv');

  if (mode === 'replace') {
    cardStore.clear();
    chatStore.clear();
    wbStore.clear();
    rxStore.clear();
    thStore.clear();
  }

  for (const card of bundle.cards) {
    cardStore.put(card);
  }
  for (const chat of bundle.chats || []) {
    chatStore.put(chat);
  }
  for (const wb of bundle.worldbooks || []) {
    wbStore.put(wb);
  }
  for (const rx of bundle.regexScripts || []) {
    rxStore.put(rx);
  }
  for (const th of bundle.themes || []) {
    thStore.put(th);
  }
  if (bundle.settings) {
    kvStore.put({ key: 'settings', value: bundle.settings });
  }

  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return {
    cardsCount: bundle.cards.length,
    chatsCount: (bundle.chats || []).length,
    worldbooksCount: (bundle.worldbooks || []).length,
    regexCount: (bundle.regexScripts || []).length,
  };
}
