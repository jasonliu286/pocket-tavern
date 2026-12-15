import type {
  ApiProfile,
  AppSettings,
  CharacterCard,
  ChatMessage,
  ChatSession,
  PresetProfile,
} from '../types/tavern';
import { streamChatCompletion } from './llmClient';

export const UT_EXT_KEY = 'pt_unspoken_thoughts';
export const UT_CHAT_META_KEY = 'pt_unspoken_thoughts';
export const UT_MSG_EXTRA_KEY = 'ut_thought';

export type ProfileTargetType = 'Character' | 'Narrator' | 'Multi';
export type UserThoughtMode = 'button' | 'auto' | 'off';

export interface AngleState {
  on: boolean;
  f: 'often' | 'rare';
}

export interface CustomAngle {
  id: string;
  n: string;
  d: string;
  on: boolean;
  f: 'often' | 'rare';
  kind: 'Character' | 'Narrator';
}

export interface MultiMember {
  n: string;
  v: string;
}

export interface ThoughtBuildConfig {
  type: ProfileTargetType;
  pov: 'first' | 'third';
  maxNpc: number;
  includeRoster: boolean;
  skipNamed: boolean;
  namedChars: string[];
  members: MultiMember[];
  multiWho: 'active' | 'present';
  maxChars: number;
  multiNpcs: boolean;
  wmin: number;
  wmax: number;
  shape: 'fragments' | 'sentences' | 'mixed';
  flow: 'oneline' | 'looping' | 'calm';
  voices: string[];
  customVoices: string[];
  narrVoices: string[];
  customNarrVoices: string[];
  voiceNotes: string;
  angles: Record<string, AngleState>;
  customAngles: CustomAngle[];
  rules: Record<string, boolean>;
  exCount: number;
  examples: string[];
  narrExamples: string[];
}

export interface ThoughtProfile {
  enabled: boolean;
  mode: 'build' | 'default';
  prompt: string;
  build: ThoughtBuildConfig;
  versions: string[];
  appliedIdx: number;
}

export interface UnspokenThoughtsSettings {
  autoInstructions: boolean;
  keepThoughtInContext: boolean;
  hideDisplayTags: boolean;
  defaultThoughtPrompt: string;
  profilesOn: boolean;
  globalProfiles: Record<string, ThoughtProfile>;
  userThoughtMode: UserThoughtMode;
  userThoughtPrompt: string;
  userPerPersonaOn: boolean;
  userPersonaPrompts: Record<string, string>;
  hideUserThoughts: boolean;
  customRerollHints: string[];
}

export interface UnspokenThoughtsChatMeta {
  chatOffAll: boolean;
  chatOffChars: Record<string, boolean>;
  chatProfiles: Record<string, ThoughtProfile>;
  favourites: string[];
}

export interface MessageThoughtVersionEntry {
  history: string[];
  activeIndex: number;
}

export interface MessageThoughtData {
  versions: Record<string, MessageThoughtVersionEntry>;
  activeFp?: string;
}

/* ============ Build 预设词表 ============ */

export const UT_DEFAULT_PROMPT =
  '为 {{char}} 写 1-3 行未说出口的内心独白。想法必须符合 {{char}} 的性格与情绪，并以第一人称“我”的视角呈现。';

export const UT_DEFAULT_USER_PROMPT =
  '为 {{user}} 写 1-2 行此刻未说出口的真实内心独白，贴合 {{user}} 的人设与刚刚说出的话，使用第一人称“我”。';

export const UT_QUICK_REROLL_HINTS = [
  '更愤怒',
  '更温柔',
  '更多渴望',
  '更有趣',
  '更简短',
  '更脆弱',
];

export const UT_CHAR_VOICES: Array<{ id: string; n: string; d: string; en: string }> = [
  { id: 'warm', n: '温暖', d: '柔和真诚、带着善意', en: 'warm and genuine' },
  { id: 'cold', n: '冷淡', d: '克制疏离、保持距离', en: 'cold and detached' },
  { id: 'gentle', n: '温柔', d: '体贴轻柔、顾及他人', en: 'gentle and considerate' },
  { id: 'blunt', n: '直率', d: '直言不讳、干脆利落', en: 'blunt and direct' },
  { id: 'sarcastic', n: '讽刺', d: '带刺反话、暗自吐槽', en: 'sarcastic and biting' },
  { id: 'dryhumor', n: '冷幽默', d: '一本正经地荒诞吐槽', en: 'dry, deadpan humor' },
  { id: 'playful', n: '俏皮', d: '轻快戏谑、带点玩心', en: 'playful and teasing' },
  { id: 'anxious', n: '焦虑', d: '紧绷不安、反复盘算', en: 'anxious and overthinking' },
  { id: 'cautious', n: '谨慎', d: '处处提防、反复确认', en: 'cautious and guarded' },
  { id: 'confident', n: '自信', d: '笃定从容、掌控感强', en: 'confident and self-assured' },
  { id: 'bitter', n: '苦涩', d: '压着委屈、自嘲酸楚', en: 'bitter and resentful' },
  { id: 'tender', n: '柔软深情', d: '心底发软、藏不住在意', en: 'tender and deeply fond' },
  { id: 'poetic', n: '诗意', d: '带有克制的意象与余韵', en: 'subtle poetic imagery' },
  { id: 'impulsive', n: '冲动', d: '念头横冲直撞、当下就想做', en: 'impulsive and unfiltered' },
  { id: 'selfaware', n: '有自知之明', d: '看穿自己的虚伪与矛盾', en: 'sharply self-aware' },
  { id: 'crude', n: '粗俗直白', d: '带口癖或粗口、毫不修饰', en: 'crude and unpolished' },
];

export const UT_NARR_VOICES: Array<{ id: string; n: string; d: string; en: string }> = [
  { id: 'eachown', n: '各有各的', d: '每个配角按自身身份思考', en: 'each NPC sounds like themselves' },
  { id: 'everyday', n: '日常烟火', d: '琐碎接地气的小念头', en: 'everyday and grounded' },
  { id: 'nosy', n: '好管闲事', d: '忍不住悄悄打量多想', en: 'nosy and curious' },
  { id: 'gossipy', n: '爱八卦', d: '脑补背后八卦、回头想传话', en: 'gossipy' },
  { id: 'weary', n: '疲惫打工人', d: '只想赶紧下班少惹麻烦', en: 'weary and overworked' },
  { id: 'dry', n: '冷淡旁观', d: '事不关己、冷静看戏', en: 'dry bystander' },
  { id: 'comic', n: '搞笑担当', d: '精准吐槽现场尴尬场面', en: 'comic relief' },
  { id: 'ominous', n: '不祥预感', d: '隐隐觉得要出事', en: 'ominous foreboding' },
];

