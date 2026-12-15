import type { QuotaSnapshot } from '../server/quotaGovernor.ts';

export type WorkspaceTab = 'studio' | 'explorer' | 'ygg' | 'settings';

export interface ProviderConfigInfo {
  configured: boolean;
  defaultModel: string;
  allowedModels: readonly string[];
}

export interface AiProviderStatus {
  configuredProvider: string;
  adminConfigured: boolean;
  providers: {
    openai: ProviderConfigInfo;
    gemini: ProviderConfigInfo;
    offline: ProviderConfigInfo;
  };
  quota: QuotaSnapshot;
}

export interface OfflineVerifyCheck {
  id: string;
  name: string;
  passed: boolean;
  durationMs: number;
  details: string;
}

export interface OfflineVerifyReport {
  passedAll: boolean;
  totalChecks: number;
  passedCount: number;
  checks: OfflineVerifyCheck[];
}
