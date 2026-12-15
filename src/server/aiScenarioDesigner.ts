import { sanitizeScenarioSpec } from '../engine/index.ts';
import type { AnomalyType, DomainType, ScenarioSpecification } from '../engine/types.ts';
import {
  ALLOWED_GEMINI_FAST_MODELS,
  ALLOWED_OPENAI_MINI_NANO_MODELS,
  requestError,
  type QuotaGovernor,
} from './quotaGovernor.ts';

export type AiProviderMode = 'openai' | 'gemini' | 'offline';

export interface DesignScenarioRequest {
  prompt: string;
  provider?: AiProviderMode;
  model?: string;
  preferredDomain?: DomainType;
  preferredRowCount?: number;
  seed?: string;
}

export interface DesignScenarioResponse {
  spec: ScenarioSpecification;
  providerUsed: AiProviderMode;
  modelUsed: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

const SYSTEM_PROMPT = `You are the AI Scenario Designer for "Simulated Universe", a deterministic synthetic data and software test factory.
Your job is ONLY to design a structured Scenario Specification JSON (rules, domain, persona mix, anomaly injection rates, comparison configuration).
You do NOT generate raw dataset rows and you NEVER invent Ground Truth answers — a separate deterministic engine generates rows and calculates Ground Truth independently.

Return ONLY valid JSON matching this schema:
{
  "id": "short-kebab-id",
  "name": "Concise human-readable scenario title",
  "objective": "Clear software testing objective",
  "domain": "sales" | "accounting" | "inventory" | "customers",
  "rowCount": number between 100 and 100000,
  "seed": "deterministic-seed-string",
  "currency": "USD" | "THB" | "EUR" | "GBP",
  "dateRange": { "start": "YYYY-MM-DD", "end": "YYYY-MM-DD" },
  "personas": [
    { "archetype": "standard_customer" | "accountant" | "shop_owner" | "non_technical_user" | "erroneous_user", "weight": 0.0-1.0 }
  ],
  "anomalies": [
    {
      "type": "balanced_total_mismatch" | "amount_mismatch" | "row_column_swap" | "decimal_precision" | "refund_record" | "duplicate_record" | "missing_data" | "mixed_date_format" | "type_mismatch" | "unexpected_behavior",
      "enabled": true | false,
      "rate": fraction 0.005-0.15 OR integer pair count for balanced_total_mismatch,
      "severity": "low" | "medium" | "high" | "critical",
      "description": "Why this anomaly tests the target system"
    }
  ],
  "comparison": {
    "enabled": true | false,
    "shuffleRows": true | false,
    "swapColumns": true | false,
    "dropRowRate": 0.0-0.05,
    "addRowRate": 0.0-0.05,
    "balancedDriftPairs": integer 0-25
  },
  "tags": ["tag1", "tag2"]
}`;

/**
 * Explicit offline rule-based compiler (0 API calls, 0 tokens).
 * Only invoked when the caller explicitly selects provider === "offline".
 */
export function compileOfflineScenarioSpec(req: DesignScenarioRequest): DesignScenarioResponse {
  const lower = req.prompt.toLowerCase();
  let domain: DomainType = req.preferredDomain ?? 'sales';
  if (!req.preferredDomain) {
    if (lower.includes('account') || lower.includes('ledger') || lower.includes('debit') || lower.includes('บัญชี')) {
      domain = 'accounting';
    } else if (lower.includes('stock') || lower.includes('inventory') || lower.includes('warehouse') || lower.includes('สต๊อก')) {
      domain = 'inventory';
    } else if (lower.includes('customer') || lower.includes('onboarding') || lower.includes('ลูกค้า')) {
      domain = 'customers';
    }
  }

  let rowCount = req.preferredRowCount ?? 500;
  const rowMatch = req.prompt.match(
    /(\d{1,3}(?:,\d{3})+|\d{2,6})\s*(?:[a-z-]+\s+){0,2}(?:rows?|records?|items?|entries|invoices?|transactions?|รายการ)/i
  );
  if (rowMatch) {
    const parsedRows = Number(rowMatch[1].replace(/,/g, ''));
    if (Number.isFinite(parsedRows) && parsedRows >= 10 && parsedRows <= 100000) {
      rowCount = parsedRows;
    }
  }

  const currency: 'USD' | 'THB' | 'EUR' | 'GBP' =
    lower.includes('thb') || lower.includes('baht') || lower.includes('ygg') || lower.includes('บาท')
      ? 'THB'
      : lower.includes('eur')
        ? 'EUR'
        : lower.includes('gbp')
          ? 'GBP'
          : 'USD';

  const allAnomalyTypes: AnomalyType[] = [
    'balanced_total_mismatch',
    'amount_mismatch',
    'decimal_precision',
    'refund_record',
    'duplicate_record',
    'missing_data',
    'mixed_date_format',
    'type_mismatch',
    'row_column_swap',
    'unexpected_behavior',
  ];

  const anomalies = allAnomalyTypes.map((type) => ({
    type,
    enabled: true,
    rate:
      type === 'balanced_total_mismatch'
        ? Math.max(2, Math.min(15, Math.round(rowCount / 200)))
        : type === 'row_column_swap'
          ? 1
          : 0.02,
    severity:
      type === 'balanced_total_mismatch'
        ? ('critical' as const)
        : type === 'amount_mismatch' || type === 'duplicate_record' || type === 'missing_data' || type === 'type_mismatch'
          ? ('high' as const)
          : type === 'unexpected_behavior'
            ? ('low' as const)
            : ('medium' as const),
  }));

  const slug = req.prompt
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);

