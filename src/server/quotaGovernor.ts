interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface AiUsageRecord extends TokenUsage {
  id: string;
  timestamp: string;
  provider: 'openai' | 'gemini';
  model: string;
  scenarioName: string;
  outcome: 'success' | 'failed' | 'unreported';
}

export const BILLING_DISCLAIMER =
  'These limits apply to this server process. Provider pricing, rate limits and billing controls apply independently.';

export const ALLOWED_OPENAI_MINI_NANO_MODELS = ['gpt-5.4-mini-2026-03-17'] as const;
export const ALLOWED_GEMINI_FAST_MODELS = ['gemini-3.5-flash-lite'] as const;

const zero = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

export function requestError(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode });
}

function limit(value: number, max: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > max) {
    throw requestError(400, `Quota must be an integer between 0 and ${max}.`);
  }
  return value;
}

export class QuotaGovernor {
  private requestCount = 0;
  private used = { ...zero };
  private reservedRequests = 0;
  private reservedTokens = 0;
  private usageExceededReservation = false;
  private history: AiUsageRecord[] = [];
  private maxRequests: number;
  private maxTokens: number;

  constructor(maxRequests = 25, maxTokens = 50000) {
    this.maxRequests = limit(maxRequests, 500);
    this.maxTokens = limit(maxTokens, 2000000);
  }

  reserve(inputCeiling: number, outputCeiling: number) {
    // Reserve the model lookup and generation together before any network I/O.
    const tokens = inputCeiling + outputCeiling;
    const snapshot = this.getSnapshot();
    if (snapshot.remainingRequests < 2 || snapshot.remainingTokens < tokens || this.usageExceededReservation) {
      throw requestError(429, 'Remaining quota cannot cover model verification and maximum generation usage.');
    }
    this.reservedRequests += 2;
    this.reservedTokens += tokens;
    let finished = false;

    return (entry: Pick<AiUsageRecord, 'provider' | 'model' | 'scenarioName'>,
            generationAttempted: boolean, usage: TokenUsage | undefined, succeeded: boolean) => {
      if (finished) throw new Error('Quota reservation already settled.');
      finished = true;
      this.reservedRequests -= 2;
      this.reservedTokens -= tokens;
      this.requestCount += generationAttempted ? 2 : 1;
      const validUsage = usage && Object.values(usage).every(token => Number.isSafeInteger(token) && token >= 0)
        && usage.totalTokens === usage.promptTokens + usage.completionTokens ? usage : undefined;
      const accounted = generationAttempted
        ? validUsage ?? { promptTokens: inputCeiling, completionTokens: outputCeiling, totalTokens: tokens }
        : zero;
      this.used.promptTokens += accounted.promptTokens;
      this.used.completionTokens += accounted.completionTokens;
      this.used.totalTokens += accounted.totalTokens;
      const exceeded = accounted.promptTokens > inputCeiling || accounted.completionTokens > outputCeiling;
      this.usageExceededReservation ||= exceeded;
      const outcome: AiUsageRecord['outcome'] = !succeeded || exceeded ? 'failed' : validUsage ? 'success' : 'unreported';
      this.history = [{
        ...entry, ...accounted, outcome, id: `req_${this.requestCount}`, timestamp: new Date().toISOString(),
      }, ...this.history].slice(0, 50);
      if (exceeded) throw requestError(502, 'Provider usage exceeded the reserved token ceiling. AI calls are suspended.');
      return accounted;
    };
  }

  configure(maxRequests = this.maxRequests, maxTokens = this.maxTokens, reset = false) {
    if (this.reservedRequests > 0) throw requestError(409, 'Wait for active provider requests before changing quota.');
    const requests = limit(maxRequests, 500);
    const tokens = limit(maxTokens, 2000000);
    this.maxRequests = requests;
    this.maxTokens = tokens;
    if (reset) {
      this.requestCount = 0;
      this.used = { ...zero };
      this.history = [];
      this.usageExceededReservation = false;
    }
  }

  getSnapshot() {
    const remainingRequests = Math.max(0, this.maxRequests - this.requestCount - this.reservedRequests);
    const remainingTokens = Math.max(0, this.maxTokens - this.used.totalTokens - this.reservedTokens);
    const ceilingReached = this.usageExceededReservation || remainingRequests < 2 || remainingTokens === 0;
    return {
      ...this.used,
      requestCount: this.requestCount, maxRequests: this.maxRequests, maxTokens: this.maxTokens,
      reservedRequests: this.reservedRequests, reservedTokens: this.reservedTokens,
      remainingRequests, remainingTokens, ceilingReached,
      ceilingReason: ceilingReached ? 'AI quota exhausted, reserved, or suspended after a usage discrepancy.' : null,
      allowAutoUpgrade: false as const, history: this.history, billingDisclaimer: BILLING_DISCLAIMER,
    };
  }
}

export function createDefaultQuotaGovernor() {
  return new QuotaGovernor(
    Number(process.env.AI_MAX_REQUESTS_PER_SESSION ?? 25),
    Number(process.env.AI_MAX_TOKENS_PER_SESSION ?? 50000)
  );
}

export type QuotaSnapshot = ReturnType<QuotaGovernor['getSnapshot']>;
