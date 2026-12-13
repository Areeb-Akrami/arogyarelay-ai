export interface LocalModelStatus {
  enabled: boolean;
  available: boolean;
  provider: 'ollama';
  baseUrl: string;
  selectedModel: string | null;
  availableModels: string[];
  message: string;
}

interface OllamaTagsResponse {
  models?: Array<{
    name?: string;
    model?: string;
    details?: {
      families?: string[];
      parameter_size?: string;
    };
  }>;
}

interface OllamaChatResponse {
  model?: string;
  message?: {
    role?: string;
    content?: string;
  };
  error?: string;
}

const PREFERRED_TEXT_MODELS = [
  'qwen2.5:3b',
  'llama3.2:3b',
  'gemma3:4b',
  'qwen2.5:7b',
  'qwen2.5:latest',
  'llama3.1:8b',
  'mistral:latest',
];

const STATUS_CACHE_TTL_MS = 5000;
let cachedStatus: { at: number; baseUrl: string; configuredModel: string; value: LocalModelStatus } | null =
  null;

function getBaseUrl(): string {
  return (process.env['OLLAMA_BASE_URL']?.trim() || 'http://127.0.0.1:11434').replace(/\/$/, '');
}

function getConfiguredModel(): string {
  return process.env['OLLAMA_MODEL']?.trim() || '';
}

function isLocalModelEnabled(): boolean {
  return process.env['LOCAL_LLM_ENABLED']?.trim().toLowerCase() !== 'false';
}

function selectPreferredModel(installedNames: string[], configuredModel: string): string | null {
  if (configuredModel) {
    return installedNames.includes(configuredModel) ? configuredModel : configuredModel;
  }
  for (const preferred of PREFERRED_TEXT_MODELS) {
    if (installedNames.includes(preferred)) {
      return preferred;
    }
  }
  const nonVisionOnly = installedNames.find((name) => !name.toLowerCase().startsWith('moondream'));
  return nonVisionOnly ?? installedNames[0] ?? null;
}

/**
 * Probes the local Ollama runtime (if enabled) to discover availability and installed text models.
 */
export async function getLocalModelStatus(forceRefresh = false): Promise<LocalModelStatus> {
  const baseUrl = getBaseUrl();
  const configuredModel = getConfiguredModel();

  if (!isLocalModelEnabled()) {
    return {
      enabled: false,
      available: false,
      provider: 'ollama',
      baseUrl,
      selectedModel: null,
      availableModels: [],
      message: 'Local model fallback disabled via LOCAL_LLM_ENABLED=false.',
    };
  }

  const now = Date.now();
  if (
    !forceRefresh &&
    cachedStatus &&
    cachedStatus.baseUrl === baseUrl &&
    cachedStatus.configuredModel === configuredModel &&
    now - cachedStatus.at < STATUS_CACHE_TTL_MS
  ) {
    return cachedStatus.value;
  }

  try {
    const resp = await fetch(`${baseUrl}/api/tags`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const payload = (await resp.json()) as OllamaTagsResponse;
    const availableModels = (payload.models ?? [])
      .map((m) => (m.name || m.model || '').trim())
      .filter(Boolean);

    const selectedModel = selectPreferredModel(availableModels, configuredModel);
    const available = Boolean(selectedModel && (availableModels.length > 0 || configuredModel));

    const status: LocalModelStatus = {
      enabled: true,
      available,
      provider: 'ollama',
      baseUrl,
      selectedModel,
      availableModels,
      message: available
        ? `Ollama ready at ${baseUrl} (active fallback model: ${selectedModel}).`
        : `Ollama running at ${baseUrl}, but no local text models are installed.`,
    };
    cachedStatus = { at: now, baseUrl, configuredModel, value: status };
    return status;
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'connection failed';
    const status: LocalModelStatus = {
      enabled: true,
      available: false,
      provider: 'ollama',
      baseUrl,
      selectedModel: configuredModel || null,
      availableModels: [],
      message: `Local Ollama runtime unavailable at ${baseUrl} (${reason}).`,
    };
    cachedStatus = { at: now, baseUrl, configuredModel, value: status };
    return status;
  }
}

export async function generateWithOllama(params: {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  jsonMode?: boolean;
  maxTokens?: number;
}): Promise<{ text: string; model: string }> {
  const status = await getLocalModelStatus();
  if (!status.enabled) {
    throw new Error('Local model fallback is disabled.');
  }
  if (!status.available || !status.selectedModel) {
    throw new Error(status.message);
  }

  const timeoutMs = Number(process.env['LOCAL_LLM_TIMEOUT_MS'] || 45000);
  const resp = await fetch(`${status.baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: status.selectedModel,
      stream: false,
      keep_alive: '15m',
      ...(params.jsonMode ? { format: 'json' } : {}),
      options: {
        temperature: 0.2,
        num_ctx: 2048,
        num_predict: params.maxTokens ?? 300,
      },
      messages: params.messages,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!resp.ok) {
    const errBody = await resp.text().catch(() => '');
    throw new Error(`Ollama API returned HTTP ${resp.status}: ${errBody.slice(0, 200)}`);
  }

  const data = (await resp.json()) as OllamaChatResponse;
  if (data.error) {
    throw new Error(`Ollama error: ${data.error}`);
  }

  const text = (data.message?.content ?? '').trim();
  if (!text) {
    throw new Error(`Ollama model "${status.selectedModel}" returned an empty response.`);
  }

  return {
    text,
    model: data.model || status.selectedModel,
  };
}
