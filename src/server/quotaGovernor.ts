export interface AiUsageRecord {
  id: string;
  timestamp: string;
  provider: 'openai' | 'gemini';
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  scenarioName: string;
}

export interface QuotaSnapshot {
  requestCount: number;
  maxRequests: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  maxTokens: number;
  remainingRequests: number;
  remainingTokens: number;
  ceilingReached: boolean;
  ceilingReason: string | null;
  allowAutoUpgrade: false;
  history: AiUsageRecord[];
  billingDisclaimer: string;
}

export const BILLING_DISCLAIMER =
  'In-app request and token ceilings are local guardrails only and cannot guarantee zero billing. Always verify project permissions and configure hard spending limits in your OpenAI or Google Cloud billing dashboard before live API testing.';

export const ALLOWED_OPENAI_MINI_NANO_MODELS = [
  'gpt-4.1-mini',
  'gpt-4.1-nano',
  'gpt-4o-mini',
  'gpt-5-mini',
  'gpt-5-nano',
] as const;

export const ALLOWED_GEMINI_FAST_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
] as const;

export class QuotaGovernor {
  private requestCount = 0;
  private promptTokens = 0;
  private completionTokens = 0;
  private maxRequests: number;
  private maxTokens: number;
  private history: AiUsageRecord[] = [];

  constructor(maxRequests = 25, maxTokens = 50000) {
    this.maxRequests = Math.max(1, Math.min(500, Math.floor(maxRequests)));
    this.maxTokens = Math.max(1000, Math.min(2000000, Math.floor(maxTokens)));
  }

  public checkCanProceed(): { allowed: boolean; reason?: string } {
    if (this.requestCount >= this.maxRequests) {
      return {
        allowed: false,
        reason: `Request ceiling reached (${this.requestCount}/${this.maxRequests} requests). Further external API calls are halted.`,
      };
    }
    const total = this.promptTokens + this.completionTokens;
    if (total >= this.maxTokens) {
      return {
        allowed: false,
        reason: `Token ceiling reached (${total.toLocaleString()}/${this.maxTokens.toLocaleString()} tokens). Further external API calls are halted.`,
      };
    }
    return { allowed: true };
  }

  public recordUsage(entry: Omit<AiUsageRecord, 'id' | 'timestamp'>): AiUsageRecord {
    this.requestCount += 1;
    this.promptTokens += Math.max(0, Math.floor(entry.promptTokens));
    this.completionTokens += Math.max(0, Math.floor(entry.completionTokens));
    const record: AiUsageRecord = {
      id: `req_${Date.now()}_${this.requestCount}`,
      timestamp: new Date().toISOString(),
      ...entry,
      totalTokens: Math.max(0, Math.floor(entry.totalTokens)),
    };
    this.history = [record, ...this.history].slice(0, 50);
    return record;
  }

  public updateLimits(maxRequests?: number, maxTokens?: number): void {
    if (typeof maxRequests === 'number' && Number.isFinite(maxRequests)) {
      this.maxRequests = Math.max(1, Math.min(500, Math.floor(maxRequests)));
    }
    if (typeof maxTokens === 'number' && Number.isFinite(maxTokens)) {
      this.maxTokens = Math.max(1000, Math.min(2000000, Math.floor(maxTokens)));
    }
  }

  public resetUsage(): void {
    this.requestCount = 0;
    this.promptTokens = 0;
    this.completionTokens = 0;
    this.history = [];
  }

  public getSnapshot(): QuotaSnapshot {
    const totalTokens = this.promptTokens + this.completionTokens;
    const check = this.checkCanProceed();
    return {
      requestCount: this.requestCount,
      maxRequests: this.maxRequests,
      promptTokens: this.promptTokens,
      completionTokens: this.completionTokens,
      totalTokens,
      maxTokens: this.maxTokens,
      remainingRequests: Math.max(0, this.maxRequests - this.requestCount),
      remainingTokens: Math.max(0, this.maxTokens - totalTokens),
      ceilingReached: !check.allowed,
      ceilingReason: check.allowed ? null : (check.reason ?? null),
      allowAutoUpgrade: false,
      history: this.history,
      billingDisclaimer: BILLING_DISCLAIMER,
    };
  }
}

export function createDefaultQuotaGovernor(): QuotaGovernor {
  const maxReq = Number(process.env.AI_MAX_REQUESTS_PER_SESSION) || 25;
  const maxTok = Number(process.env.AI_MAX_TOKENS_PER_SESSION) || 50000;
  return new QuotaGovernor(maxReq, maxTok);
}
