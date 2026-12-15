import type {
  CharacterBook,
  CharacterCard,
  DepthPromptConfig,
  LorebookEntry,
  RegexScript,
  TavernHelperScript,
} from '../types/tavern';

function readUint32BE(view: DataView, offset: number): number {
  return view.getUint32(offset, false);
}

function decodeBase64Utf8(base64: string): string {
  const clean = base64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

async function decompressDeflate(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前浏览器不支持解压 zTXt 数据块');
  }
  const ds = new DecompressionStream('deflate');
  const stream = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer])
    .stream()
    .pipeThrough(ds);
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

async function extractPngTextChunks(buffer: ArrayBuffer): Promise<Record<string, string>> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== sig[i]) {
      throw new Error('不是有效的 PNG 图片文件');
    }
  }

  const chunks: Record<string, string> = {};
  const latin1 = new TextDecoder('latin1');
  const utf8 = new TextDecoder('utf-8');
  let offset = 8;

  while (offset + 8 <= bytes.length) {
    const length = readUint32BE(view, offset);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) break;

    if (type === 'tEXt') {
      const slice = bytes.subarray(dataStart, dataEnd);
      const nullIdx = slice.indexOf(0);
      if (nullIdx > 0) {
        const keyword = latin1.decode(slice.subarray(0, nullIdx)).toLowerCase();
        const text = latin1.decode(slice.subarray(nullIdx + 1));
        chunks[keyword] = text;
      }
    } else if (type === 'zTXt') {
      const slice = bytes.subarray(dataStart, dataEnd);
      const nullIdx = slice.indexOf(0);
      if (nullIdx > 0 && nullIdx + 2 <= slice.length) {
        const keyword = latin1.decode(slice.subarray(0, nullIdx)).toLowerCase();
        const method = slice[nullIdx + 1];
        if (method === 0) {
          try {
            const decompressed = await decompressDeflate(slice.subarray(nullIdx + 2));
            chunks[keyword] = latin1.decode(decompressed);
          } catch {
            // 忽略损坏的 zTXt
          }
        }
      }
    } else if (type === 'iTXt') {
      const slice = bytes.subarray(dataStart, dataEnd);
      const nullIdx = slice.indexOf(0);
      if (nullIdx > 0 && nullIdx + 3 < slice.length) {
        const keyword = utf8.decode(slice.subarray(0, nullIdx)).toLowerCase();
        const compFlag = slice[nullIdx + 1];
        let cursor = nullIdx + 3;
        const langEnd = slice.indexOf(0, cursor);
        if (langEnd >= 0) {
          cursor = langEnd + 1;
          const transEnd = slice.indexOf(0, cursor);
          if (transEnd >= 0) {
            cursor = transEnd + 1;
            const payload = slice.subarray(cursor);
            if (compFlag === 1) {
              try {
                const decompressed = await decompressDeflate(payload);
                chunks[keyword] = utf8.decode(decompressed);
              } catch {
                // 忽略
              }
            } else {
              chunks[keyword] = utf8.decode(payload);
            }
          }
        }
      }
    }

    offset = dataEnd + 4;
    if (type === 'IEND') break;
  }

  return chunks;
}

async function createAvatarThumbnail(file: Blob): Promise<string> {
  try {
    const bitmap = await createImageBitmap(file);
    const maxDim = 360;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(bitmap, 0, 0, width, height);
      bitmap.close();
      return canvas.toDataURL('image/webp', 0.86);
    }
    bitmap.close();
  } catch {
    // 回退到 FileReader
  }
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

