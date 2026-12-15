import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  Shuffle,
  Sparkles,
} from 'lucide-react';
import { BUILTIN_PRESETS, createYggBenchmarkSpec, PERSONA_DEFINITIONS, runSimulation } from '../engine/index.ts';
import {
  serializeDatasetJson,
  serializeGroundTruthBundle,
  serializeToCsv,
  triggerBrowserDownload,
} from '../engine/exporters.ts';
import type { DomainType, PersonaArchetype, ScenarioSpecification, SimulationResult } from '../engine/types.ts';
import { UI_COPY, type UiLang } from '../i18n/labels.ts';
import type { AiProviderStatus, WorkspaceTab } from '../types/ui.ts';

interface QuickStudioViewProps {
  lang: UiLang;
  result: SimulationResult;
  aiStatus: AiProviderStatus | null;
  exportingMode: string | null;
  onSelectSpec: (spec: ScenarioSpecification) => void;
  onSaveSpec: (spec: ScenarioSpecification) => void;
  onExportXlsx: (mode: 'source' | 'comparison' | 'bundle') => Promise<void>;
  onNavigate: (tab: WorkspaceTab) => void;
  onRefreshAiStatus: () => Promise<void>;
}

const QUICK_PRESETS: Array<{
  id: string;
  labelTh: string;
  labelEn: string;
  subTh: string;
  subEn: string;
  build: () => ScenarioSpecification;
}> = [
  {
    id: 'ygg-excel-pilot-s',
    labelTh: 'YGG ทดสอบเร็ว',
    labelEn: 'YGG Smoke',
    subTh: '100 แถว · ครบ 6 เคส',
    subEn: '100 rows · 6 cases',
    build: () => createYggBenchmarkSpec('S'),
  },
  {
    id: 'ygg-excel-pilot-m',
    labelTh: 'YGG มาตรฐาน',
    labelEn: 'YGG Standard',
    subTh: '1,000 แถว · ครบ 6 เคส',
    subEn: '1,000 rows · 6 cases',
    build: () => createYggBenchmarkSpec('M'),
  },
  {
    id: 'ygg-excel-pilot-l',
    labelTh: 'YGG ระดับใหญ่',
    labelEn: 'YGG Scale',
    subTh: '10,000 แถว · ทดสอบโหลด',
    subEn: '10,000 rows · Stress',
    build: () => createYggBenchmarkSpec('L'),
  },
  {
    id: 'ygg-excel-pilot-xl',
    labelTh: 'YGG เต็มพิกัด',
    labelEn: 'YGG Max',
    subTh: '100,000 แถว · เต็มสเกล',
    subEn: '100,000 rows · Max',
    build: () => createYggBenchmarkSpec('XL'),
  },
  {
    id: 'accounting-gl-reconciliation-v1',
    labelTh: 'บัญชีแยกประเภท',
    labelEn: 'Accounting GL',
    subTh: '500 แถว · เดบิต/เครดิต',
    subEn: '500 rows · Debit/Credit',
    build: () => BUILTIN_PRESETS.find((p) => p.domain === 'accounting')!,
  },
  {
    id: 'inventory-stock-audit-v1',
    labelTh: 'สินค้าและสต๊อก',
    labelEn: 'Inventory Audit',
    subTh: '400 แถว · คลังสินค้า',
    subEn: '400 rows · Warehouses',
    build: () => BUILTIN_PRESETS.find((p) => p.domain === 'inventory')!,
  },
];

