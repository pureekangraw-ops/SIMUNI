import { afterEach, describe, expect, it, vi } from 'vitest';
import { designScenarioWithProvider, MAX_OUTPUT_TOKENS } from '../src/server/aiScenarioDesigner.ts';
import { ALLOWED_GEMINI_FAST_MODELS, ALLOWED_OPENAI_MINI_NANO_MODELS, QuotaGovernor } from '../src/server/quotaGovernor.ts';

const prompt = 'Generate 100 sales rows';
const openai = ALLOWED_OPENAI_MINI_NANO_MODELS[0];
const gemini = ALLOWED_GEMINI_FAST_MODELS[0];
const scenario = JSON.stringify({ name: 'Synthetic mock', domain: 'sales' });

afterEach(() => vi.unstubAllEnvs());

describe('provider transport (mock only)', () => {
  it('defaults offline even when both keys and an online provider are configured', async () => {
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', 'mock');
    vi.stubEnv('GEMINI_API_KEY', 'mock');
    const transport = vi.fn<typeof fetch>();
    const gov = new QuotaGovernor(0, 0);
    expect((await designScenarioWithProvider({ prompt }, gov, transport)).providerUsed).toBe('offline');
    expect((await designScenarioWithProvider({ prompt, provider: 'offline' }, gov, transport)).usage.totalTokens).toBe(0);
    expect(transport).not.toHaveBeenCalled();
    expect(gov.getSnapshot().requestCount).toBe(0);
  });

  it('blocks disabled providers, mismatched models and insufficient budget without dispatch', async () => {
    vi.stubEnv('AI_PROVIDER', 'offline');
    vi.stubEnv('OPENAI_API_KEY', 'mock');
    vi.stubEnv('OPENAI_BASE_URL', 'https://example.test');
    const transport = vi.fn<typeof fetch>();
    const gov = new QuotaGovernor(2, 100);
    await expect(designScenarioWithProvider({ prompt, provider: 'openai' }, gov, transport)).rejects.toMatchObject({ statusCode: 403 });
    vi.stubEnv('AI_PROVIDER', 'openai');
    await expect(designScenarioWithProvider({ prompt, provider: 'openai', model: 'unapproved' }, gov, transport)).rejects.toMatchObject({ statusCode: 400 });
    await expect(designScenarioWithProvider({ prompt, provider: 'openai' }, gov, transport)).rejects.toMatchObject({ statusCode: 429 });
    expect(transport).not.toHaveBeenCalled();
  });

  it('pins the OpenAI endpoint and model; concurrent generation cannot bypass the reservation', async () => {
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', 'mock');
    vi.stubEnv('OPENAI_BASE_URL', 'https://example.test');
    let allowLookup: (response: Response) => void;
    const transport = vi.fn<typeof fetch>()
      .mockImplementationOnce(() => new Promise(resolve => { allowLookup = resolve; }))
      .mockResolvedValueOnce(Response.json({
        choices: [{ message: { content: scenario } }],
        usage: { prompt_tokens: 900, completion_tokens: 90, total_tokens: 990 },
      }));
    const gov = new QuotaGovernor(2, 20000);
    const first = designScenarioWithProvider({ prompt, provider: 'openai' }, gov, transport);
    await expect(designScenarioWithProvider({ prompt, provider: 'openai' }, gov, transport)).rejects.toMatchObject({ statusCode: 429 });
    allowLookup!(Response.json({ id: openai }));
    expect((await first).usage.totalTokens).toBe(990);
    expect(transport.mock.calls.map(call => call[0])).toEqual([
      `https://api.openai.com/v1/models/${openai}`, 'https://api.openai.com/v1/chat/completions',
    ]);
    const options = transport.mock.calls[1][1]!;
    expect(options.redirect).toBe('error');
    expect(JSON.parse(String(options.body))).toMatchObject({ model: openai, max_completion_tokens: MAX_OUTPUT_TOKENS, n: 1 });
    expect(gov.getSnapshot()).toMatchObject({ requestCount: 2, reservedRequests: 0, totalTokens: 990 });
  });

  it('charges failed generation conservatively, never retries and redacts upstream errors', async () => {
    vi.stubEnv('AI_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'mock');
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ name: `models/${gemini}`, supportedGenerationMethods: ['generateContent'] }))
      .mockResolvedValueOnce(new Response('private response body', { status: 429 }));
    const gov = new QuotaGovernor(2, 20000);
    await expect(designScenarioWithProvider({ prompt, provider: 'gemini' }, gov, transport)).rejects.toThrow(/^gemini returned HTTP 429\.$/);
    expect(transport).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(transport.mock.calls[1][1]?.body))).toMatchObject({
      generationConfig: { candidateCount: 1, maxOutputTokens: MAX_OUTPUT_TOKENS, thinkingConfig: { thinkingLevel: 'MINIMAL' } },
    });
    expect(gov.getSnapshot()).toMatchObject({ requestCount: 2, reservedTokens: 0 });
    expect(gov.getSnapshot().totalTokens).toBeGreaterThan(MAX_OUTPUT_TOKENS);
  });

  it('accounts for Gemini thinking and reports model lookup failure without sending a prompt', async () => {
    vi.stubEnv('AI_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'mock');
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ name: `models/${gemini}`, supportedGenerationMethods: ['generateContent'] }))
      .mockResolvedValueOnce(Response.json({
        candidates: [{ content: { parts: [{ text: scenario }] } }],
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 30, totalTokenCount: 150 },
      }));
    const gov = new QuotaGovernor(3, 20000);
    await expect(designScenarioWithProvider({ prompt, provider: 'gemini' }, gov, transport)).rejects.toMatchObject({ statusCode: 502 });
    expect(gov.getSnapshot()).toMatchObject({ requestCount: 1, totalTokens: 0 });
    expect((await designScenarioWithProvider({ prompt, provider: 'gemini' }, gov, transport)).usage.completionTokens).toBe(50);
    expect(gov.getSnapshot()).toMatchObject({ requestCount: 3, totalTokens: 150 });
  });

  it('reconciles malformed-response usage and suspends after a provider exceeds its reservation', async () => {
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', 'mock');
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ id: openai }))
      .mockResolvedValueOnce(Response.json({
        choices: [{ message: { content: '{' } }],
        usage: { prompt_tokens: 10, completion_tokens: MAX_OUTPUT_TOKENS + 1, total_tokens: MAX_OUTPUT_TOKENS + 11 },
      }));
    const gov = new QuotaGovernor(25, 50000);
    await expect(designScenarioWithProvider({ prompt, provider: 'openai' }, gov, transport)).rejects.toThrow(/suspended/);
    expect(gov.getSnapshot().totalTokens).toBe(MAX_OUTPUT_TOKENS + 11);
    await expect(designScenarioWithProvider({ prompt, provider: 'openai' }, gov, transport)).rejects.toMatchObject({ statusCode: 429 });
    expect(transport).toHaveBeenCalledTimes(2);
  });
});