export const UT_CHAR_ANGLES: Array<{
  id: string;
  n: string;
  d: string;
  defaultOn: boolean;
  defaultFreq: 'often' | 'rare';
  en: string;
}> = [
  { id: 'observation', n: '观察细节', d: '对刚注意到的细节做出反应', defaultOn: true, defaultFreq: 'often', en: 'Observation (reacting to a fresh detail just noticed)' },
  { id: 'reading', n: '解读对方', d: '解读对方的言行或微表情，有时会误读', defaultOn: true, defaultFreq: 'often', en: 'Reading_{{user}} (interpreting words/expressions, sometimes misreading)' },
  { id: 'gut', n: '直觉反应', d: '对刚发生的事的即时、未过滤反应', defaultOn: true, defaultFreq: 'often', en: 'Gut_Reaction (immediate unfiltered impulse to this beat)' },
  { id: 'feeling', n: '隐藏情绪', d: '感受到却不肯表露的情绪', defaultOn: true, defaultFreq: 'often', en: 'Hidden_Feeling (emotion felt but masked)' },
  { id: 'want', n: '此刻想求', d: '此刻真正在意或想从对方得到的', defaultOn: true, defaultFreq: 'often', en: 'Desire (what they actually want right now)' },
  { id: 'nextmove', n: '下一步打算', d: '心里盘算接下来要试探或做什么', defaultOn: true, defaultFreq: 'often', en: 'Next_Move (what they plan to test or do next)' },
  { id: 'memory', n: '触发回忆', d: '这一幕突然勾起的过去片段', defaultOn: true, defaultFreq: 'often', en: 'Memory (a past fragment triggered by this moment)' },
  { id: 'secret', n: '隐瞒秘密', d: '正在极力瞒着对方、怕露馅的事', defaultOn: true, defaultFreq: 'rare', en: 'Secret (something hidden from {{user}})' },
  { id: 'fear', n: '隐忧恐惧', d: '担心接下来失控或失去什么', defaultOn: true, defaultFreq: 'rare', en: 'Fear (what they fear might happen next)' },
  { id: 'doubt', n: '自我怀疑', d: '对自己刚才说出口的话反复犹豫', defaultOn: false, defaultFreq: 'often', en: 'Doubt (second-guessing their own last action)' },
  { id: 'body', n: '身体本能', d: '压抑住的触碰、退缩或生理小动作', defaultOn: false, defaultFreq: 'often', en: 'Physical_Tell (suppressed physical impulse)' },
  { id: 'tactics', n: '局势权衡', d: '距离、出口、筹码或威胁评估', defaultOn: false, defaultFreq: 'often', en: 'Tactics (assessing leverage, exits, threats)' },
  { id: 'jealousy', n: '嫉妒在意', d: '因为一个名字、目光或比较而酸意暗涌', defaultOn: false, defaultFreq: 'rare', en: 'Jealousy (a sting over a name or attention)' },
  { id: 'lie', n: '口是心非', d: '刚说出的话与真实想法之间的落差', defaultOn: false, defaultFreq: 'often', en: 'Lie (contrast between spoken words and truth)' },
  { id: 'guilt', n: '愧疚亏欠', d: '暗自觉得对不起或不该这样', defaultOn: false, defaultFreq: 'often', en: 'Guilt (hidden remorse or debt)' },
  { id: 'suspicion', n: '暗自起疑', d: '觉得哪里不对劲、在试探真假', defaultOn: false, defaultFreq: 'often', en: 'Suspicion (sensing something off)' },
];

export const UT_NARR_ANGLES: Array<{
  id: string;
  n: string;
  d: string;
  defaultOn: boolean;
  defaultFreq: 'often' | 'rare';
  en: string;
}> = [
  { id: 'watching', n: '暗中旁观', d: 'NPC 对主要角色互动的看法', defaultOn: true, defaultFreq: 'often', en: 'Watching (NPC reaction to main characters)' },
  { id: 'nobusiness', n: '不关我事', d: '刻意移开视线、少惹麻烦', defaultOn: true, defaultFreq: 'often', en: 'Not_My_Business (deliberately looking away)' },
  { id: 'gossip', n: '事后八卦', d: '心里记下一笔准备回头和别人说', defaultOn: true, defaultFreq: 'often', en: 'Gossip (what they will tell others later)' },
  { id: 'ownlife', n: '自身琐事', d: '眼前与此无关的个人烦恼', defaultOn: true, defaultFreq: 'often', en: 'Own_Life (unrelated personal worry)' },
  { id: 'judging', n: '暗暗评判', d: '在心里给主角的行为打分或吐槽', defaultOn: true, defaultFreq: 'often', en: 'Judging (quietly judging the scene)' },
  { id: 'busy', n: '手头正忙', d: '只顾着手里活计或赶时间', defaultOn: true, defaultFreq: 'often', en: 'Busy (focused on their own task)' },
  { id: 'recognition', n: '似曾相识', d: '觉得面前的人或物件有点眼熟', defaultOn: true, defaultFreq: 'rare', en: 'Recognition (recognizing someone or something)' },
  { id: 'worried', n: '暗自担心', d: '为现场某人捏一把汗', defaultOn: false, defaultFreq: 'rare', en: 'Worried (concern for someone present)' },
];

export const UT_RULES: Array<{ id: string; n: string; d: string; en: string }> = [
  { id: 'anchor', n: '紧扣本轮', d: '必须对本条回复中刚发生的事做出反应，但不复述剧情。', en: 'Scene_Anchor: React directly to THIS turn without retelling it.' },
  { id: 'layer', n: '补充正文（不抢戏）', d: '情绪和动作仍留在正文里，心声只补充没说出口的部分。', en: 'Prose_Layer: Keep feelings in prose; thought adds only what goes unsaid.' },
  { id: 'norep', n: '防重复轮换', d: '参考最近 4-6 条想法，不连续用同一个角度或相似句式。', en: 'Anti_Repetition: Avoid repeating angles or phrasing from recent 4-6 thoughts.' },
  { id: 'truth', n: '真心泄露', d: '允许在关键时刻承认绝不会说出口的真实念头。', en: 'Unfiltered_Truth: Allow admitting truths never spoken aloud.' },
  { id: 'know', n: '认知边界', d: '只知道亲眼所见之事，从不读心，只会猜测。', en: 'Knowledge_Limit: Know only what is witnessed; never mind-read {{user}}.' },
  { id: 'notuser', n: '不总围绕用户', d: '想法也可以只关注处境、任务或自身，不必强行恋爱脑。', en: 'Not_Always_User: Thoughts may focus on the situation, not only {{user}}.' },
  { id: 'privacy', n: '尊重私密', d: '不提及或猜测 {{user}} 未被看见的动作和私密想法。', en: 'Privacy: Never reference {{user}} unwitnessed actions or private thoughts.' },
  { id: 'purple', n: '不堆砌辞藻', d: '保持自然朴素的内心声音，避免空洞华丽的书面语。', en: 'Plain_Voice: Keep phrasing natural and unembellished, never purple prose.' },
  { id: 'mature', n: '成人坦率模式', d: '角色均为成年人，不刻意淡化或回避欲望、愤怒与直白情绪。', en: 'Mature_Direct: Adult characters express raw desire, anger, or blunt impulses without sanitization.' },
];

