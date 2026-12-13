import type {
  CharacterCard,
  ChatMessage,
  PresetProfile,
  PromptPreviewMessage,
} from '../types/tavern';
import { scanLorebook } from './lorebook';
import { substituteMacros, type MacroContext } from './macros';
import { applyRegexScripts } from './regexEngine';

export interface BuildPromptOptions {
  card: CharacterCard;
  messages: ChatMessage[];
  preset: PresetProfile;
  userName: string;
  userPersona: string;
  chatVariables: Record<string, unknown>;
  globalVariables: Record<string, unknown>;
  contextLimitChars?: number;
}

export interface BuildPromptResult {
  messages: PromptPreviewMessage[];
  activatedLoreTitles: string[];
}

function getActiveSwipeText(msg: ChatMessage): string {
  if (msg.swipes && msg.swipes.length > 0) {
    const idx = Math.min(Math.max(0, msg.swipeId || 0), msg.swipes.length - 1);
    return msg.swipes[idx] ?? msg.content;
  }
  return msg.content;
}

export function buildPromptMessages(opts: BuildPromptOptions): BuildPromptResult {
  const { card, messages, preset, userName, userPersona, chatVariables, globalVariables } = opts;
  const maxChars = Math.max(8000, (opts.contextLimitChars || 60000) * 1.5);

  // 取最新一条含 mvuData 的消息的变量树
  let latestMvuStat: Record<string, unknown> | undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].mvuData?.stat_data) {
      latestMvuStat = messages[i].mvuData!.stat_data;
      break;
    }
  }

  const macroCtx: MacroContext = {
    userName,
    charName: card.name,
    userPersona,
    chatVariables,
    globalVariables,
    mvuStatData: latestMvuStat,
  };

  const visibleMessages = messages.filter((m) => !m.isHidden);

  // 处理每条历史消息：先应用 promptOnly 正则与宏替换
  const processedHistory: Array<{ role: 'user' | 'assistant' | 'system'; content: string }> = [];
  for (let i = 0; i < visibleMessages.length; i++) {
    const m = visibleMessages[i];
    const depth = visibleMessages.length - 1 - i;
    const raw = getActiveSwipeText(m);
    const placement: 1 | 2 = m.role === 'user' ? 1 : 2;
    let text = applyRegexScripts(raw, card.regex_scripts, {
      placement,
      mode: 'prompt',
      depth,
      macroCtx,
    });
    // 兜底移除常见状态栏占位符
    text = text
      .replace(/<StatusPlaceHolderImpl\s*\/>/gi, '')
      .replace(/<OpeningPlaceHolder\s*\/>/gi, '');
    text = substituteMacros(text, macroCtx).trim();
    if (text) {
      processedHistory.push({ role: m.role, content: text });
    }
  }

  // 取最近 6 条消息文本用于世界书扫描
  const scanWindow = processedHistory
    .slice(-6)
    .map((m) => m.content)
    .join('\n');

  const loreResult = scanLorebook(
    card.character_book?.entries || [],
    scanWindow,
    macroCtx
  );

  // 组装系统与角色设定块
  const systemSections: string[] = [];

  if (preset.systemPrompt.trim()) {
    systemSections.push(substituteMacros(preset.systemPrompt, macroCtx).trim());
  }

  if (card.system_prompt.trim()) {
    systemSections.push(substituteMacros(card.system_prompt, macroCtx).trim());
  }

  if (loreResult.beforeChar.length > 0) {
    systemSections.push(loreResult.beforeChar.join('\n\n'));
  }

  if (preset.injectCharFields) {
    const charParts: string[] = [];
    if (card.description.trim()) {
      charParts.push(`[角色设定: ${card.name}]\n${substituteMacros(card.description, macroCtx).trim()}`);
    }
    if (card.personality.trim()) {
      charParts.push(`[性格特征]\n${substituteMacros(card.personality, macroCtx).trim()}`);
    }
    if (card.scenario.trim()) {
      charParts.push(`[当前场景]\n${substituteMacros(card.scenario, macroCtx).trim()}`);
    }
    if (userPersona.trim()) {
      charParts.push(`[玩家设定: ${userName}]\n${substituteMacros(userPersona, macroCtx).trim()}`);
    }
    if (card.mes_example.trim()) {
      charParts.push(`[对话风格示例]\n${substituteMacros(card.mes_example, macroCtx).trim()}`);
    }
    if (charParts.length > 0) {
      systemSections.push(charParts.join('\n\n'));
    }
  }

  if (loreResult.afterChar.length > 0) {
    systemSections.push(loreResult.afterChar.join('\n\n'));
  }

  const baseSystemText = systemSections.filter(Boolean).join('\n\n');

  // 将 atDepth 世界书条目和 depth_prompt 按 depth 插入历史消息
  const historyWithDepth: PromptPreviewMessage[] = processedHistory.map((m) => ({
    role: m.role,
    content: m.content,
    source: '对话历史',
  }));

  const depthItems = [...loreResult.atDepth];
  if (card.depth_prompt?.prompt?.trim()) {
    depthItems.push({
      depth: card.depth_prompt.depth,
      role: card.depth_prompt.role,
      content: substituteMacros(card.depth_prompt.prompt, macroCtx).trim(),
      order: 9999,
      title: 'Depth Prompt',
    });
  }

  // 按 depth 从大到小、同 depth 按 order 排序后插入
  depthItems.sort((a, b) => b.depth - a.depth || a.order - b.order);
  for (const item of depthItems) {
    const insertIdx = Math.max(0, historyWithDepth.length - item.depth);
    historyWithDepth.splice(insertIdx, 0, {
      role: item.role,
      content: item.content,
      source: `世界书(depth=${item.depth}): ${item.title}`,
    });
  }

  // 上下文预算裁剪（保留系统块 + 尽量多的新近历史）
  const result: PromptPreviewMessage[] = [];
  if (baseSystemText) {
    result.push({ role: 'system', content: baseSystemText, source: '系统/人设/世界书' });
  }

  const postPrompts: string[] = [];
  if (card.post_history_instructions.trim()) {
    postPrompts.push(substituteMacros(card.post_history_instructions, macroCtx).trim());
  }
  if (preset.postHistoryPrompt.trim()) {
    postPrompts.push(substituteMacros(preset.postHistoryPrompt, macroCtx).trim());
  }

  let usedChars =
    baseSystemText.length + postPrompts.reduce((sum, s) => sum + s.length, 0);

  const keptHistory: PromptPreviewMessage[] = [];
  for (let i = historyWithDepth.length - 1; i >= 0; i--) {
    const item = historyWithDepth[i];
    // depth <= 2 的世界书/规则尽量保留，普通对话受预算约束
    const isPinnedLore = item.source?.startsWith('世界书(depth=0)') || item.source?.startsWith('世界书(depth=1)');
    if (usedChars + item.content.length <= maxChars || keptHistory.length < 2 || isPinnedLore) {
      keptHistory.unshift(item);
      usedChars += item.content.length;
    } else {
      break;
    }
  }

  result.push(...keptHistory);

  if (postPrompts.length > 0) {
    result.push({
      role: 'system',
      content: postPrompts.join('\n\n'),
      source: '后置指令',
    });
  }

  return {
    messages: result,
    activatedLoreTitles: loreResult.activatedTitles,
  };
}