export function normalizeLorebook(rawBook: unknown): CharacterBook | undefined {
  if (!rawBook || typeof rawBook !== 'object') return undefined;
  const book = rawBook as Record<string, unknown>;
  let rawEntries: unknown[] = [];
  if (Array.isArray(book.entries)) {
    rawEntries = book.entries;
  } else if (book.entries && typeof book.entries === 'object') {
    rawEntries = Object.values(book.entries as Record<string, unknown>);
  }
  const entries: LorebookEntry[] = rawEntries
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    .map((e, idx) => {
      const keysRaw = e.keys ?? e.key ?? [];
      const secRaw = e.secondary_keys ?? e.keysecondary ?? [];
      const toStrArr = (val: unknown): string[] => {
        if (Array.isArray(val)) return val.map((x) => String(x)).filter(Boolean);
        if (typeof val === 'string') {
          return val
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        }
        return [];
      };
      return {
        ...e,
        id: (e.id as string | number | undefined) ?? idx,
        keys: toStrArr(keysRaw),
        secondary_keys: toStrArr(secRaw),
        comment: typeof e.comment === 'string' ? e.comment : typeof e.memo === 'string' ? e.memo : '',
        content: typeof e.content === 'string' ? e.content : '',
        constant: Boolean(e.constant),
        selective: e.selective !== undefined ? Boolean(e.selective) : true,
        insertion_order: typeof e.insertion_order === 'number' ? e.insertion_order : typeof e.order === 'number' ? e.order : 100,
        enabled: e.enabled !== undefined ? Boolean(e.enabled) : e.disable !== undefined ? !Boolean(e.disable) : true,
        position: e.position as string | number | undefined,
        case_sensitive: Boolean(e.case_sensitive),
        match_whole_words: Boolean(e.match_whole_words),
        extensions: (e.extensions && typeof e.extensions === 'object' ? e.extensions : {}) as LorebookEntry['extensions'],
      };
    });
  return {
    name: typeof book.name === 'string' ? book.name : undefined,
    entries,
  };
}

export function normalizeRegexScripts(raw: unknown): RegexScript[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .map((r, idx) => ({
      id: typeof r.id === 'string' && r.id ? r.id : `rx_${idx}_${Date.now()}`,
      scriptName: typeof r.scriptName === 'string' ? r.scriptName : `正则 ${idx + 1}`,
      findRegex: typeof r.findRegex === 'string' ? r.findRegex : '',
      replaceString: typeof r.replaceString === 'string' ? r.replaceString : '',
      trimStrings: Array.isArray(r.trimStrings) ? r.trimStrings.map(String) : [],
      placement: Array.isArray(r.placement) ? r.placement.map(Number) : [2],
      disabled: Boolean(r.disabled),
      markdownOnly: Boolean(r.markdownOnly),
      promptOnly: Boolean(r.promptOnly),
      runOnEdit: Boolean(r.runOnEdit),
      substituteRegex: typeof r.substituteRegex === 'number' ? r.substituteRegex : 0,
      minDepth: typeof r.minDepth === 'number' ? r.minDepth : null,
      maxDepth: typeof r.maxDepth === 'number' ? r.maxDepth : null,
    }));
}

function normalizeTavernHelper(raw: unknown): CharacterCard['tavern_helper'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const scripts: TavernHelperScript[] = Array.isArray(obj.scripts)
    ? obj.scripts
        .filter((s): s is Record<string, unknown> => !!s && typeof s === 'object')
        .map((s, idx) => ({
          ...s,
          id: typeof s.id === 'string' ? s.id : `th_${idx}`,
          name: typeof s.name === 'string' ? s.name : `脚本 ${idx + 1}`,
          content: typeof s.content === 'string' ? s.content : '',
          enabled: s.enabled !== undefined ? Boolean(s.enabled) : true,
        }))
    : [];
  const variables =
    obj.variables && typeof obj.variables === 'object' && !Array.isArray(obj.variables)
      ? (obj.variables as Record<string, unknown>)
      : {};
  return {
    ...obj,
    scripts,
    variables,
  };
}

