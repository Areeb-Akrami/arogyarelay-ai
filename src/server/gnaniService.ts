export interface GnaniIntegrationStatus {
  configured: boolean;
  provider: 'gnani';
  baseUrl: string;
  missingEnvVars: string[];
  supportedLanguages: string[];
  message: string;
}

export function getGnaniStatus(): GnaniIntegrationStatus {
  const apiKey = process.env['GNANI_API_KEY']?.trim() ?? '';
  const accessKey = process.env['GNANI_ACCESS_KEY']?.trim() ?? '';
  const baseUrl = process.env['GNANI_BASE_URL']?.trim() || 'https://asr.gnani.ai';
  const isVachSingleKey = apiKey.startsWith('vach_');

  const missingEnvVars: string[] = [];
  if (!apiKey) missingEnvVars.push('GNANI_API_KEY');
  if (!isVachSingleKey && !accessKey) missingEnvVars.push('GNANI_ACCESS_KEY');

  const configured = missingEnvVars.length === 0;

  return {
    configured,
    provider: 'gnani',
    baseUrl,
    missingEnvVars,
    supportedLanguages: ['kn-IN', 'hi-IN', 'en-IN'],
    message: configured
      ? 'Gnani.ai API credentials detected. Primary voice pipeline active.'
      : `Gnani.ai credentials not configured (${missingEnvVars.join(', ')}). Transparently using configured fallback voice pipeline.`,
  };
}

const GNANI_LANG_MAP: Record<string, string> = {
  kn: 'kn-IN',
  hi: 'hi-IN',
  en: 'en-IN',
};

/**
 * Genuine Gnani.ai REST transcription call when credentials are configured.
 * Never fabricates a successful Gnani.ai response when unconfigured or unreachable.
 */
export async function transcribeWithGnani(params: {
  audioBuffer: Buffer;
  mimeType: string;
  language: 'en' | 'kn' | 'hi';
}): Promise<{ transcript: string; provider: 'gnani' }> {
  const status = getGnaniStatus();
  if (!status.configured) {
    throw new Error(
      `Gnani.ai is not configured (missing: ${status.missingEnvVars.join(', ')}).`,
    );
  }

  const apiKey = process.env['GNANI_API_KEY']!;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-api-key': apiKey,
    ...(apiKey.startsWith('vach_')
      ? { Authorization: `Bearer ${apiKey}` }
      : { 'x-access-key': process.env['GNANI_ACCESS_KEY']! }),
  };

  const endpoint = `${status.baseUrl.replace(/\/$/, '')}/v1/speech:recognize`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      config: {
        encoding: params.mimeType.includes('wav') ? 'LINEAR16' : 'WEBM_OPUS',
        languageCode: GNANI_LANG_MAP[params.language] ?? 'en-IN',
      },
      audio: {
        content: params.audioBuffer.toString('base64'),
      },
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Gnani.ai API returned HTTP ${response.status}: ${errText.slice(0, 200)}`);
  }

  const payload = (await response.json()) as {
    transcript?: string;
    results?: Array<{ alternatives?: Array<{ transcript?: string }> }>;
  };

  const transcript =
    payload.transcript ??
    payload.results?.[0]?.alternatives?.[0]?.transcript ??
    '';

  if (!transcript.trim()) {
    throw new Error('Gnani.ai returned an empty transcript.');
  }

  return { transcript: transcript.trim(), provider: 'gnani' };
}

export async function synthesizeWithGnani(params: {
  text: string;
  language: 'en' | 'kn' | 'hi';
}): Promise<{ audioBase64: string; mimeType: string; provider: 'gnani' }> {
  const apiKey = process.env['GNANI_API_KEY']?.trim() ?? '';
  const isVach = apiKey.startsWith('vach_');
  const ttsUrl =
    process.env['GNANI_TTS_URL']?.trim() ||
    (isVach ? 'https://api.vachana.ai/api/v1/tts/inference' : '');
  const status = getGnaniStatus();
  if (!status.configured || !ttsUrl) {
    throw new Error('Gnani.ai TTS endpoint or credentials are not configured.');
  }

  const headers: Record<string, string> = isVach
    ? {
        'Content-Type': 'application/json',
        'X-API-Key-ID': apiKey,
      }
    : {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'x-access-key': process.env['GNANI_ACCESS_KEY']!,
      };

  const payload = isVach
    ? {
        text: params.text.slice(0, 790),
        voice: 'Shivani',
        model: 'timbre-v3.0',
        language: GNANI_LANG_MAP[params.language] ?? 'en-IN',
        audio_config: {
          sample_rate: 24000,
          encoding: 'linear_pcm',
          container: 'wav',
        },
      }
    : {
        text: params.text,
        language: GNANI_LANG_MAP[params.language] ?? 'en-IN',
      };

  const response = await fetch(ttsUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Gnani.ai TTS returned HTTP ${response.status}: ${errText.slice(0, 160)}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  return {
    audioBase64: Buffer.from(arrayBuffer).toString('base64'),
    mimeType: response.headers.get('content-type') || 'audio/wav',
    provider: 'gnani',
  };
}
