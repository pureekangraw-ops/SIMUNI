import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Play,
  RotateCcw,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { ScenarioSpecification, SimulationResult } from '../engine/types.ts';
import { UI_COPY, type UiLang } from '../i18n/labels.ts';
import type { AiProviderStatus, OfflineVerifyReport } from '../types/ui.ts';

interface GovernanceTestsViewProps {
  lang: UiLang;
  result: SimulationResult;
  savedSpecs: ScenarioSpecification[];
  aiStatus: AiProviderStatus | null;
  onSelectSpec: (spec: ScenarioSpecification) => void;
  onDeleteSavedSpec: (id: string) => void;
  onRefreshAiStatus: () => Promise<void>;
}

export const GovernanceTestsView: React.FC<GovernanceTestsViewProps> = ({
  lang,
  result,
  savedSpecs,
  aiStatus,
  onSelectSpec,
  onDeleteSavedSpec,
  onRefreshAiStatus,
}) => {
  const t = UI_COPY[lang].settings;
  const [maxRequestsInput, setMaxRequestsInput] = useState<number>(
    aiStatus?.quota.maxRequests ?? 25
  );
  const [maxTokensInput, setMaxTokensInput] = useState<number>(
    aiStatus?.quota.maxTokens ?? 50000
  );
  const [savingLimits, setSavingLimits] = useState(false);
  const [adminToken, setAdminToken] = useState('');
  const [quotaError, setQuotaError] = useState<string | null>(null);
  const [runningSuite, setRunningSuite] = useState(false);
  const [verifyReport, setVerifyReport] = useState<OfflineVerifyReport | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [copiedReceipt, setCopiedReceipt] = useState(false);

  const handleUpdateQuota = async (reset = false) => {
    setSavingLimits(true);
    setQuotaError(null);
    try {
      const response = await fetch('/api/ai/quota/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          maxRequests: maxRequestsInput,
          maxTokens: maxTokensInput,
          reset,
        }),
      });
      if (!response.ok) throw new Error((await response.json()).error ?? `HTTP ${response.status}`);
      await onRefreshAiStatus();
    } catch (error) {
      setQuotaError(error instanceof Error ? error.message : 'Could not update quota.');
    } finally {
      setSavingLimits(false);
    }
  };

  const handleRunOfflineVerification = async () => {
    setRunningSuite(true);
    setVerifyError(null);
    try {
      const res = await fetch('/api/verify/offline-suite', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setVerifyError(data.error || 'Verification failed.');
      } else {
        setVerifyReport(data);
      }
    } catch (e: unknown) {
      setVerifyError(e instanceof Error ? e.message : 'Network error.');
    } finally {
      setRunningSuite(false);
    }
  };

  const receiptText = JSON.stringify(
    {
      scenarioId: result.spec.id,
      seed: result.spec.seed,
      domain: result.spec.domain,
      rows: result.rows.length,
      sourceFingerprint: result.groundTruth.datasetFingerprint,
      comparisonFingerprint: result.groundTruth.comparisonFingerprint,
      independentRecall: result.groundTruth.inspect.independentRecallRate,
    },
    null,
    2
  );

  const handleCopyReceipt = async () => {
    try {
      await navigator.clipboard.writeText(receiptText);
      setCopiedReceipt(true);
      setTimeout(() => setCopiedReceipt(false), 1800);
    } catch {
      // Clipboard may be blocked inside iframe
    }
  };

  const quota = aiStatus?.quota;
  const reqPct = quota ? Math.min(100, (quota.requestCount / Math.max(1, quota.maxRequests)) * 100) : 0;
  const tokPct = quota ? Math.min(100, (quota.totalTokens / Math.max(1, quota.maxTokens)) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Page Title */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">{t.verifyTitle}</h1>
            <p className="text-sm text-slate-600 mt-1">{t.verifyDesc}</p>
          </div>
          <button
            type="button"
            disabled={runningSuite}
            onClick={handleRunOfflineVerification}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            {runningSuite ? t.runningVerify : t.runVerify}
          </button>
        </div>

        {verifyError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
            {verifyError}
          </div>
        )}

        {verifyReport && (
          <div className="border-t border-slate-200 pt-4 space-y-3">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-slate-900">
                {verifyReport.passedCount} / {verifyReport.totalChecks} Checks Passed
              </span>
              <span className={verifyReport.passedAll ? 'text-emerald-700' : 'text-red-700'}>
                {verifyReport.passedAll ? 'PASS' : 'FAIL'}
              </span>
            </div>

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {verifyReport.checks.map((c) => (
                <div key={c.id} className="p-3.5 flex items-start justify-between gap-4 text-xs">
                  <div className="flex items-start gap-2.5">
                    {c.passed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <div className="font-medium text-slate-900">{c.name}</div>
                      <div className="text-slate-600 mt-0.5">{c.details}</div>
                    </div>
                  </div>
                  <span className="font-mono tabular-nums text-slate-500 whitespace-nowrap">
                    {c.durationMs} ms
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Saved Scenarios Library */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">{t.savedTitle}</h2>
        {savedSpecs.length === 0 ? (
          <p className="text-xs text-slate-500">{t.savedEmpty}</p>
        ) : (
          <div className="divide-y divide-slate-200 border-t border-slate-200">
            {savedSpecs.map((spec) => (
              <div
                key={spec.id}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 truncate">{spec.name}</div>
                  <div className="text-xs text-slate-500 font-mono mt-0.5">
                    {spec.domain} · {spec.rowCount.toLocaleString()} rows · Seed: {spec.seed}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onDeleteSavedSpec(spec.id)}
                    aria-label="Delete saved spec"
                    className="p-2 text-slate-400 hover:text-red-600 rounded-md hover:bg-red-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectSpec(spec)}
                    className="px-3.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                  >
                    {t.loadSpec}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* AI Quota & Providers */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <h2 className="text-base font-semibold text-slate-900">{t.quotaTitle}</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-600">API Requests</span>
                <span className="font-mono tabular-nums font-medium text-slate-900">
                  {quota ? `${quota.requestCount} / ${quota.maxRequests}` : '—'}
                </span>
              </div>
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full ${reqPct >= 100 ? 'bg-red-600' : 'bg-blue-700'}`}
                  style={{ width: `${reqPct}%` }}
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-600">Total Tokens</span>
                <span className="font-mono tabular-nums font-medium text-slate-900">
                  {quota
                    ? `${quota.totalTokens.toLocaleString()} / ${quota.maxTokens.toLocaleString()}`
                    : '—'}
                </span>
              </div>
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full ${tokPct >= 100 ? 'bg-red-600' : 'bg-slate-900'}`}
                  style={{ width: `${tokPct}%` }}
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100">
            <div>
              <label htmlFor="cap-req" className="block text-xs font-medium text-slate-700 mb-1">
                Max Requests
              </label>
              <input
                id="cap-req"
                type="number"
                min={0}
                max={500}
                value={maxRequestsInput}
                onChange={(e) => setMaxRequestsInput(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-mono tabular-nums text-slate-900"
              />
            </div>
            <div>
              <label htmlFor="cap-tok" className="block text-xs font-medium text-slate-700 mb-1">
                Max Tokens
              </label>
              <input
                id="cap-tok"
                type="number"
                min={0}
                max={2000000}
                step={1000}
                value={maxTokensInput}
                onChange={(e) => setMaxTokensInput(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-mono tabular-nums text-slate-900"
              />
            </div>
          </div>

          <label className="block text-xs text-slate-700">
            {lang === 'th' ? 'โทเคนผู้ดูแลเซิร์ฟเวอร์' : 'Server administrator token'}
            <input type="password" autoComplete="off" value={adminToken}
              disabled={!aiStatus?.adminConfigured}
              onChange={event => setAdminToken(event.target.value)}
              className="mt-1 block w-full rounded border border-slate-300 px-3 py-2" />
          </label>
          {quotaError && <p role="alert" className="text-xs text-red-700">{quotaError}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={savingLimits || !aiStatus?.adminConfigured || !adminToken}
              onClick={() => handleUpdateQuota(false)}
              className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50"
            >
              {t.applyLimits}
            </button>
            <button
              type="button"
              disabled={savingLimits || !aiStatus?.adminConfigured || !adminToken}
              onClick={() => handleUpdateQuota(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {t.resetCounters}
            </button>
          </div>

          <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">{t.billingWarningTitle}</div>
              <p className="text-amber-800 mt-0.5 leading-relaxed">{t.billingWarningBody}</p>
            </div>
          </div>
        </section>

        {/* Server Providers & Receipt */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{t.providersTitle}</h2>
            <div className="divide-y divide-slate-100 border-t border-slate-200 mt-3 text-xs">
              {aiStatus &&
                (['openai', 'gemini', 'offline'] as const).map((key) => {
                  const info = aiStatus.providers[key];
                  return (
                    <div key={key} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-900">
                          {key === 'openai'
                            ? 'OpenAI API'
                            : key === 'gemini'
                              ? 'Gemini API'
                              : 'Offline Rules'}
                        </div>
                        <div className="font-mono text-slate-500">{info.defaultModel}</div>
                      </div>
                      <span
                        className={`font-medium whitespace-nowrap ${
                          info.configured ? 'text-emerald-700' : 'text-slate-400'
                        }`}
                      >
                        {info.configured ? t.configured : t.notConfigured}
                      </span>
                    </div>
                  );
                })}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-700">{t.receiptTitle}</h3>
              <button
                type="button"
                onClick={handleCopyReceipt}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
              >
                {copiedReceipt ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedReceipt ? t.copied : t.copyReceipt}
              </button>
            </div>
            <pre className="rounded-lg border border-slate-200 bg-slate-950 p-3 text-[11px] font-mono text-slate-200 overflow-x-auto">
              {receiptText}
            </pre>
          </div>
        </section>
      </div>
    </div>
  );
};