export function normalizeCardJson(rawObj: Record<string, unknown>, avatarDataUrl = ''): CharacterCard {
  const data =
    rawObj.data && typeof rawObj.data === 'object'
      ? (rawObj.data as Record<string, unknown>)
      : rawObj;
  const extensions =
    data.extensions && typeof data.extensions === 'object'
      ? (data.extensions as Record<string, unknown>)
      : {};

  let systemPrompt = '';
  if (typeof data.system_prompt === 'string') {
    systemPrompt = data.system_prompt;
  } else if (Array.isArray(data.system_prompts)) {
    systemPrompt = data.system_prompts.map(String).join('\n');
  }

  let depthPrompt: DepthPromptConfig | undefined;
  if (extensions.depth_prompt && typeof extensions.depth_prompt === 'object') {
    const dp = extensions.depth_prompt as Record<string, unknown>;
    if (typeof dp.prompt === 'string' && dp.prompt.trim()) {
      depthPrompt = {
        prompt: dp.prompt,
        depth: typeof dp.depth === 'number' ? dp.depth : 4,
        role: dp.role === 'user' || dp.role === 'assistant' ? dp.role : 'system',
      };
    }
  }

  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    name: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : '未命名角色',
    avatarDataUrl,
    description: typeof data.description === 'string' ? data.description : '',
    personality: typeof data.personality === 'string' ? data.personality : '',
    scenario: typeof data.scenario === 'string' ? data.scenario : '',
    first_mes: typeof data.first_mes === 'string' ? data.first_mes : '',
    mes_example: typeof data.mes_example === 'string' ? data.mes_example : '',
    system_prompt: systemPrompt,
    post_history_instructions:
      typeof data.post_history_instructions === 'string' ? data.post_history_instructions : '',
    creator_notes:
      typeof data.creator_notes === 'string'
        ? data.creator_notes
        : typeof rawObj.creatorcomment === 'string'
          ? rawObj.creatorcomment
          : '',
    creator: typeof data.creator === 'string' ? data.creator : undefined,
    character_version: typeof data.character_version === 'string' ? data.character_version : undefined,
    tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
    alternate_greetings: Array.isArray(data.alternate_greetings)
      ? data.alternate_greetings.map(String)
      : [],
    character_book: normalizeLorebook(data.character_book),
    regex_scripts: normalizeRegexScripts(extensions.regex_scripts),
    tavern_helper: normalizeTavernHelper(extensions.tavern_helper),
    depth_prompt: depthPrompt,
    rawExtensions: extensions,
    importedAt: now,
    updatedAt: now,
  };
}

export async function parseCharacterFile(file: File): Promise<CharacterCard> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.json')) {
    const text = await file.text();
    const parsed = JSON.parse(text) as Record<string, unknown>;
    return normalizeCardJson(parsed, '');
  }

  if (lower.endsWith('.png')) {
    const buf = await file.arrayBuffer();
    const chunks = await extractPngTextChunks(buf);
    const encoded = chunks['ccv3'] || chunks['chara'];
    if (!encoded) {
      throw new Error('这张 PNG 图片里没有找到 chara / ccv3 角色卡数据（可能已被压缩工具清除元数据）');
    }
    const jsonText = decodeBase64Utf8(encoded);
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    const avatarDataUrl = await createAvatarThumbnail(file);
    return normalizeCardJson(parsed, avatarDataUrl);
  }

  throw new Error('目前支持导入 .png（V2/V3 角色卡）或 .json 角色卡文件');
}

export function exportCardAsJsonBlob(card: CharacterCard): Blob {
  const v3 = {
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      name: card.name,
      description: card.description,
      personality: card.personality,
      scenario: card.scenario,
      first_mes: card.first_mes,
      mes_example: card.mes_example,
      creator_notes: card.creator_notes,
      system_prompt: card.system_prompt,
      post_history_instructions: card.post_history_instructions,
      alternate_greetings: card.alternate_greetings,
      tags: card.tags,
      creator: card.creator || '',
      character_version: card.character_version || '',
      character_book: card.character_book,
      extensions: {
        ...(card.rawExtensions || {}),
        regex_scripts: card.regex_scripts,
        tavern_helper: card.tavern_helper,
        depth_prompt: card.depth_prompt,
      },
    },
  };
  return new Blob([JSON.stringify(v3, null, 2)], { type: 'application/json' });
}