export const UT_BUILTIN_TEMPLATES = `【模板一：单角色 / 无旁白群聊】
<thought_prompt>
Rule = End_every_response_WITH_<thought></thought>
Length = 15-35_words (No_exceptions)
Content = {{char}}_ONLY
Focus = Internal_unheard_POV (secrets/lies/desires)
Scene_Anchor = MUST_react_to_something_that_just_happened_in_THIS_turn
Angle_Pool = [Secret, Lie, Fear, Desire, Doubt, Physical_tell]
Angle_Rotation = Do_NOT_use_the_same_angle_two_turns_in_a_row
Thought_Leak_Ban = NEVER_reference_{{user}}_private_thoughts
Style = [Broken_fragments, Natural_inner_voice, First_person_I]
</thought_prompt>

【模板二：含旁白卡的群聊（请把 ABC 替换为主要角色名）】
<thought_prompt>
Rule = End_every_response_WITH_<thought></thought>
IF_Active_Card_Narrator:
    Target = Active_incidental/unnamed_NPCs_ONLY (max_2)
    Banned_Targets = NEVER_think_for_{{user}}_or_any_named_card_character (ABC)
    Format = **[NPC名]:** 第一人称内心想法
IF_Active_Card_ABC:
    Content = ABC_ONLY (internal_unheard_POV)
    Scene_Anchor = MUST_react_to_THIS_turn
</thought_prompt>`;

/* ============ 默认值工厂 ============ */

export function createDefaultBuildConfig(): ThoughtBuildConfig {
  const angles: Record<string, AngleState> = {};
  for (const a of UT_CHAR_ANGLES) angles[a.id] = { on: a.defaultOn, f: a.defaultFreq };
  for (const a of UT_NARR_ANGLES) angles[a.id] = { on: a.defaultOn, f: a.defaultFreq };

  const rules: Record<string, boolean> = {};
  for (const r of UT_RULES) rules[r.id] = r.id !== 'mature';

  return {
    type: 'Character',
    pov: 'first',
    maxNpc: 2,
    includeRoster: true,
    skipNamed: true,
    namedChars: [],
    members: [],
    multiWho: 'active',
    maxChars: 2,
    multiNpcs: false,
    wmin: 15,
    wmax: 35,
    shape: 'fragments',
    flow: 'looping',
    voices: [],
    customVoices: [],
    narrVoices: [],
    customNarrVoices: [],
    voiceNotes: '',
    angles,
    customAngles: [],
    rules,
    exCount: 3,
    examples: ['本该说点什么的。现在太晚了。点点头就好。', '一扇门，两扇窗。好。呼吸。'],
    narrExamples: ['**酒保：**看得太仔细了。不关我的事。继续倒酒。'],
  };
}

export function createDefaultThoughtProfile(): ThoughtProfile {
  return {
    enabled: true,
    mode: 'build',
    prompt: '',
    build: createDefaultBuildConfig(),
    versions: [],
    appliedIdx: -1,
  };
}

export function createDefaultUtSettings(): UnspokenThoughtsSettings {
  return {
    autoInstructions: true,
    keepThoughtInContext: false,
    hideDisplayTags: true,
    defaultThoughtPrompt: UT_DEFAULT_PROMPT,
    profilesOn: true,
    globalProfiles: {},
    userThoughtMode: 'button',
    userThoughtPrompt: UT_DEFAULT_USER_PROMPT,
    userPerPersonaOn: false,
    userPersonaPrompts: {},
    hideUserThoughts: true,
    customRerollHints: [],
  };
}

export function readUtSettings(appSettings: AppSettings): UnspokenThoughtsSettings {
  const base = createDefaultUtSettings();
  const raw = appSettings.extensionSettings?.[UT_EXT_KEY];
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  return {
    autoInstructions: r.autoInstructions !== false,
    keepThoughtInContext: r.keepThoughtInContext === true,
    hideDisplayTags: r.hideDisplayTags !== false,
    defaultThoughtPrompt:
      typeof r.defaultThoughtPrompt === 'string' && r.defaultThoughtPrompt.trim()
        ? r.defaultThoughtPrompt
        : base.defaultThoughtPrompt,
    profilesOn: r.profilesOn !== false,
    globalProfiles:
      r.globalProfiles && typeof r.globalProfiles === 'object'
        ? (r.globalProfiles as Record<string, ThoughtProfile>)
        : {},
    userThoughtMode:
      r.userThoughtMode === 'auto' || r.userThoughtMode === 'off' ? r.userThoughtMode : 'button',
    userThoughtPrompt:
      typeof r.userThoughtPrompt === 'string' && r.userThoughtPrompt.trim()
        ? r.userThoughtPrompt
        : base.userThoughtPrompt,
    userPerPersonaOn: r.userPerPersonaOn === true,
    userPersonaPrompts:
      r.userPersonaPrompts && typeof r.userPersonaPrompts === 'object'
        ? (r.userPersonaPrompts as Record<string, string>)
        : {},
    hideUserThoughts: r.hideUserThoughts !== false,
    customRerollHints: Array.isArray(r.customRerollHints)
      ? (r.customRerollHints as string[]).filter((x) => typeof x === 'string' && x.trim())
      : [],
  };
}

export function readUtChatMeta(chat: ChatSession | null): UnspokenThoughtsChatMeta {
  const base: UnspokenThoughtsChatMeta = {
    chatOffAll: false,
    chatOffChars: {},
    chatProfiles: {},
    favourites: [],
  };
  const raw = chat?.chatMetadata?.[UT_CHAT_META_KEY];
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  return {
    chatOffAll: r.chatOffAll === true,
    chatOffChars:
      r.chatOffChars && typeof r.chatOffChars === 'object'
        ? (r.chatOffChars as Record<string, boolean>)
        : {},
    chatProfiles:
      r.chatProfiles && typeof r.chatProfiles === 'object'
        ? (r.chatProfiles as Record<string, ThoughtProfile>)
        : {},
    favourites: Array.isArray(r.favourites)
      ? (r.favourites as string[]).filter((x) => typeof x === 'string')
      : [],
  };
}

/* ============ <thought> 标签扫描、清洗与指纹 ============ */

export interface ThoughtBlockSpan {
  start: number;
  end: number;
  text: string;
  cut: boolean;
}

