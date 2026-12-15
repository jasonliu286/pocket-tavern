import type { ApiProfile, PromptPreviewMessage, ProviderKind } from '../types/tavern';

export interface StreamCallbacks {
  onToken: (fullText: string, delta: string) => void;
  onReasoning?: (fullReasoning: string) => void;
  onDone: (finalText: string, finalReasoning: string) => void;
  onError: (err: Error) => void;
}

export type ResolvedProtocol =
  | 'openai-chat'
  | 'openai-responses'
  | 'anthropic-messages'
  | 'google-gemini';

export function normalizeProtocolKind(kind: ProviderKind): 'auto' | ResolvedProtocol {
  switch (kind) {
    case 'auto':
      return 'auto';
    case 'openai-responses':
      return 'openai-responses';
    case 'anthropic-messages':
      return 'anthropic-messages';
    case 'google-gemini':
    case 'gemini-native':
      return 'google-gemini';
    case 'openai-chat':
    case 'gemini-relay-openai':
    case 'deepseek-official':
    case 'openai-relay':
    default:
      return 'openai-chat';
  }
}

export function resolveEffectiveProtocol(profile: ApiProfile): ResolvedProtocol {
  const norm = normalizeProtocolKind(profile.kind);
  if (norm !== 'auto') return norm;

  const url = profile.baseUrl.trim().toLowerCase();
  const model = profile.model.trim().toLowerCase();

  if (/\/responses(?:$|\?)/.test(url)) return 'openai-responses';
  if (/\/messages(?:$|\?)/.test(url) || url.includes('api.anthropic.com')) {
    return 'anthropic-messages';
  }
  if (
    url.includes('/v1beta') ||
    url.includes('generativelanguage.googleapis.com') ||
    (model.includes('gemini') && !url.endsWith('/v1') && !url.includes('/chat/completions'))
  ) {
    return 'google-gemini';
  }
  if (model.startsWith('claude') && url.includes('anthropic')) {
    return 'anthropic-messages';
  }
  return 'openai-chat';
}

function normalizeOpenAiChatEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  if (/\/v1$/i.test(trimmed)) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

function normalizeOpenAiResponsesEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/responses$/i.test(trimmed)) return trimmed;
  if (/\/v1$/i.test(trimmed)) return `${trimmed}/responses`;
  return `${trimmed}/v1/responses`;
}

function normalizeAnthropicEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/messages$/i.test(trimmed)) return trimmed;
  if (/\/v1$/i.test(trimmed)) return `${trimmed}/messages`;
  return `${trimmed}/v1/messages`;
}

function normalizeGeminiEndpoint(baseUrl: string, model: string, stream: boolean): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  const cleanModel = model.replace(/^models\//, '');
  const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
  if (/\/v1beta$/i.test(trimmed) || /\/v1$/i.test(trimmed)) {
    return `${trimmed}/models/${encodeURIComponent(cleanModel)}:${action}`;
  }
  return `${trimmed}/v1beta/models/${encodeURIComponent(cleanModel)}:${action}`;
}

function normalizeModelsEndpoint(baseUrl: string, protocol: ResolvedProtocol): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/models$/i.test(trimmed)) return trimmed;

  if (protocol === 'google-gemini') {
    if (/\/v1beta$/i.test(trimmed) || /\/v1$/i.test(trimmed)) {
      return `${trimmed}/models`;
    }
    return `${trimmed}/v1beta/models`;
  }

  const stripped = trimmed
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/responses$/i, '')
    .replace(/\/messages$/i, '');
  if (/\/v1$/i.test(stripped)) return `${stripped}/models`;
  return `${stripped}/v1/models`;
}