  const spec = sanitizeScenarioSpec({
    id: `offline-${slug || domain}-${Date.now().toString(36)}`,
    name: req.prompt.trim().slice(0, 72) || `${domain.toUpperCase()} Deterministic Scenario`,
    objective: req.prompt.trim() || 'Offline deterministic synthetic data test specification.',
    domain,
    rowCount,
    seed: req.seed?.trim() || `OFFLINE-${domain.toUpperCase()}-2026`,
    currency,
    dateRange: { start: '2026-01-01', end: '2026-12-31' },
    personas: [
      { archetype: 'standard_customer', weight: 0.35 },
      { archetype: 'accountant', weight: 0.2 },
      { archetype: 'shop_owner', weight: 0.2 },
      { archetype: 'non_technical_user', weight: 0.15 },
      { archetype: 'erroneous_user', weight: 0.1 },
    ],
    anomalies,
    comparison: {
      enabled: true,
      shuffleRows: true,
      swapColumns: true,
      dropRowRate: 0.01,
      addRowRate: 0.01,
      balancedDriftPairs: Math.max(2, Math.min(15, Math.round(rowCount / 250))),
    },
    designedBy: 'custom',
    tags: ['offline-compiled', domain],
  });

  return {
    spec,
    providerUsed: 'offline',
    modelUsed: 'deterministic-rule-compiler',
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
  };
}

export const MAX_OUTPUT_TOKENS = 2048;