export function scanThoughtBlocks(content: string): ThoughtBlockSpan[] {
  const raw = String(content || '');
  const blocks: ThoughtBlockSpan[] = [];
  const re = /<\/?thought>/gi;
  let depth = 0;
  let start = 0;
  let bodyStart = 0;
  let token: RegExpExecArray | null;
  while ((token = re.exec(raw))) {
    if (token[0][1] !== '/') {
      if (depth++ === 0) {
        start = token.index;
        bodyStart = re.lastIndex;
      }
    } else if (depth && --depth === 0) {
      blocks.push({
        start,
        end: re.lastIndex,
        text: raw.slice(bodyStart, token.index),
        cut: false,
      });
    }
  }
  if (depth) {
    blocks.push({ start, end: raw.length, text: raw.slice(bodyStart), cut: true });
  }
  return blocks;
}

export function stripThoughtTags(text: string): string {
  const raw = String(text || '');
  const blocks = scanThoughtBlocks(raw);
  if (!blocks.length) return raw;
  let result = '';
  let offset = 0;
  for (const b of blocks) {
    result += raw.slice(offset, b.start);
    offset = b.end;
  }
  return (result + raw.slice(offset)).replace(/\n{3,}/g, '\n\n').trim();
}

export function cleanThoughtText(text: string): string {
  return String(text || '')
    .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
    .replace(/<summary[\s\S]*?<\/summary>/gi, '')
    .replace(/<\/?(?:details|summary|br)\s*\/?>/gi, '\n')
    .replace(/<\/?thought>/gi, '')
    .replace(/```[a-z]*\n?|```/gi, '')
    .replace(/<b>([\s\S]*?)<\/b>/gi, '**$1**')
    .trim();
}

export function extractThoughtFromRaw(rawText: string): string {
  const blocks = scanThoughtBlocks(rawText);
  if (blocks.length > 0) {
    return cleanThoughtText(blocks.map((b) => b.text).join('\n'));
  }
  return cleanThoughtText(rawText);
}

export function thoughtFingerprint(content: string): string {
  const text = stripThoughtTags(content).replace(/\s+/g, ' ').trim();
  let h = 5381;
  for (let i = 0; i < text.length; i++) {
    h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  }
  return `${h.toString(36)}_${text.length}`;
}

export function readMessageThoughtData(msg: ChatMessage | undefined): MessageThoughtData {
  const raw = msg?.extra?.[UT_MSG_EXTRA_KEY];
  if (!raw || typeof raw !== 'object') return { versions: {} };
  const r = raw as Record<string, unknown>;
  const versions: Record<string, MessageThoughtVersionEntry> = {};
  if (r.versions && typeof r.versions === 'object') {
    for (const [fp, entry] of Object.entries(r.versions as Record<string, unknown>)) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      const history = Array.isArray(e.history)
        ? e.history.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(-5)
        : [];
      if (history.length > 0) {
        const activeIndex =
          typeof e.activeIndex === 'number'
            ? Math.max(0, Math.min(history.length - 1, e.activeIndex))
            : history.length - 1;
        versions[fp] = { history, activeIndex };
      }
    }
  }
  return {
    versions,
    activeFp: typeof r.activeFp === 'string' ? r.activeFp : undefined,
  };
}

export function getActiveMessageThought(msg: ChatMessage | undefined): {
  history: string[];
  activeIndex: number;
  current: string;
  fp: string;
} {
  if (!msg) return { history: [], activeIndex: -1, current: '', fp: '' };
  const activeText =
    Array.isArray(msg.swipes) && msg.swipes.length > 0
      ? (msg.swipes[msg.swipeId] ?? msg.content ?? '')
      : (msg.content ?? '');
  const fp = thoughtFingerprint(activeText);
  const data = readMessageThoughtData(msg);
  const entry = data.versions[fp];
  if (entry && entry.history.length > 0) {
    return {
      history: entry.history,
      activeIndex: entry.activeIndex,
      current: entry.history[entry.activeIndex] ?? '',
      fp,
    };
  }
  // 如果消息正文中直接带着 <thought> 标签（比如用户手写或导入的旧消息）
  const blocks = scanThoughtBlocks(activeText);
  if (blocks.length > 0) {
    const t = cleanThoughtText(blocks.map((b) => b.text).join('\n'));
    if (t) {
      return { history: [t], activeIndex: 0, current: t, fp };
    }
  }
  return { history: [], activeIndex: -1, current: '', fp };
}

export function saveThoughtVersionOnMessage(
  msg: ChatMessage,
  thoughtText: string,
  opts: { keepInContext: boolean; replaceCurrentIndex?: number }
): ChatMessage {
  const activeText =
    Array.isArray(msg.swipes) && msg.swipes.length > 0
      ? (msg.swipes[msg.swipeId] ?? msg.content ?? '')
      : (msg.content ?? '');
  const fp = thoughtFingerprint(activeText);
  const data = readMessageThoughtData(msg);
  const prevEntry = data.versions[fp] ?? { history: [], activeIndex: -1 };
  const clean = cleanThoughtText(thoughtText);

  let nextHistory: string[];
  let nextIdx: number;

  if (
    typeof opts.replaceCurrentIndex === 'number' &&
    opts.replaceCurrentIndex >= 0 &&
    opts.replaceCurrentIndex < prevEntry.history.length
  ) {
    nextHistory = [...prevEntry.history];
    nextHistory[opts.replaceCurrentIndex] = clean;
    nextIdx = opts.replaceCurrentIndex;
  } else {
    nextHistory = prevEntry.history.filter((x) => x !== clean).concat(clean).slice(-5);
    nextIdx = nextHistory.length - 1;
  }

  const nextVersions = { ...data.versions, [fp]: { history: nextHistory, activeIndex: nextIdx } };
  const keys = Object.keys(nextVersions);
  while (keys.length > 20) {
    const oldest = keys.shift();
    if (oldest) delete nextVersions[oldest];
  }

  const bodyClean = stripThoughtTags(activeText);
  const syncedText = opts.keepInContext ? `${bodyClean}\n\n<thought>${clean}</thought>`.trim() : bodyClean;
  const swipes = Array.isArray(msg.swipes) && msg.swipes.length > 0 ? [...msg.swipes] : [activeText];
  const sIdx = Math.min(Math.max(0, msg.swipeId || 0), swipes.length - 1);
  swipes[sIdx] = syncedText;

  return {
    ...msg,
    content: syncedText,
    swipes,
    extra: {
      ...(msg.extra ?? {}),
      [UT_MSG_EXTRA_KEY]: { versions: nextVersions, activeFp: fp },
    },
  };
}