function buildGeminiPayload(messages: PromptPreviewMessage[], profile: ApiProfile) {
  const systemParts: string[] = [];
  const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

  for (const m of messages) {
    if (m.role === 'system') {
      if (m.content.trim()) systemParts.push(m.content.trim());
      continue;
    }
    const role: 'user' | 'model' = m.role === 'assistant' ? 'model' : 'user';
    const last = contents[contents.length - 1];
    if (last && last.role === role) {
      last.parts[0].text += '\n\n' + m.content;
    } else {
      contents.push({ role, parts: [{ text: m.content }] });
    }
  }

  if (contents.length === 0) {
    contents.push({ role: 'user', parts: [{ text: '继续' }] });
  }

  const payload: Record<string, unknown> = {
    contents,
    generationConfig: {
      temperature: profile.temperature,
      topP: profile.topP,
      maxOutputTokens: profile.maxTokens,
    },
  };

  if (systemParts.length > 0) {
    payload.systemInstruction = {
      parts: [{ text: systemParts.join('\n\n') }],
    };
  }

  if (profile.geminiDisableSafety) {
    payload.safetySettings = [
      { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
      { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
      { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
      { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
      { category: 'HARM_CATEGORY_CIVIC_INTEGRITY', threshold: 'BLOCK_NONE' },
    ];
  }

  return payload;
}

function buildOpenAiResponsesPayload(messages: PromptPreviewMessage[], profile: ApiProfile) {
  const systemParts: string[] = [];
  const input: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  for (const m of messages) {
    if (m.role === 'system') {
      if (m.content.trim()) systemParts.push(m.content.trim());
    } else {
      input.push({ role: m.role, content: m.content });
    }
  }

  const payload: Record<string, unknown> = {
    model: profile.model.trim(),
    input: input.length > 0 ? input : [{ role: 'user', content: '继续' }],
    stream: profile.stream,
    temperature: profile.temperature,
    top_p: profile.topP,
    max_output_tokens: profile.maxTokens,
  };
  if (systemParts.length > 0) {
    payload.instructions = systemParts.join('\n\n');
  }
  return payload;
}

function buildAnthropicPayload(messages: PromptPreviewMessage[], profile: ApiProfile) {
  const systemParts: string[] = [];
  const conv: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  for (const m of messages) {
    if (m.role === 'system') {
      if (m.content.trim()) systemParts.push(m.content.trim());
      continue;
    }
    const role: 'user' | 'assistant' = m.role === 'assistant' ? 'assistant' : 'user';
    const last = conv[conv.length - 1];
    if (last && last.role === role) {
      last.content += '\n\n' + m.content;
    } else {
      conv.push({ role, content: m.content });
    }
  }

  if (conv.length === 0 || conv[0].role !== 'user') {
    conv.unshift({ role: 'user', content: '继续' });
  }

  const payload: Record<string, unknown> = {
    model: profile.model.trim(),
    messages: conv,
    max_tokens: profile.maxTokens,
    temperature: profile.temperature,
    top_p: profile.topP,
    stream: profile.stream,
  };
  if (systemParts.length > 0) {
    payload.system = systemParts.join('\n\n');
  }
  return payload;
}

async function performRequest(
  targetUrl: string,
  headers: Record<string, string>,
  body: unknown,
  profile: ApiProfile,
  proxyAccessPassword: string,
  signal?: AbortSignal
): Promise<Response> {
  if (profile.useProxy) {
    const proxyHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (proxyAccessPassword) {
      proxyHeaders['x-access-password'] = proxyAccessPassword;
    }
    return fetch('/.netlify/functions/proxy', {
      method: 'POST',
      headers: proxyHeaders,
      body: JSON.stringify({
        targetUrl,
        method: 'POST',
        headers,
        body,
      }),
      signal,
    });
  }

  return fetch(targetUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });
}

async function performGetRequest(
  targetUrl: string,
  headers: Record<string, string>,
  profile: ApiProfile,
  proxyAccessPassword: string
): Promise<Response> {
  if (profile.useProxy) {
    const proxyHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (proxyAccessPassword) {
      proxyHeaders['x-access-password'] = proxyAccessPassword;
    }
    return fetch('/.netlify/functions/proxy', {
      method: 'POST',
      headers: proxyHeaders,
      body: JSON.stringify({
        targetUrl,
        method: 'GET',
        headers,
      }),
    });
  }

  return fetch(targetUrl, {
    method: 'GET',
    headers,
  });
}

export async function fetchAvailableModels(
  profile: ApiProfile,
  proxyAccessPassword: string
): Promise<string[]> {
  if (!profile.baseUrl.trim() || !profile.apiKey.trim()) {
    throw new Error('请先填写接口地址和 API 密钥');
  }

  const protocol = resolveEffectiveProtocol(profile);
  const targetUrl = normalizeModelsEndpoint(profile.baseUrl, protocol);
  const key = profile.apiKey.trim();

  const headers: Record<string, string> =
    protocol === 'google-gemini'
      ? { 'x-goog-api-key': key }
      : protocol === 'anthropic-messages'
        ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
        : { Authorization: `Bearer ${key}` };

  let res = await performGetRequest(targetUrl, headers, profile, proxyAccessPassword);

  if (!res.ok && protocol === 'google-gemini' && (res.status === 401 || res.status === 403)) {
    const sep = targetUrl.includes('?') ? '&' : '?';
    res = await performGetRequest(
      `${targetUrl}${sep}key=${encodeURIComponent(key)}`,
      {},
      profile,
      proxyAccessPassword
    );
  }
  if (!res.ok && protocol === 'anthropic-messages' && (res.status === 401 || res.status === 403)) {
    res = await performGetRequest(
      targetUrl,
      { Authorization: `Bearer ${key}`, 'anthropic-version': '2023-06-01' },
      profile,
      proxyAccessPassword
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`拉取模型列表失败 (${res.status}): ${errText.slice(0, 200) || res.statusText}`);
  }

  const json = (await res.json()) as Record<string, unknown>;
  const models: string[] = [];

  if (Array.isArray(json.data)) {
    for (const item of json.data) {
      if (item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string') {
        models.push((item as { id: string }).id);
      }
    }
  }
  if (Array.isArray(json.models)) {
    for (const item of json.models) {
      if (item && typeof item === 'object' && typeof (item as { name?: unknown }).name === 'string') {
        models.push((item as { name: string }).name.replace(/^models\//, ''));
      }
    }
  }

  return Array.from(new Set(models)).sort((a, b) => a.localeCompare(b));
}

export async function streamChatCompletion(
  profile: ApiProfile,
  messages: PromptPreviewMessage[],
  proxyAccessPassword: string,
  callbacks: StreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  if (!profile.apiKey.trim()) {
    callbacks.onError(new Error('请先在设置里填写当前接口的 API 密钥'));
    return;
  }
  if (!profile.baseUrl.trim()) {
    callbacks.onError(new Error('请先在设置里填写接口地址'));
    return;
  }
  if (!profile.model.trim()) {
    callbacks.onError(new Error('请先在设置里选择或填写模型名称'));
    return;
  }

  const protocol = resolveEffectiveProtocol(profile);
  const key = profile.apiKey.trim();

  let targetUrl = '';
  let headers: Record<string, string> = {};
  let payload: unknown = {};

  if (protocol === 'google-gemini') {
    targetUrl = normalizeGeminiEndpoint(profile.baseUrl, profile.model, profile.stream);
    headers = {
      'Content-Type': 'application/json',
      'x-goog-api-key': key,
    };
    payload = buildGeminiPayload(messages, profile);
  } else if (protocol === 'anthropic-messages') {
    targetUrl = normalizeAnthropicEndpoint(profile.baseUrl);
    headers = {
      'Content-Type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    };
    payload = buildAnthropicPayload(messages, profile);
  } else if (protocol === 'openai-responses') {
    targetUrl = normalizeOpenAiResponsesEndpoint(profile.baseUrl);
    headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
    };
    payload = buildOpenAiResponsesPayload(messages, profile);
  } else {
    targetUrl = normalizeOpenAiChatEndpoint(profile.baseUrl);
    headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
    };
    payload = {
      model: profile.model.trim(),
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      stream: profile.stream,
      temperature: profile.temperature,
      top_p: profile.topP,
      max_tokens: profile.maxTokens,
    };
  }

  try {
    let res = await performRequest(targetUrl, headers, payload, profile, proxyAccessPassword, signal);
    if (!res.ok && protocol === 'google-gemini' && (res.status === 401 || res.status === 403)) {
      const sep = targetUrl.includes('?') ? '&' : '?';
      res = await performRequest(
        `${targetUrl}${sep}key=${encodeURIComponent(key)}`,
        { 'Content-Type': 'application/json' },
        payload,
        profile,
        proxyAccessPassword,
        signal
      );
    }
    if (!res.ok && protocol === 'anthropic-messages' && (res.status === 401 || res.status === 403)) {
      res = await performRequest(
        targetUrl,
        {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
          'anthropic-version': '2023-06-01',
        },
        payload,
        profile,
        proxyAccessPassword,
        signal
      );
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`接口请求失败 (${res.status}): ${errText.slice(0, 400) || res.statusText}`);
    }

    // 非流式返回
    if (!profile.stream || !res.body) {
      const data = await res.json();
      if (protocol === 'google-gemini') {
        const text =
          data?.candidates?.[0]?.content?.parts
            ?.map((p: { text?: string }) => p.text || '')
            .join('') || '';
        callbacks.onDone(text, '');
      } else if (protocol === 'anthropic-messages') {
        const blocks = Array.isArray(data?.content) ? data.content : [];
        const text = blocks
          .filter((b: { type?: string }) => b?.type === 'text')
          .map((b: { text?: string }) => b.text || '')
          .join('');
        const thinking = blocks
          .filter((b: { type?: string }) => b?.type === 'thinking')
          .map((b: { thinking?: string }) => b.thinking || '')
          .join('');
        callbacks.onDone(text, thinking);
      } else if (protocol === 'openai-responses') {
        let text = typeof data?.output_text === 'string' ? data.output_text : '';
        if (!text && Array.isArray(data?.output)) {
          for (const outItem of data.output) {
            if (Array.isArray(outItem?.content)) {
              for (const c of outItem.content) {
                if (typeof c?.text === 'string') text += c.text;
              }
            }
          }
        }
        callbacks.onDone(text, '');
      } else {
        const msg = data?.choices?.[0]?.message;
        const text = msg?.content || '';
        const reasoning = msg?.reasoning_content || '';
        callbacks.onDone(text, reasoning);
      }
      return;
    }

    // SSE 流式读取
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let fullText = '';
    let fullReasoning = '';

    const processLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line || !line.startsWith('data:')) return;
      const dataStr = line.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]') return;

      try {
        const json = JSON.parse(dataStr);
        if (protocol === 'google-gemini') {
          const parts = json?.candidates?.[0]?.content?.parts;
          if (Array.isArray(parts)) {
            let chunkText = '';
            for (const p of parts) {
              if (p?.thought && typeof p.text === 'string') {
                fullReasoning += p.text;
                callbacks.onReasoning?.(fullReasoning);
              } else if (typeof p?.text === 'string') {
                chunkText += p.text;
              }
            }
            if (chunkText) {
              fullText += chunkText;
              callbacks.onToken(fullText, chunkText);
            }
          }
        } else if (protocol === 'anthropic-messages') {
          if (json?.type === 'content_block_delta') {
            const d = json.delta;
            if (d?.type === 'text_delta' && typeof d.text === 'string') {
              fullText += d.text;
              callbacks.onToken(fullText, d.text);
            } else if (d?.type === 'thinking_delta' && typeof d.thinking === 'string') {
              fullReasoning += d.thinking;
              callbacks.onReasoning?.(fullReasoning);
            }
          }
        } else if (protocol === 'openai-responses') {
          if (json?.type === 'response.output_text.delta' && typeof json.delta === 'string') {
            fullText += json.delta;
            callbacks.onToken(fullText, json.delta);
          } else if (
            json?.type === 'response.reasoning_summary_text.delta' &&
            typeof json.delta === 'string'
          ) {
            fullReasoning += json.delta;
            callbacks.onReasoning?.(fullReasoning);
          }
        } else {
          const delta = json?.choices?.[0]?.delta;
          if (delta) {
            if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
              fullReasoning += delta.reasoning_content;
              callbacks.onReasoning?.(fullReasoning);
            }
            if (typeof delta.content === 'string' && delta.content) {
              fullText += delta.content;
              callbacks.onToken(fullText, delta.content);
            }
          }
        }
      } catch {
        // 忽略半包 JSON
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        processLine(line);
      }
    }
    if (buffer.trim()) {
      processLine(buffer);
    }

    callbacks.onDone(fullText, fullReasoning);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      callbacks.onDone('', '');
      return;
    }
    callbacks.onError(err instanceof Error ? err : new Error(String(err)));
  }
}

export async function testApiConnection(
  profile: ApiProfile,
  proxyAccessPassword: string
): Promise<string> {
  return new Promise((resolve, reject) => {
    const testProfile: ApiProfile = { ...profile, stream: false, maxTokens: 32 };
    streamChatCompletion(
      testProfile,
      [{ role: 'user', content: '请只回复 OK' }],
      proxyAccessPassword,
      {
        onToken: () => {},
        onDone: (text) => resolve(text || '连接成功（返回空内容）'),
        onError: (err) => reject(err),
      }
    );
  });
}
