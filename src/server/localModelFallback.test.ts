import test from 'node:test';
import assert from 'node:assert/strict';
import {
  runConversationalIntakeTurn,
  simplifyVerifiedGuidance,
} from './geminiService.ts';

function withTempEnv(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<void>,
): Promise<void> {
  const prev: Record<string, string | undefined> = {};
  for (const key of Object.keys(overrides)) {
    prev[key] = process.env[key];
    if (overrides[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = overrides[key];
    }
  }
  return fn().finally(() => {
    for (const key of Object.keys(overrides)) {
      if (prev[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = prev[key];
      }
    }
  });
}

test('falls back to local Ollama model when Gemini API key fails on intake turn', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/tags')) {
      return new Response(JSON.stringify({ models: [{ name: 'qwen2.5:3b' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/api/chat')) {
      return new Response(
        JSON.stringify({
          model: 'qwen2.5:3b',
          message: {
            content: JSON.stringify({
              reply: 'Please seek emergency medical care immediately and confirm your exact shelter name.',
              readyForConfirmation: false,
              personName: '',
              ageGroup: 'Elderly (65+)',
              locationText: 'Belagavi school camp',
              district: 'Belagavi',
              shelterInfo: 'Belagavi school camp',
              reportedConcern: 'Severe difficulty breathing',
              warningSigns: ['Severe difficulty breathing'],
              vulnerabilities: ['Elderly person (65+)'],
              affectedCount: 1,
              contactDetails: '',
            }),
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    // Fail any outbound Gemini request deterministically
    return new Response(JSON.stringify({ error: { message: 'API key not valid' } }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await withTempEnv(
      {
        GEMINI_API_KEY: 'INVALID_TEST_KEY',
        OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
        OLLAMA_MODEL: 'qwen2.5:3b',
        LOCAL_LLM_ENABLED: 'true',
      },
      async () => {
        const result = await runConversationalIntakeTurn({
          language: 'en',
          messages: [
            {
              role: 'user',
              text: 'My elderly mother in Belagavi school camp is having severe difficulty breathing.',
            },
          ],
        });

        assert.equal(result.providerUsed, 'ollama');
        assert.equal(result.modelUsed, 'qwen2.5:3b');
        assert.equal(result.immediateEmergencyWarning, true);
        assert.equal(result.extractedDraft.district, 'Belagavi');
        assert.match(result.fallbackNotice ?? '', /local model/i);
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('falls back to local Ollama model when Gemini fails on guidance simplification', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/tags')) {
      return new Response(JSON.stringify({ models: [{ name: 'qwen2.5:3b' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/api/chat')) {
      return new Response(
        JSON.stringify({
          model: 'qwen2.5:3b',
          message: {
            content: '• Use bottled or boiled water for at least 1 minute.\n• Avoid floodwater.',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), {
      status: 429,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await withTempEnv(
      {
        GEMINI_API_KEY: 'INVALID_TEST_KEY',
        OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
        OLLAMA_MODEL: 'qwen2.5:3b',
        LOCAL_LLM_ENABLED: 'true',
      },
      async () => {
        const result = await simplifyVerifiedGuidance({
          title: 'Safe Water',
          body: 'Boil water for at least 1 minute.',
          sourceOrganization: 'World Health Organization (WHO)',
          sourceUrl: 'https://www.who.int/health-topics/floods',
          targetLanguage: 'en',
          mode: 'simplify',
        });

        assert.equal(result.providerUsed, 'ollama');
        assert.equal(result.modelUsed, 'qwen2.5:3b');
        assert.match(result.adaptedText, /boiled water/i);
        assert.match(result.disclaimer, /local Ollama model qwen2\.5:3b/);
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('falls back to deterministic extractor if both Gemini and Ollama fail', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error('Network unreachable');
  }) as typeof fetch;

  try {
    await withTempEnv(
      {
        GEMINI_API_KEY: 'INVALID_TEST_KEY',
        OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
        LOCAL_LLM_ENABLED: 'true',
      },
      async () => {
        const result = await runConversationalIntakeTurn({
          language: 'en',
          messages: [{ role: 'user', text: 'We are in Kodagu and need insulin.' }],
        });

        assert.equal(result.providerUsed, 'deterministic_fallback');
        assert.equal(result.extractedDraft.district, 'Kodagu');
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