export const QuickStudioView: React.FC<QuickStudioViewProps> = ({
  lang,
  result,
  aiStatus,
  exportingMode,
  onSelectSpec,
  onSaveSpec,
  onExportXlsx,
  onNavigate,
  onRefreshAiStatus,
}) => {
  const t = UI_COPY[lang].studio;
  const gt = result.groundTruth;

  const [showAiPanel, setShowAiPanel] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [repeatVerified, setRepeatVerified] = useState<string | null>(null);

  const [prompt, setPrompt] = useState(
    lang === 'th'
      ? 'จำลองข้อมูลยอดขายและบัญชี 2,000 รายการ สกุลเงิน THB มีรายการคืนเงิน ยอดรวมตรงแต่รายการผิด วันที่หลายรูปแบบ และแถวซ้ำ'
      : 'Simulate 2,000 sales and accounting records in THB with refunds, balanced-total line traps, mixed dates, and duplicate rows.'
  );
  const [provider, setProvider] = useState<'offline' | 'openai' | 'gemini'>('offline');
  const [adminToken, setAdminToken] = useState('');
  const [isDesigning, setIsDesigning] = useState(false);
  const [designError, setDesignError] = useState<string | null>(null);
  const [designSuccess, setDesignSuccess] = useState<string | null>(null);

  const anomalyRowSet = useMemo(() => {
    const s = new Set<number>();
    for (const a of gt.inspect.anomalies) {
      if (a.dataset === 'source') s.add(a.rowIndex);
    }
    return s;
  }, [gt.inspect.anomalies]);

  const previewColumns = result.columns.slice(0, 8);
  const previewRows = result.rows.slice(0, 10);
  const safeSlug = result.spec.id.replace(/[^a-zA-Z0-9_-]/g, '_');

  const handleSave = () => {
    onSaveSpec(result.spec);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleVerifyRepeat = () => {
    const again = runSimulation(result.spec);
    if (again.groundTruth.datasetFingerprint === gt.datasetFingerprint) {
      setRepeatVerified(again.groundTruth.datasetFingerprint);
      setTimeout(() => setRepeatVerified(null), 4000);
    }
  };

  const handleDesign = async () => {
    setIsDesigning(true);
    setDesignError(null);
    setDesignSuccess(null);
    try {
      const response = await fetch('/api/ai/design-scenario', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(provider !== 'offline' ? { Authorization: `Bearer ${adminToken}` } : {}),
        },
        body: JSON.stringify({
          prompt,
          provider,
          seed: result.spec.seed,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setDesignError(payload.error || `HTTP ${response.status}`);
      } else {
        onSelectSpec(payload.spec);
        setDesignSuccess(
          `${payload.spec.name} · ${payload.providerUsed} (${payload.usage.totalTokens.toLocaleString()} tokens)`
        );
      }
      await onRefreshAiStatus();
    } catch (err: unknown) {
      setDesignError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setIsDesigning(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Intro & Step 1: One-Click Presets */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-7 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">{t.title}</h1>
            <p className="text-sm text-slate-600 leading-relaxed">{t.subtitle}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowAiPanel((v) => !v)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {showAiPanel ? t.aiToggleClose : t.aiToggleOpen}
              {showAiPanel ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Collapsible Custom / AI Prompt Designer */}
        {showAiPanel && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <label htmlFor="quick-ai-prompt" className="text-xs font-semibold text-slate-800">
                {t.aiPromptLabel}
              </label>
              <div className="inline-flex items-center p-1 bg-white border border-slate-200 rounded-lg self-start">
                {(['offline', 'openai', 'gemini'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={m !== 'offline' && !aiStatus?.providers[m].configured}
                    onClick={() => setProvider(m)}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap disabled:opacity-40 ${
                      provider === m
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {m === 'offline' ? 'Offline (0 API)' : m === 'openai' ? 'OpenAI Mini' : 'Gemini Fast'}
                  </button>
                ))}
              </div>
            </div>

            {provider !== 'offline' && (
              <label className="block text-xs text-slate-700">
                {lang === 'th' ? 'โทเคนผู้ดูแลเซิร์ฟเวอร์' : 'Server administrator token'}
                <input type="password" autoComplete="off" value={adminToken}
                  onChange={event => setAdminToken(event.target.value)}
                  className="mt-1 block w-full rounded border border-slate-300 px-3 py-2" />
              </label>
            )}
            <textarea
              id="quick-ai-prompt"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-slate-500">
                {provider === 'offline'
                  ? 'Offline rule compiler: 0 API calls · 0 tokens'
                  : `Session budget: ${aiStatus?.quota.requestCount ?? 0}/${aiStatus?.quota.maxRequests ?? 25} req`}
              </span>
              <button
                type="button"
                disabled={isDesigning || prompt.trim().length < 3 || (provider !== 'offline' && !adminToken)}
                onClick={handleDesign}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {isDesigning
                  ? t.aiRunning
                  : provider === 'offline'
                    ? t.aiRunOffline
                    : t.aiRunOnline}
              </button>
            </div>

            {designError && (
              <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{designError}</span>
              </div>
            )}
            {designSuccess && (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800">
                <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{designSuccess}</span>
              </div>
            )}
          </div>
        )}

        {/* Step 1: Preset Grid */}
        <div className="space-y-3">
          <div className="text-xs font-semibold text-slate-500">{t.step1}</div>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {QUICK_PRESETS.map((preset) => {
              const active = result.spec.id === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setRepeatVerified(null);
                    onSelectSpec(preset.build());
                  }}
                  className={`text-left px-3.5 py-3 rounded-lg border transition-colors ${
                    active
                      ? 'border-blue-700 bg-blue-50/70'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <div className={`text-xs font-semibold truncate ${active ? 'text-blue-900' : 'text-slate-900'}`}>
                    {lang === 'th' ? preset.labelTh : preset.labelEn}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1 truncate">
                    {lang === 'th' ? preset.subTh : preset.subEn}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Step 2: Simple Inline Controls */}
        <div className="pt-5 border-t border-slate-100 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">{t.step2}</span>
            <button
              type="button"
              onClick={handleVerifyRepeat}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {t.verifySeed}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label htmlFor="studio-domain" className="block text-xs font-medium text-slate-700 mb-1.5">
                {t.domain}
              </label>
              <select
                id="studio-domain"
                value={result.spec.domain}
                onChange={(e) =>
                  onSelectSpec({ ...result.spec, domain: e.target.value as DomainType })
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="sales">{t.domains.sales}</option>
                <option value="accounting">{t.domains.accounting}</option>
                <option value="inventory">{t.domains.inventory}</option>
                <option value="customers">{t.domains.customers}</option>
              </select>
            </div>

            <div>
              <label htmlFor="studio-persona" className="block text-xs font-medium text-slate-700 mb-1.5">
                {t.persona}
              </label>
              <select
                id="studio-persona"
                value={result.spec.personaFilter ?? ''}
                onChange={(event) => onSelectSpec({
                  ...result.spec,
                  personaFilter: (event.target.value || undefined) as PersonaArchetype | undefined,
                })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="">{t.personaMix}</option>
                {Object.entries(PERSONA_DEFINITIONS).map(([archetype, definition]) => (
                  <option key={archetype} value={archetype}>{definition.label}</option>
                ))}
              </select>
            </div>

            <div>
              <div className="block text-xs font-medium text-slate-700 mb-1.5">{t.rows}</div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {[100, 1000, 10000, 100000].map((count) => (
                  <button
                    key={count}
                    type="button"
                    onClick={() => onSelectSpec({ ...result.spec, rowCount: count })}
                    className={`flex-1 py-1.5 text-xs font-mono tabular-nums font-medium rounded-md transition-colors whitespace-nowrap ${
                      result.spec.rowCount === count
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {count >= 1000 ? `${count / 1000}k` : count}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="studio-seed" className="block text-xs font-medium text-slate-700 mb-1.5">
                {t.seed}
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="studio-seed"
                  type="text"
                  value={result.spec.seed}
                  onChange={(e) => onSelectSpec({ ...result.spec, seed: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <button
                  type="button"
                  title={t.shuffleSeed}
                  onClick={() =>
                    onSelectSpec({
                      ...result.spec,
                      seed: `SIM-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
                    })
                  }
                  className="p-2.5 rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-50 shrink-0"
                >
                  <Shuffle className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {repeatVerified && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                {t.seedVerified} (<span className="font-mono">{repeatVerified}</span>)
              </span>
            </div>
          )}
        </div>
      </section>

      {/* Step 3: World KPI Summary + One-Click Export Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-7 space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-6">
          <div>
            <div className="text-xs text-slate-500">{t.kpiRows}</div>
            <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
              {result.rows.length.toLocaleString()}
            </div>
            <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              {result.executionMs} ms · {gt.datasetFingerprint}
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">{t.kpiFaults}</div>
            <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
              {gt.inspect.totalInjectedAnomalies.toLocaleString()}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              Critical {gt.inspect.bySeverity.critical} · High {gt.inspect.bySeverity.high}
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">{t.kpiRecall}</div>
            <div className="text-2xl font-semibold font-mono tabular-nums text-emerald-700 mt-1">
              {(gt.inspect.independentRecallRate * 100).toFixed(0)}%
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              {lang === 'th' ? 'คำนวณอิสระ ไม่พึ่ง AI' : 'Independent integer math'}
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">{t.kpiTraps}</div>
            <div className="text-2xl font-semibold font-mono tabular-nums text-red-700 mt-1">
              {gt.compare.balancedTotalTrapCount}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              {gt.compare.balancedTotalTrapDetected
                ? lang === 'th'
                  ? 'ตรวจพบครบแล้ว'
                  : 'Verified active'
                : '—'}
            </div>
          </div>
        </div>

        {/* One-Click Downloads */}
        <div className="pt-5 border-t border-slate-100 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">{t.step3}</span>
            <div className="flex items-center gap-4 text-xs">
              <button
                type="button"
                onClick={handleSave}
                className="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 font-medium"
              >
                {savedNotice ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Bookmark className="w-3.5 h-3.5" />}
                {savedNotice ? t.savedSpec : t.saveSpec}
              </button>
              <button
                type="button"
                onClick={() => setShowJson((v) => !v)}
                className="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 font-medium"
              >
                <FileJson className="w-3.5 h-3.5" />
                {showJson ? t.hideJson : t.showJson}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={exportingMode !== null}
              onClick={() => onExportXlsx('bundle')}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4" />
              {exportingMode === 'bundle' ? UI_COPY[lang].downloading : t.downloadBundle}
            </button>

            <button
              type="button"
              onClick={() =>
                triggerBrowserDownload(
                  `${safeSlug}_source.csv`,
                  serializeToCsv(result.columns, result.rows),
                  'text/csv;charset=utf-8'
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <FileText className="w-3.5 h-3.5" />
              {t.downloadSourceCsv}
            </button>

            <button
              type="button"
              disabled={result.comparisonRows.length === 0}
              onClick={() =>
                triggerBrowserDownload(
                  `${safeSlug}_comparison.csv`,
                  serializeToCsv(result.comparisonColumns, result.comparisonRows),
                  'text/csv;charset=utf-8'
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <FileText className="w-3.5 h-3.5" />
              {t.downloadCompareCsv}
            </button>

            <button
              type="button"
              onClick={() => triggerBrowserDownload(
                `${safeSlug}_source.json`,
                serializeDatasetJson(result.columns, result.rows, { scenarioId: result.spec.id, seed: result.spec.seed }),
                'application/json;charset=utf-8'
              )}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <FileJson className="w-3.5 h-3.5" />
              {t.downloadSourceJson}
            </button>

            <button
              type="button"
              onClick={() =>
                triggerBrowserDownload(
                  `${safeSlug}_ground_truth.json`,
                  serializeGroundTruthBundle(result),
                  'application/json;charset=utf-8'
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              {t.downloadGroundTruth}
            </button>
          </div>

          {showJson && (
            <pre className="mt-3 max-h-64 overflow-auto rounded-lg border border-slate-200 bg-slate-950 p-4 text-xs font-mono text-slate-200">
              {JSON.stringify(result.spec, null, 2)}
            </pre>
          )}
        </div>
      </section>

      {/* Live Preview Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900">{t.quickPreviewTitle}</h2>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('explorer')}
              className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline whitespace-nowrap"
            >
              {t.openFullExplorer}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('ygg')}
              className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-slate-900 hover:underline whitespace-nowrap"
            >
              {t.openYggKeys}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <th className="py-2.5 px-4 font-mono w-12">#</th>
                {previewColumns.map((col) => (
                  <th key={col} className="py-2.5 px-3 font-mono whitespace-nowrap">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {previewRows.map((row, idx) => {
                const flagged = anomalyRowSet.has(idx);
                return (
                  <tr
                    key={idx}
                    className={flagged ? 'bg-amber-50/70' : 'hover:bg-slate-50'}
                  >
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-400">{idx}</td>
                    {previewColumns.map((col) => {
                      const v = row[col];
                      const isNum = typeof v === 'number';
                      return (
                        <td
                          key={col}
                          className={`py-2.5 px-3 whitespace-nowrap ${
                            isNum ? 'font-mono tabular-nums text-right text-slate-900' : 'text-slate-700'
                          } ${v === null || v === '' ? 'text-red-600 font-mono italic' : ''}`}
                        >
                          {v === null ? 'NULL' : v === '' ? '(empty)' : String(v)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