export function switchThoughtVersionOnMessage(
  msg: ChatMessage,
  nextIndex: number,
  keepInContext: boolean
): ChatMessage {
  const activeText =
    Array.isArray(msg.swipes) && msg.swipes.length > 0
      ? (msg.swipes[msg.swipeId] ?? msg.content ?? '')
      : (msg.content ?? '');
  const fp = thoughtFingerprint(activeText);
  const data = readMessageThoughtData(msg);
  const entry = data.versions[fp];
  if (!entry || !entry.history.length) return msg;
  const clamped = Math.max(0, Math.min(entry.history.length - 1, nextIndex));
  const chosen = entry.history[clamped] ?? '';

  const bodyClean = stripThoughtTags(activeText);
  const syncedText = keepInContext && chosen ? `${bodyClean}\n\n<thought>${chosen}</thought>`.trim() : bodyClean;
  const swipes = Array.isArray(msg.swipes) && msg.swipes.length > 0 ? [...msg.swipes] : [activeText];
  const sIdx = Math.min(Math.max(0, msg.swipeId || 0), swipes.length - 1);
  swipes[sIdx] = syncedText;

  return {
    ...msg,
    content: syncedText,
    swipes,
    extra: {
      ...(msg.extra ?? {}),
      [UT_MSG_EXTRA_KEY]: {
        versions: { ...data.versions, [fp]: { history: entry.history, activeIndex: clamped } },
        activeFp: fp,
      },
    },
  };
}

export function deleteThoughtVersionOnMessage(
  msg: ChatMessage,
  deleteAllVersions = false
): ChatMessage {
  const activeText =
    Array.isArray(msg.swipes) && msg.swipes.length > 0
      ? (msg.swipes[msg.swipeId] ?? msg.content ?? '')
      : (msg.content ?? '');
  const fp = thoughtFingerprint(activeText);
  const data = readMessageThoughtData(msg);
  const entry = data.versions[fp];

  const nextVersions = { ...data.versions };
  if (deleteAllVersions || !entry || entry.history.length <= 1) {
    delete nextVersions[fp];
  } else {
    const nextHist = entry.history.filter((_, i) => i !== entry.activeIndex);
    nextVersions[fp] = {
      history: nextHist,
      activeIndex: Math.max(0, Math.min(nextHist.length - 1, entry.activeIndex)),
    };
  }

  const bodyClean = stripThoughtTags(activeText);
  const remain = nextVersions[fp]?.history[nextVersions[fp]?.activeIndex];
  const swipes = Array.isArray(msg.swipes) && msg.swipes.length > 0 ? [...msg.swipes] : [activeText];
  const sIdx = Math.min(Math.max(0, msg.swipeId || 0), swipes.length - 1);
  // 删除当前版本后把裸标签从正文也清掉（或若保留上下文且还有剩余版本则不强写，默认清掉当前版本残留）
  swipes[sIdx] = remain ? bodyClean : bodyClean;

  return {
    ...msg,
    content: bodyClean,
    swipes,
    extra: {
      ...(msg.extra ?? {}),
      [UT_MSG_EXTRA_KEY]: { versions: nextVersions, activeFp: fp },
    },
  };
}

/** 从 AI 刚生成的回复中提取并归档 <thought> */
export function processAssistantReplyThought(
  msg: ChatMessage,
  utSettings: UnspokenThoughtsSettings
): ChatMessage {
  const activeText =
    Array.isArray(msg.swipes) && msg.swipes.length > 0
      ? (msg.swipes[msg.swipeId] ?? msg.content ?? '')
      : (msg.content ?? '');
  const blocks = scanThoughtBlocks(activeText);
  if (!blocks.length) return msg;
  const thought = cleanThoughtText(blocks.map((b) => b.text).join('\n'));
  if (!thought) {
    const stripped = stripThoughtTags(activeText);
    const swipes = [...(msg.swipes || [activeText])];
    swipes[msg.swipeId || 0] = stripped;
    return { ...msg, content: stripped, swipes };
  }
  return saveThoughtVersionOnMessage(msg, thought, {
    keepInContext: utSettings.keepThoughtInContext,
  });
}

/* ============ 档案与提示词解析 ============ */

export function resolveEffectiveProfile(
  cardId: string,
  utSettings: UnspokenThoughtsSettings,
  chatMeta: UnspokenThoughtsChatMeta
): { profile: ThoughtProfile | null; isOff: boolean } {
  if (chatMeta.chatOffAll) return { profile: null, isOff: true };
  if (chatMeta.chatOffChars[cardId]) return { profile: null, isOff: true };

  if (utSettings.profilesOn) {
    const key = `char:${cardId}`;
    const p = chatMeta.chatProfiles[key] || utSettings.globalProfiles[key];
    if (p) {
      if (p.enabled === false) return { profile: p, isOff: true };
      return { profile: p, isOff: false };
    }
  }
  return { profile: null, isOff: false };
}

function extractThoughtPromptTag(text: string): string {
  const m = String(text || '').match(/<thought_prompt>([\s\S]*?)<\/thought_prompt>/i);
  return m ? m[1].trim() : '';
}

export function resolveThoughtTaskPrompt(opts: {
  card: CharacterCard;
  preset: PresetProfile | null;
  userName: string;
  utSettings: UnspokenThoughtsSettings;
  chatMeta: UnspokenThoughtsChatMeta;
}): { taskPrompt: string; profile: ThoughtProfile | null; isOff: boolean } {
  const { card, preset, userName, utSettings, chatMeta } = opts;
  const { profile, isOff } = resolveEffectiveProfile(card.id, utSettings, chatMeta);
  if (isOff) return { taskPrompt: '', profile, isOff: true };

  let rawPrompt = '';
  if (profile?.prompt?.trim()) {
    rawPrompt = profile.prompt.replace(/<\/?thought_prompt>/gi, '').trim();
  }
  if (!rawPrompt) {
    rawPrompt = extractThoughtPromptTag(`${card.creator_notes || ''}\n${card.system_prompt || ''}`);
  }
  if (!rawPrompt && preset) {
    const presetText = preset.isSillyTavernPreset && preset.prompts?.length
      ? preset.prompts.map((e) => e.content).join('\n')
      : `${preset.systemPrompt || ''}\n${preset.postHistoryPrompt || ''}`;
    rawPrompt = extractThoughtPromptTag(presetText);
  }
  if (!rawPrompt) {
    rawPrompt = utSettings.defaultThoughtPrompt || UT_DEFAULT_PROMPT;
  }

  const taskPrompt = rawPrompt
    .replace(/\{\{char\}\}/gi, card.name || '角色')
    .replace(/\{\{user\}\}/gi, userName || '旅人');

  return { taskPrompt, profile, isOff: false };
}

