import { GoogleGenAI, Type } from '@google/genai';
import { sanitizeScenarioSpec } from '../engine/index.ts';
import type { AnomalyType, DomainType, ScenarioSpecification } from '../engine/types.ts';
import {
  ALLOWED_GEMINI_FAST_MODELS,
  ALLOWED_OPENAI_MINI_NANO_MODELS,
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
 * Validates OPENAI_BASE_URL to prevent SSRF to loopback/private/link-local hosts.
 */
function resolveSafeOpenAiBaseUrl(): string {
  const raw = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').trim();
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Invalid OPENAI_BASE_URL configuration.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('OPENAI_BASE_URL must use https://.');
  }

  const host = parsed.hostname.toLowerCase();
  const blockedPatterns = [
    /^localhost$/,
    /^127\./,
    /^10\./,
    /^192\.168\./,
    /^169\.254\./,
    /^172\.(1[6-9]|2\d|3[0-1])\./,
    /^\[?::1\]?$/,
    /^0\.0\.0\.0$/,
  ];
  if (blockedPatterns.some((re) => re.test(host))) {
    throw new Error('OPENAI_BASE_URL cannot target private or loopback network addresses.');
  }

  return parsed.toString().replace(/\/+$/, '');
}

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

export async function designScenarioWithProvider(
  req: DesignScenarioRequest,
  governor: QuotaGovernor
): Promise<DesignScenarioResponse> {
  const provider: AiProviderMode =
    req.provider ??
    ((process.env.AI_PROVIDER as AiProviderMode) || (process.env.OPENAI_API_KEY ? 'openai' : process.env.GEMINI_API_KEY ? 'gemini' : 'offline'));

  if (provider === 'offline') {
    return compileOfflineScenarioSpec(req);
  }

  // Enforce Quota Governor ceiling BEFORE making any external API call
  const quotaCheck = governor.checkCanProceed();
  if (!quotaCheck.allowed) {
    const err = new Error(quotaCheck.reason || 'Session AI quota ceiling reached.');
    (err as Error & { statusCode?: number }).statusCode = 429;
    throw err;
  }

  const userPrompt = [
    `User test scenario request: ${req.prompt.trim()}`,
    req.preferredDomain ? `Preferred domain: ${req.preferredDomain}` : '',
    req.preferredRowCount ? `Target row count: ${req.preferredRowCount}` : '',
    req.seed ? `Required deterministic seed: ${req.seed}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  if (provider === 'openai') {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) {
      const err = new Error(
        'OPENAI_API_KEY is not configured in server environment variables. Configure OPENAI_API_KEY in .env (or Settings > Secrets), or switch to Gemini or Offline Rule Compiler mode.'
      );
      (err as Error & { statusCode?: number }).statusCode = 503;
      throw err;
    }

    const requestedModel = (req.model || process.env.OPENAI_MODEL || 'gpt-4.1-mini').trim();
    // Enforce Mini/Nano allowlist — never auto-switch to higher-cost paid models
    if (!(ALLOWED_OPENAI_MINI_NANO_MODELS as readonly string[]).includes(requestedModel)) {
      const err = new Error(
        `Model "${requestedModel}" is blocked by cost governance. Permitted Mini/Nano models: ${ALLOWED_OPENAI_MINI_NANO_MODELS.join(', ')}. Auto-upgrade to paid flagship models is disabled.`
      );
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    const baseUrl = resolveSafeOpenAiBaseUrl();
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: requestedModel,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userPrompt },
        ],
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      const err = new Error(`OpenAI API returned HTTP ${response.status}: ${errText.slice(0, 240)}`);
      (err as Error & { statusCode?: number }).statusCode = response.status === 429 ? 429 : 502;
      throw err;
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };

    const rawText = payload.choices?.[0]?.message?.content?.trim();
    if (!rawText) {
      throw new Error('OpenAI API returned an empty scenario specification.');
    }

    const parsed = JSON.parse(rawText) as Partial<ScenarioSpecification>;
    const spec = sanitizeScenarioSpec({
      ...parsed,
      ...(req.preferredDomain ? { domain: req.preferredDomain } : {}),
      ...(req.preferredRowCount ? { rowCount: req.preferredRowCount } : {}),
      ...(req.seed ? { seed: req.seed } : {}),
      designedBy: 'openai',
    });

    const usage = {
      promptTokens: payload.usage?.prompt_tokens ?? 0,
      completionTokens: payload.usage?.completion_tokens ?? 0,
      totalTokens:
        payload.usage?.total_tokens ??
        (payload.usage?.prompt_tokens ?? 0) + (payload.usage?.completion_tokens ?? 0),
    };

    governor.recordUsage({
      provider: 'openai',
      model: requestedModel,
      ...usage,
      scenarioName: spec.name,
    });

    return {
      spec,
      providerUsed: 'openai',
      modelUsed: requestedModel,
      usage,
    };
  }

  // Gemini provider (server-side @google/genai SDK with User-Agent: aistudio-build)
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (!geminiKey) {
    const err = new Error(
      'GEMINI_API_KEY is not configured in server environment variables. Check Settings > Secrets or use Offline Rule Compiler mode.'
    );
    (err as Error & { statusCode?: number }).statusCode = 503;
    throw err;
  }

  const requestedGeminiModel = (req.model || process.env.GEMINI_MODEL || 'gemini-4-hydrogen').trim();
  if (!(ALLOWED_GEMINI_FAST_MODELS as readonly string[]).includes(requestedGeminiModel)) {
    const err = new Error(
      `Model "${requestedGeminiModel}" is blocked by cost governance. Permitted low-cost models: ${ALLOWED_GEMINI_FAST_MODELS.join(', ')}.`
    );
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const ai = new GoogleGenAI({
    apiKey: geminiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const response = await ai.models.generateContent({
    model: requestedGeminiModel,
    contents: userPrompt,
    config: {
      systemInstruction: SYSTEM_PROMPT,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          name: { type: Type.STRING },
          objective: { type: Type.STRING },
          domain: { type: Type.STRING },
          rowCount: { type: Type.INTEGER },
          seed: { type: Type.STRING },
          currency: { type: Type.STRING },
          dateRange: {
            type: Type.OBJECT,
            properties: {
              start: { type: Type.STRING },
              end: { type: Type.STRING },
            },
          },
          personas: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                archetype: { type: Type.STRING },
                weight: { type: Type.NUMBER },
              },
            },
          },
          anomalies: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                type: { type: Type.STRING },
                enabled: { type: Type.BOOLEAN },
                rate: { type: Type.NUMBER },
                severity: { type: Type.STRING },
                description: { type: Type.STRING },
              },
            },
          },
          comparison: {
            type: Type.OBJECT,
            properties: {
              enabled: { type: Type.BOOLEAN },
              shuffleRows: { type: Type.BOOLEAN },
              swapColumns: { type: Type.BOOLEAN },
              dropRowRate: { type: Type.NUMBER },
              addRowRate: { type: Type.NUMBER },
              balancedDriftPairs: { type: Type.INTEGER },
            },
          },
          tags: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
      },
    },
  });

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Gemini API returned an empty scenario specification.');
  }

  const parsed = JSON.parse(rawText) as Partial<ScenarioSpecification>;
  const spec = sanitizeScenarioSpec({
    ...parsed,
    ...(req.preferredDomain ? { domain: req.preferredDomain } : {}),
    ...(req.preferredRowCount ? { rowCount: req.preferredRowCount } : {}),
    ...(req.seed ? { seed: req.seed } : {}),
    designedBy: 'gemini',
  });

  const usage = {
    promptTokens: response.usageMetadata?.promptTokenCount ?? 0,
    completionTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
    totalTokens: response.usageMetadata?.totalTokenCount ?? 0,
  };

  governor.recordUsage({
    provider: 'gemini',
    model: requestedGeminiModel,
    ...usage,
    scenarioName: spec.name,
  });

  return {
    spec,
    providerUsed: 'gemini',
    modelUsed: requestedGeminiModel,
    usage,
  };
}
