export interface RegexScript {
  id: string;
  scriptName: string;
  findRegex: string;
  replaceString: string;
  trimStrings?: string[];
  placement: number[]; // 1 = user input, 2 = AI output
  disabled: boolean;
  markdownOnly: boolean;
  promptOnly: boolean;
  runOnEdit: boolean;
  substituteRegex?: number;
  minDepth?: number | null;
  maxDepth?: number | null;
}

export interface LorebookEntry {
  id: string | number;
  keys: string[];
  secondary_keys?: string[];
  comment?: string;
  content: string;
  constant?: boolean;
  selective?: boolean;
  insertion_order?: number;
  enabled: boolean;
  position?: string | number; // 'before_char' | 'after_char' | 0..4
  case_sensitive?: boolean;
  match_whole_words?: boolean;
  extensions?: {
    position?: number; // 0=before_char, 1=after_char, 4=at_depth
    depth?: number;
    role?: number; // 0=system, 1=user, 2=assistant
    exclude_recursion?: boolean;
    prevent_recursion?: boolean;
    selectiveLogic?: number;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface Worldbook {
  id: string;
  name: string;
  entries: LorebookEntry[];
  importedAt: number;
  updatedAt: number;
}

export interface TavernHelperScript {
  id?: string;
  name: string;
  content: string;
  enabled: boolean;
  info?: string;
  [key: string]: unknown;
}

export interface CharacterBook {
  name?: string;
  entries: LorebookEntry[];
}

export interface DepthPromptConfig {
  prompt: string;
  depth: number;
  role: 'system' | 'user' | 'assistant';
}

export interface CharacterCard {
  id: string;
  name: string;
  avatarDataUrl: string;
  description: string;
  personality: string;
  scenario: string;
  first_mes: string;
  mes_example: string;
  system_prompt: string;
  post_history_instructions: string;
  creator_notes: string;
  creator?: string;
  character_version?: string;
  tags: string[];
  alternate_greetings: string[];
  character_book?: CharacterBook;
  attachedWorldbookIds?: string[];
  regex_scripts: RegexScript[];
  tavern_helper?: {
    scripts?: TavernHelperScript[];
    variables?: Record<string, unknown>;
    [key: string]: unknown;
  };
  depth_prompt?: DepthPromptConfig;
  rawExtensions?: Record<string, unknown>;
  importedAt: number;
  updatedAt: number;
}

export interface MvuData {
  stat_data: Record<string, unknown>;
  display_data?: Record<string, unknown>;
  delta_data?: Record<string, unknown>;
  initialized_lorebooks?: Record<string, unknown>;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  name?: string;
  content: string;
  swipes: string[];
  swipeId: number;
  reasoning?: string;
  mvuData?: MvuData;
  variables?: Record<string, unknown>;
  timestamp: number;
  isHidden?: boolean;
}

export interface ChatSession {
  id: string;
  cardId: string;
  title: string;
  messages: ChatMessage[];
  chatVariables: Record<string, unknown>;
  attachedWorldbookIds?: string[];
  createdAt: number;
  updatedAt: number;
}

export type ProviderKind =
  | 'gemini-relay-openai'
  | 'gemini-native'
  | 'deepseek-official'
  | 'openai-relay';

export interface ApiProfile {
  id: string;
  name: string;
  providerPreset?: 'custom' | 'deepseek' | 'google-gemini' | 'openai';
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  model: string;
  useProxy: boolean;
  stream: boolean;
  temperature: number;
  topP: number;
  maxTokens: number;
  contextLimit: number;
  geminiDisableSafety: boolean;
}

export interface PresetPromptItem {
  identifier: string;
  name: string;
  enabled: boolean;
  role: 'system' | 'user' | 'assistant';
  content: string;
  marker?: boolean;
  system_prompt?: boolean;
  injection_position?: number; // 0 = relative, 1 = absolute (in-chat depth)
  injection_depth?: number;
  injection_order?: number;
  forbid_overrides?: boolean;
}

export interface PresetProfile {
  id: string;
  name: string;
  systemPrompt: string;
  postHistoryPrompt: string;
  assistantPrefill?: string;
  injectCharFields: boolean;
  // 完整 SillyTavern 对话预设支持
  isSillyTavernPreset?: boolean;
  prompts?: PresetPromptItem[];
  regexScripts?: RegexScript[];
  sampling?: {
    temperature?: number;
    topP?: number;
    maxTokens?: number;
    contextLimit?: number;
  };
  newChatPrompt?: string;
  wiFormat?: string;
  scenarioFormat?: string;
  personalityFormat?: string;
}

export interface TavoThemeBubbleStyle {
  color?: number | null;
  blur?: number;
  radius?: number;
  alignment?: 'left' | 'right' | string;
}

export interface TavoThemeFontStyle {
  fontSize?: number;
  fontWeight?: number;
  color?: number | null;
  toneHighlight?: boolean;
  toneColor?: number | null;
  toneFontStyle?: string;
  quoteHighlight?: boolean;
  quoteColor?: number | null;
  quoteFontStyle?: string;
}

export interface TavoThemeConfig {
  spec?: string;
  name?: string;
  display_mode?: string;
  bubble_display_type?: 'bubble' | 'flat' | string;
  custom_css?: string;
  user_bubble?: TavoThemeBubbleStyle;
  character_bubble?: TavoThemeBubbleStyle;
  user_bubble_font?: TavoThemeFontStyle;
  character_bubble_font?: TavoThemeFontStyle;
  background?: {
    charAvatar?: boolean;
    image?: string | null;
    imageOpacity?: number;
    bottomOverlayColor?: number | null;
    color?: number | null;
  };
  console?: {
    color?: number | null;
    blur?: number;
    radius?: number;
    sendColor?: number | null;
    fontColor?: number | null;
    placeholderColor?: number | null;
  };
  user_avatar?: { avatar?: boolean; radius?: number; name?: boolean };
  character_avatar?: { avatar?: boolean; radius?: number; name?: boolean };
}

export interface AppTheme {
  id: string;
  name: string;
  isBuiltIn?: boolean;
  config: TavoThemeConfig;
  customCss: string;
  backgroundDataUrl?: string;
  coverDataUrl?: string;
  importedAt: number;
}

export interface AppSettings {
  userName: string;
  userPersona: string;
  proxyAccessPassword: string;
  activeApiId: string;
  apiProfiles: ApiProfile[];
  activePresetId: string;
  presets: PresetProfile[];
  activeThemeId?: string;
  globalVariables: Record<string, unknown>;
}

export interface BackupBundle {
  version: number;
  app: 'pocket-tavern';
  exportedAt: number;
  cards: CharacterCard[];
  chats: ChatSession[];
  worldbooks?: Worldbook[];
  regexScripts?: RegexScript[];
  themes?: AppTheme[];
  settings: AppSettings;
}

export interface PromptPreviewMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  source?: string;
}
