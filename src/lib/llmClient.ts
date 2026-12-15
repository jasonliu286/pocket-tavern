import type { ApiProfile, PromptPreviewMessage } from '../types/tavern';

export interface StreamCallbacks {
  onToken: (fullText: string, delta: string) => void;
  onReasoning?: (fullReasoning: string) => void;
  onDone: (finalText: string, finalReasoning: string) => void;
  onError: (err: Error) => void;
}

function normalizeOpenAiEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  if (/\/v1$/i.test(trimmed)) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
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

export async function streamChatCompletion(
  profile: ApiProfile,
  messages: PromptPreviewMessage[],
  proxyAccessPassword: string,
  callbacks: StreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  if (!profile.apiKey.trim()) {
    callbacks.onError(new Error('请先在设置里填写当前接口的 API Key'));
    return;
  }
  if (!profile.baseUrl.trim()) {
    callbacks.onError(new Error('请先在设置里填写接口 Base URL'));
    return;
  }

  const isGeminiNative = profile.kind === 'gemini-native';
  const targetUrl = isGeminiNative
    ? normalizeGeminiEndpoint(profile.baseUrl, profile.model, profile.stream)
    : normalizeOpenAiEndpoint(profile.baseUrl);

  const headers: Record<string, string> = isGeminiNative
    ? {
        'Content-Type': 'application/json',
        'x-goog-api-key': profile.apiKey.trim(),
      }
    : {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${profile.apiKey.trim()}`,
      };

  const payload = isGeminiNative
    ? buildGeminiPayload(messages, profile)
    : {
        model: profile.model.trim(),
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        stream: profile.stream,
        temperature: profile.temperature,
        top_p: profile.topP,
        max_tokens: profile.maxTokens,
      };

  try {
    let res = await performRequest(targetUrl, headers, payload, profile, proxyAccessPassword, signal);
    if (!res.ok && isGeminiNative && (res.status === 401 || res.status === 403)) {
      const sep = targetUrl.includes('?') ? '&' : '?';
      res = await performRequest(
        `${targetUrl}${sep}key=${encodeURIComponent(profile.apiKey.trim())}`,
        { 'Content-Type': 'application/json' },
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
      if (isGeminiNative) {
        const text =
          data?.candidates?.[0]?.content?.parts
            ?.map((p: { text?: string }) => p.text || '')
            .join('') || '';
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
        if (isGeminiNative) {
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

function normalizeGeminiModelsEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/models$/i.test(trimmed)) return trimmed;
  if (/\/v1beta$/i.test(trimmed) || /\/v1$/i.test(trimmed)) {
    return `${trimmed}/models`;
  }
  return `${trimmed}/v1beta/models`;
}

function normalizeOpenAiModelsEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/models$/i.test(trimmed)) return trimmed;
  if (/\/chat\/completions$/i.test(trimmed)) {
    return trimmed.replace(/\/chat\/completions$/i, '/models');
  }
  if (/\/v1$/i.test(trimmed)) return `${trimmed}/models`;
  return `${trimmed}/v1/models`;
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

  const isGeminiNative = profile.kind === 'gemini-native';
  const targetUrl = isGeminiNative
    ? normalizeGeminiModelsEndpoint(profile.baseUrl)
    : normalizeOpenAiModelsEndpoint(profile.baseUrl);

  const key = profile.apiKey.trim();
  const headers: Record<string, string> = isGeminiNative
    ? { 'x-goog-api-key': key }
    : { Authorization: `Bearer ${key}` };

  let res = await performGetRequest(targetUrl, headers, profile, proxyAccessPassword);

  // 部分 Gemini 中转站偏好 ?key=... 或 Bearer
  if (!res.ok && isGeminiNative && (res.status === 401 || res.status === 403)) {
    const sep = targetUrl.includes('?') ? '&' : '?';
    res = await performGetRequest(
      `${targetUrl}${sep}key=${encodeURIComponent(key)}`,
      {},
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