export function buildThoughtInstructionForMainGeneration(opts: {
  card: CharacterCard;
  preset: PresetProfile | null;
  userName: string;
  utSettings: UnspokenThoughtsSettings;
  chatMeta: UnspokenThoughtsChatMeta;
}): string {
  const { card, utSettings } = opts;
  const { taskPrompt, profile, isOff } = resolveThoughtTaskPrompt(opts);

  if (isOff) {
    return `\n\n<thought_instructions>\n当前已关闭 ${card.name} 的内心想法功能。请不要输出任何 <thought></thought> 标签或任何形式的私密内心独白，即使之前的历史回复包含想法也不要继续输出。\n</thought_instructions>`;
  }

  if (!utSettings.autoInstructions) return '';

  const pType = profile?.build?.type || 'Character';
  let extraFormatRule = '';
  if (pType === 'Multi') {
    extraFormatRule = `\n多角色卡片格式要求：本卡包含多名主要角色，请将本轮出场角色的内心想法一起放进**同一个** <thought></thought> 标签内，每行一位，格式为 **[角色名]:** 第一人称想法（粗体名字写在标签内部）。`;
  } else if (pType === 'Narrator') {
    extraFormatRule = `\n旁白模式格式要求：请将本轮在场配角（NPC）的内心想法一起放进**同一个** <thought></thought> 标签内，每行一位，格式为 **[NPC名]:** 第一人称想法（粗体名字写在标签内部），严禁替 {{user}} 或已命名的主要角色写想法。`;
  }

  return `\n\n<thought_instructions>\n每次回复的**最后**必须附带说话角色未说出口的私密内心独白，并严格包裹在 <thought></thought> 标签中（即使回复很短也要附带；若你同时使用 <scene> 块，则 <thought> 放在 <scene> 之前）。
核心原则：像平常一样把情绪、反应和肢体动作写在正常叙述正文里；<thought> 只是额外叠加的一层（绝不会说出口的话：隐瞒的动机、疑虑、暗自盘算）。不要把情绪从正文抽走，也不要在想法里重复正文已经表现出来的画面。想法是对本轮刚发生事件的即时内心反应（角色大脑对自己的低语），不是旁白叙述，也绝不写成说出口的对白。不要用加粗符号代替 <thought></thought> 标签。${extraFormatRule}

具体要求：
${taskPrompt}

最终自检：回复末尾是否已包含完整闭合的 <thought>...</thought> 标签？若缺失请补上。\n</thought_instructions>`;
}

/* ============ AI 调用：重掷 / 揭示 / 我的想法 / Build 助手 ============ */

async function callModelSimple(
  activeApi: ApiProfile | null,
  proxyAccessPassword: string,
  prompt: string,
  maxTokens = 2048,
  temperature = 0.78
): Promise<string> {
  if (!activeApi || !activeApi.apiKey.trim() || !activeApi.baseUrl.trim() || !activeApi.model.trim()) {
    throw new Error('请先在设置中配置并选择一个可用大模型接口');
  }
  const profile: ApiProfile = {
    ...activeApi,
    stream: false,
    temperature,
    maxTokens: Math.max(512, maxTokens),
  };

  const runOnce = (p: ApiProfile) =>
    new Promise<string>((resolve, reject) => {
      streamChatCompletion(p, [{ role: 'user', content: prompt }], proxyAccessPassword, {
        onToken: () => {},
        onDone: (text) => {
          if (!text.trim()) reject(new Error('AI 返回了空响应'));
          else resolve(text);
        },
        onError: (err) => reject(err),
      });
    });

  try {
    return await runOnce(profile);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!profile.useProxy && /failed to fetch|networkerror|load failed|cors/i.test(msg)) {
      return await runOnce({ ...profile, useProxy: true });
    }
    throw err;
  }
}

export async function generateThoughtForMessage(opts: {
  targetIndex: number;
  messages: ChatMessage[];
  card: CharacterCard;
  preset: PresetProfile | null;
  userName: string;
  userPersona: string;
  utSettings: UnspokenThoughtsSettings;
  chatMeta: UnspokenThoughtsChatMeta;
  activeApi: ApiProfile | null;
  proxyAccessPassword: string;
  hint?: string;
}): Promise<string> {
  const {
    targetIndex,
    messages,
    card,
    preset,
    userName,
    userPersona,
    utSettings,
    chatMeta,
    activeApi,
    proxyAccessPassword,
    hint,
  } = opts;

  const targetMsg = messages[targetIndex];
  if (!targetMsg) throw new Error('目标消息不存在');
  const isUser = targetMsg.role === 'user';
  const prevVersions = getActiveMessageThought(targetMsg).history;
  const targetBody = stripThoughtTags(
    Array.isArray(targetMsg.swipes) && targetMsg.swipes.length > 0
      ? (targetMsg.swipes[targetMsg.swipeId] ?? targetMsg.content)
      : targetMsg.content
  ).slice(-6000);

  // 取前文 4 条（全部剥离 <thought> 以严防读心）
  const contextMsgs = messages
    .slice(Math.max(0, targetIndex - 4), targetIndex)
    .filter((m) => !m.isHidden && m.role !== 'system');
  const transcript = contextMsgs
    .map((m) => {
      const speaker = m.role === 'user' ? userName || '旅人' : card.name || '角色';
      const txt = stripThoughtTags(
        Array.isArray(m.swipes) && m.swipes.length > 0
          ? (m.swipes[m.swipeId] ?? m.content)
          : m.content
      ).slice(-2000);
      return `[${speaker}]: ${txt}`;
    })
    .join('\n\n');

  const prevBlock = prevVersions.length
    ? `\n\n该消息已经生成过的想法版本（请换一个角度或表达，不要重复以下措辞与结构）：\n${prevVersions
        .map((v, i) => `${i + 1}. ${v}`)
        .join('\n')}`
    : '';

  const cleanHint = String(hint || '').trim().slice(0, 300);
  const hintBlock = cleanHint
    ? `\n\n本次额外引导方向（仅针对这一次生成）：${cleanHint}`
    : '';

  let taskPrompt: string;
  let speakerLabel: string;
  if (isUser) {
    speakerLabel = userName || '旅人';
    const rawUserPrompt =
      (utSettings.userPerPersonaOn && utSettings.userPersonaPrompts[speakerLabel]) ||
      utSettings.userThoughtPrompt ||
      UT_DEFAULT_USER_PROMPT;
    taskPrompt = rawUserPrompt
      .replace(/\{\{user\}\}/gi, speakerLabel)
      .replace(/\{\{char\}\}/gi, card.name || '角色');
    if (userPersona.trim()) {
      taskPrompt += `\n\n主角（${speakerLabel}）人设补充：\n${userPersona.slice(0, 1000)}`;
    }
  } else {
    speakerLabel = card.name || '角色';
    const resolved = resolveThoughtTaskPrompt({
      card,
      preset,
      userName,
      utSettings,
      chatMeta,
    });
    if (resolved.isOff) throw new Error('该角色或当前聊天已关闭想法生成');
    taskPrompt = resolved.taskPrompt;
  }

  const prompt = `[System Task]
你正在为「${speakerLabel}」刚刚发送的下面这段内容补写/重掷未说出口的内心独白。必须紧扣这一刻的对话、动作与处境做出反应，不要续写剧情，不要复述画面。

${transcript ? `--- 紧邻前文（仅供参考，不可读心）---\n${transcript}\n--- 前文结束 ---\n\n` : ''}--- 当前消息（${speakerLabel}）---\n${targetBody}\n--- 当前消息结束 ---${prevBlock}

想法要求：
${taskPrompt}${hintBlock}

注意：只输出角色脑海中的第一人称内心低语，不要写旁白动作描写，不要写说出口的话。请直接只输出 <thought>...</thought> 标签，不要任何解释或前缀。`;

  const rawOut = await callModelSimple(activeApi, proxyAccessPassword, prompt, 1024, 0.8);
  const cleaned = extractThoughtFromRaw(rawOut);
  if (!cleaned) throw new Error('AI 返回了空想法');
  return cleaned;
}