export async function designScenarioWithProvider(
  req: DesignScenarioRequest,
  governor: QuotaGovernor,
  transport: typeof fetch = fetch
): Promise<DesignScenarioResponse> {
  const provider = req.provider ?? 'offline';
  if (provider === 'offline') return compileOfflineScenarioSpec(req);
  if (provider !== 'openai' && provider !== 'gemini') throw requestError(400, 'Unknown AI provider.');
  if (process.env.AI_PROVIDER !== provider) throw requestError(403, 'This AI provider is disabled on the server.');

  const openai = provider === 'openai';
  const allowedModels: readonly string[] = openai ? ALLOWED_OPENAI_MINI_NANO_MODELS : ALLOWED_GEMINI_FAST_MODELS;
  const model = (openai ? process.env.OPENAI_MODEL : process.env.GEMINI_MODEL)?.trim() || allowedModels[0];
  if (!allowedModels.includes(model) || (req.model !== undefined && req.model !== model)) {
    throw requestError(400, 'The requested model is outside the server allowlist.');
  }

  const apiKey = (openai ? process.env.OPENAI_API_KEY : process.env.GEMINI_API_KEY)?.trim();
  if (!apiKey) throw requestError(503, 'The server has no key for the selected provider.');
  const userPrompt = [
    req.prompt.slice(0, 1500).trim(),
    req.preferredDomain ? `Preferred domain: ${req.preferredDomain}` : '',
    req.preferredRowCount ? `Target row count: ${req.preferredRowCount}` : '',
    req.seed ? `Required deterministic seed: ${req.seed.slice(0, 80)}` : '',
  ].filter(Boolean).join('\n');
  const headers = new Headers({ 'Content-Type': 'application/json' });
  headers.set(openai ? 'Authorization' : 'x-goog-api-key', openai ? `Bearer ${apiKey}` : apiKey);
  const endpoint = openai ? 'https://api.openai.com/v1' : 'https://generativelanguage.googleapis.com/v1beta';
  const modelPath = `${endpoint}/models/${model}`;
  const body = JSON.stringify(openai ? {
    model,
    max_completion_tokens: MAX_OUTPUT_TOKENS,
    reasoning_effort: 'none',
    n: 1,
    store: false,
    response_format: { type: 'json_object' },
    messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: userPrompt }],
  } : {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig: {
      candidateCount: 1,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
      responseMimeType: 'application/json',
    },
  });
  // Reserve the entire request in bytes plus protocol framing headroom.
  const settle = governor.reserve(Buffer.byteLength(body, 'utf8') + 1024, MAX_OUTPUT_TOKENS);
  const call = async (url: string, requestBody?: string) => {
    const response = await transport(url, {
      method: requestBody ? 'POST' : 'GET', body: requestBody, headers,
      redirect: 'error', signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      throw requestError(response.status === 429 ? 429 : 502, `${provider} returned HTTP ${response.status}.`);
    }
    return response.json();
  };

  let attempted = false;
  let spec: ScenarioSpecification | undefined;
  let usage: DesignScenarioResponse['usage'] | undefined;
  try {
    const metadata = await call(modelPath);
    const verified = openai ? metadata.id === model :
      metadata.name === `models/${model}` && metadata.supportedGenerationMethods?.includes('generateContent');
    if (!verified) throw requestError(502, 'The provider did not verify the configured model.');

    attempted = true;
    const response = await call(openai ? `${endpoint}/chat/completions` : `${modelPath}:generateContent`, body);
    const meta = openai ? response.usage : response.usageMetadata;
    if (meta) {
      usage = openai ? {
        promptTokens: meta.prompt_tokens,
        completionTokens: meta.completion_tokens,
        totalTokens: meta.total_tokens,
      } : {
        promptTokens: meta.promptTokenCount,
        completionTokens: (meta.candidatesTokenCount ?? 0) + (meta.thoughtsTokenCount ?? 0),
        totalTokens: meta.totalTokenCount,
      };
    }

    const rawText = openai ? response.choices?.[0]?.message?.content :
      response.candidates?.[0]?.content?.parts?.filter((part: { thought?: boolean }) => !part.thought)
        .map((part: { text?: string }) => part.text ?? '').join('');
    if (typeof rawText !== 'string') throw requestError(502, 'The provider returned no scenario JSON.');
    const parsed = JSON.parse(rawText) as Partial<ScenarioSpecification>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !parsed.domain || !parsed.name) {
      throw requestError(502, 'The provider returned an invalid scenario.');
    }
    spec = sanitizeScenarioSpec({
      ...parsed,
      ...(req.preferredDomain ? { domain: req.preferredDomain } : {}),
      ...(req.preferredRowCount ? { rowCount: req.preferredRowCount } : {}),
      ...(req.seed ? { seed: req.seed } : {}),
      designedBy: provider,
    });
  } catch (err) {
    if (err && typeof err === 'object' && 'statusCode' in err) throw err;
    throw requestError(502, 'The provider request did not return a usable scenario.');
  } finally {
    usage = settle({ provider, model, scenarioName: spec?.name ?? '' }, attempted, usage, Boolean(spec));
  }

  return { spec, providerUsed: provider, modelUsed: model, usage };
}
