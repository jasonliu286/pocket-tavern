import type {
  CharacterCard,
  ChatMessage,
  LorebookEntry,
  PresetProfile,
  PromptPreviewMessage,
  RegexScript,
  Worldbook,
} from '../types/tavern';
import { scanLorebook } from './lorebook';
import { substituteMacros, type MacroContext } from './macros';
import { applyRegexScripts } from './regexEngine';
import { getActiveMessageThought, scanThoughtBlocks, stripThoughtTags } from './unspokenThoughts';

export interface ExtensionPromptInjection {
  key: string;
  content: string;
  depth: number;
  order?: number;
  role: 'system' | 'user' | 'assistant';
}

export interface BuildPromptOptions {
  card: CharacterCard;
  messages: ChatMessage[];
  preset: PresetProfile;
  userName: string;
  userPersona: string;
  chatVariables: Record<string, unknown>;
  globalVariables: Record<string, unknown>;
  extraWorldbooks?: Worldbook[];
  globalRegexScripts?: RegexScript[];
  extensionPrompts?: ExtensionPromptInjection[];
  thoughtContextRules?: {
    stripAiThoughts: boolean;
    stripUserThoughts: boolean;
  };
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

function trimHistoryToBudget(
  historyWithDepth: PromptPreviewMessage[],
  fixedChars: number,
  maxChars: number
): PromptPreviewMessage[] {
  let usedChars = fixedChars;
  const kept: PromptPreviewMessage[] = [];
  for (let i = historyWithDepth.length - 1; i >= 0; i--) {
    const item = historyWithDepth[i];
    const isPinned =
      item.source?.startsWith('世界书(depth=0)') ||
      item.source?.startsWith('世界书(depth=1)') ||
      item.source?.startsWith('预设注入(') ||
      item.source?.startsWith('插件(');
    if (usedChars + item.content.length <= maxChars || kept.length < 2 || isPinned) {
      kept.unshift(item);
      usedChars += item.content.length;
    } else {
      break;
    }
  }
  return kept;
}

export function buildPromptMessages(opts: BuildPromptOptions): BuildPromptResult {
  const {
    card,
    messages,
    preset,
    userName,
    userPersona,
    chatVariables,
    globalVariables,
    extraWorldbooks = [],
    globalRegexScripts = [],
    extensionPrompts = [],
  } = opts;
  const effectiveMaxCtx = preset.sampling?.contextLimit || opts.contextLimitChars || 60000;
  const maxChars = Math.max(8000, effectiveMaxCtx * 1.5);

  // 取最新一条含 mvuData 的消息的变量树
  let latestMvuStat: Record<string, unknown> | undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].mvuData?.stat_data) {
      latestMvuStat = messages[i].mvuData!.stat_data;
      break;
    }
  }

  const visibleMessages = messages.filter((m) => !m.isHidden);
  let lastUserMessage = '';
  let lastCharMessage = '';
  for (let i = visibleMessages.length - 1; i >= 0; i--) {
    const m = visibleMessages[i];
    if (!lastUserMessage && m.role === 'user') {
      lastUserMessage = getActiveSwipeText(m);
    }
    if (!lastCharMessage && m.role === 'assistant') {
      lastCharMessage = getActiveSwipeText(m);
    }
    if (lastUserMessage && lastCharMessage) break;
  }

  // 每轮提示词组装使用独立浅拷贝变量上下文，确保 preset 内 {{setvar}} -> {{getvar}} 链路顺畅生效
  const turnChatVars: Record<string, unknown> = { ...chatVariables };
  const macroCtx: MacroContext = {
    userName,
    charName: card.name,
    userPersona,
    lastUserMessage,
    lastCharMessage,
    chatVariables: turnChatVars,
    globalVariables,
    mvuStatData: latestMvuStat,
  };

  // 合并所有启用的正则（全局 -> 预设 -> 角色卡）
  const mergedRegex: RegexScript[] = [
    ...globalRegexScripts,
    ...(preset.regexScripts || []),
    ...card.regex_scripts,
  ];

  // 处理每条历史消息：先应用想法上下文规则，再应用 prompt 阶段正则与宏替换
  const stripAiThoughts = opts.thoughtContextRules?.stripAiThoughts ?? true;
  const stripUserThoughts = opts.thoughtContextRules?.stripUserThoughts ?? true;
  const processedHistory: Array<{ role: 'user' | 'assistant' | 'system'; content: string }> = [];
  for (let i = 0; i < visibleMessages.length; i++) {
    const m = visibleMessages[i];
    const depth = visibleMessages.length - 1 - i;
    let raw = getActiveSwipeText(m);
    if (m.role === 'user') {
      if (stripUserThoughts) {
        raw = stripThoughtTags(raw);
      } else if (scanThoughtBlocks(raw).length === 0) {
        const archived = getActiveMessageThought(m);
        if (archived) raw = `${raw}\n\n<thought>\n${archived}\n</thought>`;
      }
    } else if (m.role === 'assistant') {
      if (stripAiThoughts) {
        raw = stripThoughtTags(raw);
      } else if (scanThoughtBlocks(raw).length === 0) {
        const archived = getActiveMessageThought(m);
        if (archived) raw = `${raw}\n\n<thought>\n${archived}\n</thought>`;
      }
    }
    const placement: 1 | 2 = m.role === 'user' ? 1 : 2;
    let text = applyRegexScripts(raw, mergedRegex, {
      placement,
      mode: 'prompt',
      depth,
      macroCtx,
    });
    text = text
      .replace(/<StatusPlaceHolderImpl\s*\/>/gi, '')
      .replace(/<OpeningPlaceHolder\s*\/>/gi, '');
    text = substituteMacros(text, macroCtx).trim();
    if (text) {
      processedHistory.push({ role: m.role, content: text });
    }
  }

  // 合并本卡世界书 + 挂载的外部世界书合集
  const mergedLoreEntries: LorebookEntry[] = [
    ...(card.character_book?.entries || []),
    ...extraWorldbooks.flatMap((wb) => wb.entries || []),
  ];

  const scanWindow = processedHistory
    .slice(-6)
    .map((m) => m.content)
    .join('\n');

  const loreResult = scanLorebook(mergedLoreEntries, scanWindow, macroCtx);

  // 构造带深度注入的对话历史
  const historyWithDepth: PromptPreviewMessage[] = processedHistory.map((m) => ({
    role: m.role,
    content: m.content,
    source: '对话历史',
  }));

  const depthInjections: Array<{
    depth: number;
    order: number;
    role: 'system' | 'user' | 'assistant';
    content: string;
    source: string;
  }> = loreResult.atDepth.map((d) => ({
    depth: d.depth,
    order: d.order,
    role: d.role,
    content: d.content,
    source: `世界书(depth=${d.depth}): ${d.title}`,
  }));

  if (card.depth_prompt?.prompt?.trim()) {
    depthInjections.push({
      depth: card.depth_prompt.depth,
      order: 9999,
      role: card.depth_prompt.role,
      content: substituteMacros(card.depth_prompt.prompt, macroCtx).trim(),
      source: '角色 Depth Prompt',
    });
  }

  for (const ext of extensionPrompts) {
    const content = substituteMacros(ext.content || '', macroCtx).trim();
    if (!content) continue;
    depthInjections.push({
      depth: Math.max(0, ext.depth),
      order: ext.order ?? 9000,
      role: ext.role,
      content,
      source: `插件(${ext.key}, depth=${Math.max(0, ext.depth)})`,
    });
  }

  // ===== 分支 A：完整 SillyTavern 对话预设（prompts + markers） =====
  if (preset.isSillyTavernPreset && preset.prompts && preset.prompts.length > 0) {
    // 收集预设里 injection_position === 1 的深度注入项
    for (const item of preset.prompts) {
      if (!item.enabled || item.marker) continue;
      if (item.injection_position === 1) {
        const content = substituteMacros(item.content, macroCtx).trim();
        if (content) {
          depthInjections.push({
            depth: item.injection_depth ?? 4,
            order: item.injection_order ?? 100,
            role: item.role,
            content,
            source: `预设注入(depth=${item.injection_depth ?? 4}): ${item.name}`,
          });
        }
      }
    }

    depthInjections.sort((a, b) => b.depth - a.depth || a.order - b.order);
    for (const inj of depthInjections) {
      const insertIdx = Math.max(0, historyWithDepth.length - inj.depth);
      historyWithDepth.splice(insertIdx, 0, {
        role: inj.role,
        content: inj.content,
        source: inj.source,
      });
    }

    const beforeHistory: PromptPreviewMessage[] = [];
    const afterHistory: PromptPreviewMessage[] = [];
    let seenChatHistory = false;

    const pushToBucket = (msg: PromptPreviewMessage) => {
      if (!msg.content.trim()) return;
      if (seenChatHistory) {
        afterHistory.push(msg);
      } else {
        beforeHistory.push(msg);
      }
    };

    const charDesc = card.description.trim()
      ? `[角色设定: ${card.name}]\n${substituteMacros(card.description, macroCtx).trim()}`
      : '';
    const charPers = card.personality.trim()
      ? `[性格特征]\n${substituteMacros(card.personality, macroCtx).trim()}`
      : '';
    const charScen = card.scenario.trim()
      ? `[当前场景]\n${substituteMacros(card.scenario, macroCtx).trim()}`
      : '';
    const personaText = userPersona.trim()
      ? `[玩家设定: ${userName}]\n${substituteMacros(userPersona, macroCtx).trim()}`
      : '';
    const exampleText = card.mes_example.trim()
      ? `[对话风格示例]\n${substituteMacros(card.mes_example, macroCtx).trim()}`
      : '';

    for (const item of preset.prompts) {
      if (!item.enabled) continue;
      if (item.injection_position === 1 && !item.marker) continue;

      const id = item.identifier;
      if (id === 'chatHistory') {
        seenChatHistory = true;
        continue;
      }
      if (id === 'worldInfoBefore') {
        if (loreResult.beforeChar.length > 0) {
          pushToBucket({
            role: 'system',
            content: loreResult.beforeChar.join('\n\n'),
            source: '世界书 (Before)',
          });
        }
        continue;
      }
      if (id === 'worldInfoAfter') {
        if (loreResult.afterChar.length > 0) {
          pushToBucket({
            role: 'system',
            content: loreResult.afterChar.join('\n\n'),
            source: '世界书 (After)',
          });
        }
        continue;
      }
      if (id === 'personaDescription') {
        if (personaText) {
          pushToBucket({ role: 'system', content: personaText, source: '玩家人设' });
        }
        continue;
      }
      if (id === 'charDescription') {
        if (card.system_prompt.trim()) {
          pushToBucket({
            role: 'system',
            content: substituteMacros(card.system_prompt, macroCtx).trim(),
            source: '角色卡 System Prompt',
          });
        }
        if (charDesc) {
          pushToBucket({ role: 'system', content: charDesc, source: '角色设定' });
        }
        continue;
      }
      if (id === 'charPersonality') {
        if (charPers) {
          pushToBucket({ role: 'system', content: charPers, source: '角色性格' });
        }
        continue;
      }
      if (id === 'scenario') {
        if (charScen) {
          pushToBucket({ role: 'system', content: charScen, source: '角色场景' });
        }
        continue;
      }
      if (id === 'dialogueExamples') {
        if (exampleText) {
          pushToBucket({ role: 'system', content: exampleText, source: '对话示例' });
        }
        continue;
      }

      // 普通条目（包括有内容的 jailbreak / main / nsfw 等）
      const resolved = substituteMacros(item.content || '', macroCtx).trim();
      if (resolved) {
        pushToBucket({
          role: item.role,
          content: resolved,
          source: `预设: ${item.name}`,
        });
      }
    }

    if (card.post_history_instructions.trim()) {
      afterHistory.push({
        role: 'system',
        content: substituteMacros(card.post_history_instructions, macroCtx).trim(),
        source: '角色卡后置指令',
      });
    }

    const fixedChars =
      beforeHistory.reduce((s, m) => s + m.content.length, 0) +
      afterHistory.reduce((s, m) => s + m.content.length, 0);

    const keptHistory = seenChatHistory
      ? trimHistoryToBudget(historyWithDepth, fixedChars, maxChars)
      : trimHistoryToBudget(historyWithDepth, fixedChars, maxChars);

    return {
      messages: seenChatHistory
        ? [...beforeHistory, ...keptHistory, ...afterHistory]
        : [...beforeHistory, ...afterHistory, ...keptHistory],
      activatedLoreTitles: loreResult.activatedTitles,
    };
  }

  // ===== 分支 B：内置简洁预设 =====
  depthInjections.sort((a, b) => b.depth - a.depth || a.order - b.order);
  for (const inj of depthInjections) {
    const insertIdx = Math.max(0, historyWithDepth.length - inj.depth);
    historyWithDepth.splice(insertIdx, 0, {
      role: inj.role,
      content: inj.content,
      source: inj.source,
    });
  }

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
      charParts.push(
        `[角色设定: ${card.name}]\n${substituteMacros(card.description, macroCtx).trim()}`
      );
    }
    if (card.personality.trim()) {
      charParts.push(`[性格特征]\n${substituteMacros(card.personality, macroCtx).trim()}`);
    }
    if (card.scenario.trim()) {
      charParts.push(`[当前场景]\n${substituteMacros(card.scenario, macroCtx).trim()}`);
    }
    if (userPersona.trim()) {
      charParts.push(
        `[玩家设定: ${userName}]\n${substituteMacros(userPersona, macroCtx).trim()}`
      );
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

  const postPrompts: string[] = [];
  if (card.post_history_instructions.trim()) {
    postPrompts.push(substituteMacros(card.post_history_instructions, macroCtx).trim());
  }
  if (preset.postHistoryPrompt.trim()) {
    postPrompts.push(substituteMacros(preset.postHistoryPrompt, macroCtx).trim());
  }

  const fixedChars =
    baseSystemText.length + postPrompts.reduce((sum, s) => sum + s.length, 0);
  const keptHistory = trimHistoryToBudget(historyWithDepth, fixedChars, maxChars);

  const result: PromptPreviewMessage[] = [];
  if (baseSystemText) {
    result.push({ role: 'system', content: baseSystemText, source: '系统/人设/世界书' });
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