/* ============ Build 构建助手：描述拼装、卡片推荐、提示词生成、示例生成 ============ */

export function describeBuildSpec(b: ThoughtBuildConfig, charName: string): string {
  const narr = b.type === 'Narrator';
  const multi = b.type === 'Multi';
  const lines: string[] = [];

  if (narr) {
    const bans = b.skipNamed && b.namedChars.length ? ` (${b.namedChars.join(', ')})` : '';
    lines.push(
      `- Type: Narrator. Write short thoughts for ${
        b.includeRoster ? 'incidental NPCs and recurring side roster' : 'incidental NPCs only'
      }, max ${b.maxNpc} per reply, formatted as **[NPC Name]:** thought inside ONE <thought></thought> block.`,
      `- Banned targets: NEVER think for {{user}}${b.skipNamed ? ` or any named card character${bans}` : ''}.`
    );
  } else if (multi) {
    const names = b.members.map((m) => m.n).filter(Boolean).join(', ') || 'the main characters';
    lines.push(
      `- Type: Multi-character card (${names}). Write thoughts for ${
        b.multiWho === 'present' ? 'characters present in scene' : 'characters who acted/spoke this turn'
      }${b.multiNpcs ? ' plus incidental NPCs' : ''}, max ${b.maxChars} per reply, formatted as **[Name]:** thought inside ONE <thought></thought> block.`
    );
    const ownVoices = b.members.filter((m) => m.n && m.v);
    if (ownVoices.length) {
      lines.push(`- Own voices: ${ownVoices.map((m) => `${m.n} -> ${m.v}`).join(' | ')}`);
    }
  } else {
    lines.push(`- Type: Character. Write ${charName}'s own private, unspoken thoughts only.`);
  }

  lines.push(`- POV: ${b.pov === 'third' ? 'third person' : 'first person ("I")'}.`);
  lines.push(`- Length: ${b.wmin}-${b.wmax} words/characters.`);
  lines.push(`- Shape: ${b.shape}. Flow: ${b.flow}.`);

  const voicePool = narr ? UT_NARR_VOICES : UT_CHAR_VOICES;
  const selectedIds = narr ? b.narrVoices : b.voices;
  const customV = narr ? b.customNarrVoices : b.customVoices;
  const voicesDesc = [
    ...voicePool.filter((v) => selectedIds.includes(v.id)).map((v) => `${v.n} (${v.en})`),
    ...customV,
  ];
  if (voicesDesc.length) lines.push(`- Voice: ${voicesDesc.join(', ')}.`);
  if (b.voiceNotes.trim()) lines.push(`- Voice notes: ${b.voiceNotes.trim()}`);

  const anglePool = narr ? UT_NARR_ANGLES : UT_CHAR_ANGLES;
  const allAngles = [
    ...anglePool.map((a) => ({
      n: a.n,
      en: a.en,
      on: b.angles[a.id]?.on ?? a.defaultOn,
      f: b.angles[a.id]?.f ?? a.defaultFreq,
    })),
    ...b.customAngles
      .filter((a) => a.kind === (narr ? 'Narrator' : 'Character'))
      .map((a) => ({ n: a.n, en: `${a.n} (${a.d})`, on: a.on, f: a.f })),
  ];
  const often = allAngles.filter((a) => a.on && a.f !== 'rare');
  const rare = allAngles.filter((a) => a.on && a.f === 'rare');
  if (often.length) lines.push(`- Often angles: ${often.map((a) => a.en).join('; ')}`);
  if (rare.length) lines.push(`- Rare angles (only when scene calls for it): ${rare.map((a) => a.en).join('; ')}`);

  const enabledRules = UT_RULES.filter((r) => b.rules[r.id]).map((r) => r.en);
  if (enabledRules.length) lines.push(`- Rules:\n  ${enabledRules.join('\n  ')}`);

  const exs = narr ? b.narrExamples : b.examples;
  if (exs.filter((x) => x.trim()).length) {
    lines.push(`- Examples: ${exs.filter((x) => x.trim()).map((e) => `"${e.trim()}"`).join(' / ')}`);
  }

  return lines.join('\n');
}

export async function generateBuiltThoughtPrompt(opts: {
  build: ThoughtBuildConfig;
  charName: string;
  previousVersions: string[];
  activeApi: ApiProfile | null;
  proxyAccessPassword: string;
}): Promise<string> {
  const { build, charName, previousVersions, activeApi, proxyAccessPassword } = opts;
  const spec = describeBuildSpec(build, charName);
  const prev = previousVersions.slice(-2);

  const req = [
    `You write "thought prompts": compact, clear instructions telling an AI roleplay model how to write a character's private, unspoken thoughts.`,
    `Write a focused thought prompt (roughly 120–260 words) for ${charName} based on the settings below.`,
    `Format: compact "Key = value" lines (in English or matching the character's language), e.g., Content = ..., Length = ..., Voice = ..., Angle_Pool = [...], Anti_Repetition = ..., Inner_Voice = ..., Examples = ...`,
    `Keep {{user}} as the literal placeholder for the user's character. Refer to the character as ${charName}.`,
    `Do NOT include rules about <thought> tags placement outside format rules for Multi/Narrator; that is handled automatically by the plugin.`,
    `Never write a character name directly followed by a colon inside examples or lists (use "Name ->" instead), except inside Multi/Narrator format spec if required.`,
    prev.length
      ? `Earlier versions (write a fresh, improved phrasing keeping every setting):\n${prev.map((p, i) => `<v${i + 1}>\n${p}\n</v${i + 1}>`).join('\n')}`
      : '',
    `Settings:\n${spec}`,
    `Output ONLY the prompt text itself. No introduction, no code fences, no explanation.`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const out = await callModelSimple(activeApi, proxyAccessPassword, req, 2048, 0.72);
  return out
    .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
}

export async function suggestBuildFromCard(opts: {
  card: CharacterCard;
  type: ProfileTargetType;
  activeApi: ApiProfile | null;
  proxyAccessPassword: string;
}): Promise<{ voices: string[]; oftenAngles: string[]; rareAngles: string[] }> {
  const { card, type, activeApi, proxyAccessPassword } = opts;
  const narr = type === 'Narrator';
  const voiceList = (narr ? UT_NARR_VOICES : UT_CHAR_VOICES)
    .map((v) => `${v.id}: ${v.n} (${v.d})`)
    .join('\n');
  const angleList = (narr ? UT_NARR_ANGLES : UT_CHAR_ANGLES)
    .map((a) => `${a.id}: ${a.n} (${a.d})`)
    .join('\n');

  const cardText = [
    `角色名：${card.name}`,
    card.description ? `设定：${card.description.slice(0, 1500)}` : '',
    card.personality ? `性格：${card.personality.slice(0, 600)}` : '',
    card.scenario ? `场景：${card.scenario.slice(0, 600)}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const prompt = `根据以下角色卡信息，为「内心独白（Unspoken Thoughts）」挑选最贴合的语气和角度。

${cardText}

可选语气 ID（挑 3-5 个最符合的）：
${voiceList}

可选角度 ID（挑 5-8 个常用 often 和 1-3 个少用 rare）：
${angleList}

严格返回 JSON（不要解释、不要代码块）：
{"voices":["id1","id2"],"oftenAngles":["id1","id2"],"rareAngles":["id3"]}`;

  const raw = await callModelSimple(activeApi, proxyAccessPassword, prompt, 800, 0.4);
  const cleaned = raw
    .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('推荐返回格式无法解析');
  const parsed = JSON.parse(match[0]) as {
    voices?: unknown;
    oftenAngles?: unknown;
    rareAngles?: unknown;
  };
  return {
    voices: Array.isArray(parsed.voices) ? parsed.voices.map(String) : [],
    oftenAngles: Array.isArray(parsed.oftenAngles) ? parsed.oftenAngles.map(String) : [],
    rareAngles: Array.isArray(parsed.rareAngles) ? parsed.rareAngles.map(String) : [],
  };
}

export async function generateBuildExamples(opts: {
  build: ThoughtBuildConfig;
  charName: string;
  count: number;
  activeApi: ApiProfile | null;
  proxyAccessPassword: string;
}): Promise<string[]> {
  const { build, charName, count, activeApi, proxyAccessPassword } = opts;
  const spec = describeBuildSpec(build, charName);
  const n = Math.max(1, Math.min(4, count));
  const prompt = `根据以下角色内心独白设置，为 ${charName} 生成 ${n} 条高质量的简体中文内心独白示例。每条独立一行，不要编号、不要引号、不要 <thought> 标签、不要说明文字。

${spec}`;
  const raw = await callModelSimple(activeApi, proxyAccessPassword, prompt, 1024, 0.8);
  return raw
    .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
    .replace(/<\/?thought>/gi, '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:\d+[.、)]|[-*•])\s*/, '').replace(/^["“](.*)["”]$/, '$1').trim())
    .filter(Boolean)
    .slice(0, n);
}

/* ============ 想法日志导出与导入 ============ */

export interface ThoughtLogExportItem {
  floor: number;
  messageId: string;
  role: string;
  speaker: string;
  fp: string;
  history: string[];
  activeIndex: number;
  favourite: boolean;
}

export function exportThoughtLogJson(
  chat: ChatSession,
  cardName: string,
  userName: string,
  chatMeta: UnspokenThoughtsChatMeta
): string {
  const favSet = new Set(chatMeta.favourites);
  const items: ThoughtLogExportItem[] = [];
  chat.messages.forEach((m, idx) => {
    const info = getActiveMessageThought(m);
    if (!info.history.length) return;
    items.push({
      floor: idx,
      messageId: m.id,
      role: m.role,
      speaker: m.role === 'user' ? userName : m.name || cardName,
      fp: info.fp,
      history: info.history,
      activeIndex: info.activeIndex,
      favourite: favSet.has(m.id),
    });
  });
  return JSON.stringify(
    {
      app: 'pocket-tavern-unspoken-thoughts',
      version: 1,
      chatId: chat.id,
      exportedAt: Date.now(),
      items,
    },
    null,
    2
  );
}

export function importThoughtLogJson(
  rawJson: string,
  chat: ChatSession
): { updatedMessages: ChatMessage[]; importedCount: number; skippedCount: number; favourites: string[] } {
  const parsed = JSON.parse(rawJson) as { items?: unknown };
  if (!parsed || !Array.isArray(parsed.items)) {
    throw new Error('这看起来不像有效的想法日志导出 JSON');
  }
  const byId = new Map(chat.messages.map((m, i) => [m.id, i]));
  const nextMsgs = [...chat.messages];
  const favs: string[] = [];
  let importedCount = 0;
  let skippedCount = 0;

  for (const rawItem of parsed.items) {
    if (!rawItem || typeof rawItem !== 'object') {
      skippedCount++;
      continue;
    }
    const item = rawItem as Partial<ThoughtLogExportItem>;
    let targetIdx = item.messageId && byId.has(item.messageId) ? byId.get(item.messageId)! : -1;
    if (targetIdx < 0 && typeof item.floor === 'number' && nextMsgs[item.floor]) {
      targetIdx = item.floor;
    }
    if (targetIdx < 0 || !Array.isArray(item.history) || !item.history.length) {
      skippedCount++;
      continue;
    }

    const msg = nextMsgs[targetIdx];
    const activeText =
      Array.isArray(msg.swipes) && msg.swipes.length > 0
        ? (msg.swipes[msg.swipeId] ?? msg.content ?? '')
        : (msg.content ?? '');
    const fp = item.fp || thoughtFingerprint(activeText);
    const prevData = readMessageThoughtData(msg);
    const cleanHist = item.history.filter((x) => typeof x === 'string' && x.trim()).slice(-5);
    if (!cleanHist.length) {
      skippedCount++;
      continue;
    }
    const activeIndex =
      typeof item.activeIndex === 'number'
        ? Math.max(0, Math.min(cleanHist.length - 1, item.activeIndex))
        : cleanHist.length - 1;

    nextMsgs[targetIdx] = {
      ...msg,
      extra: {
        ...(msg.extra ?? {}),
        [UT_MSG_EXTRA_KEY]: {
          versions: { ...prevData.versions, [fp]: { history: cleanHist, activeIndex } },
          activeFp: fp,
        },
      },
    };
    if (item.favourite) favs.push(msg.id);
    importedCount++;
  }

  return { updatedMessages: nextMsgs, importedCount, skippedCount, favourites: favs };
}
