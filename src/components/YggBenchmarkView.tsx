import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, FileText } from 'lucide-react';
import { serializeToCsv, triggerBrowserDownload } from '../engine/exporters.ts';
import { createYggBenchmarkSpec } from '../engine/presets.ts';
import type { ScenarioSpecification, SimulationResult } from '../engine/types.ts';
import { UI_COPY, type UiLang } from '../i18n/labels.ts';

interface YggBenchmarkViewProps {
  lang: UiLang;
  result: SimulationResult;
  onSelectSpec: (spec: ScenarioSpecification) => void;
  onExportXlsx: (mode: 'source' | 'comparison' | 'bundle') => Promise<void>;
  exportingMode: string | null;
}

type YggMode = 'MANAGE' | 'INSPECT' | 'COMPARE' | 'SUMMARY';

export const YggBenchmarkView: React.FC<YggBenchmarkViewProps> = ({
  lang,
  result,
  onSelectSpec,
  onExportXlsx,
  exportingMode,
}) => {
  const t = UI_COPY[lang].ygg;
  const [activeMode, setActiveMode] = useState<YggMode>('COMPARE');
  const gt = result.groundTruth;
  const safeSlug = result.spec.id.replace(/[^a-zA-Z0-9_-]/g, '_');

  const tiers: Array<{ id: 'S' | 'M' | 'L' | 'XL'; rows: string; subTh: string; subEn: string }> = [
    { id: 'S', rows: '100', subTh: 'ทดสอบเร็ว', subEn: 'Smoke test' },
    { id: 'M', rows: '1,000', subTh: 'มาตรฐาน', subEn: 'Standard' },
    { id: 'L', rows: '10,000', subTh: 'ทดสอบโหลด', subEn: 'Stress test' },
    { id: 'XL', rows: '100,000', subTh: 'เต็มสเกล', subEn: 'Full scale' },
  ];

  const activeTier =
    result.spec.id === 'ygg-excel-pilot-s'
      ? 'S'
      : result.spec.id === 'ygg-excel-pilot-m'
        ? 'M'
        : result.spec.id === 'ygg-excel-pilot-l'
          ? 'L'
          : result.spec.id === 'ygg-excel-pilot-xl'
            ? 'XL'
            : null;

  const pilotCounts = [
    {
      label: t.cases[0],
      count: gt.inspect.byType.balanced_total_mismatch,
      verified: gt.inspect.byType.balanced_total_mismatch > 0,
    },
    {
      label: t.cases[1],
      count: gt.compare.columnsSwapped && gt.compare.rowsReordered ? 1 : 0,
      verified: gt.compare.columnsSwapped && gt.compare.rowsReordered,
    },
    {
      label: t.cases[2],
      count: gt.inspect.byType.decimal_precision,
      verified: gt.inspect.byType.decimal_precision > 0,
    },
    {
      label: t.cases[3],
      count: gt.summary.refundCount,
      verified: gt.summary.refundCount > 0,
    },
    {
      label: t.cases[4],
      count: gt.manage.duplicateRowCount + gt.manage.rowsWithMissingRequiredFields,
      verified: gt.manage.duplicateRowCount > 0 && gt.manage.rowsWithMissingRequiredFields > 0,
    },
    {
      label: t.cases[5],
      count: gt.manage.rowsWithNonIsoDates + gt.manage.rowsWithTypeViolations,
      verified: gt.manage.rowsWithNonIsoDates > 0 && gt.manage.rowsWithTypeViolations > 0,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Pilot Tier Selector & Quick Downloads */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-7 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <h1 className="text-xl font-semibold text-slate-900">{t.title}</h1>
            <p className="text-sm text-slate-600">{t.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                triggerBrowserDownload(
                  `${safeSlug}_source.csv`,
                  serializeToCsv(result.columns, result.rows),
                  'text/csv;charset=utf-8'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              {t.exportSourceCsv}
            </button>
            <button
              type="button"
              disabled={!gt.compare.enabled}
              onClick={() => triggerBrowserDownload(
                `${safeSlug}_clean_reference.csv`,
                serializeToCsv(result.columns, result.cleanReferenceRows),
                'text/csv;charset=utf-8'
              )}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              {lang === 'th' ? 'CSV ข้อมูลอ้างอิงสะอาด' : 'Clean Reference CSV'}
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
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              {t.exportCompareCsv}
            </button>
            <button
              type="button"
              disabled={exportingMode !== null}
              onClick={() => onExportXlsx('bundle')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              {exportingMode === 'bundle' ? UI_COPY[lang].downloading : t.exportPack}
            </button>
          </div>
        </div>

        {/* 4 Tier Buttons */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {tiers.map((tier) => {
            const isSelected = activeTier === tier.id;
            return (
              <button
                key={tier.id}
                type="button"
                onClick={() => onSelectSpec(createYggBenchmarkSpec(tier.id))}
                className={`text-left p-4 rounded-lg border transition-colors ${
                  isSelected
                    ? 'border-blue-700 bg-blue-50/70'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className={`font-semibold ${isSelected ? 'text-blue-900' : 'text-slate-900'}`}>
                    Tier {tier.id}
                  </span>
                  <span className="text-slate-500">{lang === 'th' ? tier.subTh : tier.subEn}</span>
                </div>
                <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-1.5">
                  {tier.rows}{' '}
                  <span className="text-xs font-sans font-normal text-slate-500">
                    {lang === 'th' ? 'รายการ' : 'rows'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* 6 Mandatory Cases Checklist */}
        <div className="pt-4 border-t border-slate-100">
          <div className="text-xs font-semibold text-slate-500 mb-3">{t.coverageTitle}</div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2">
            {pilotCounts.map((c) => (
              <div key={c.label} className="flex items-center justify-between gap-2 text-xs py-1">
                <span className="inline-flex items-center gap-2 text-slate-700 min-w-0">
                  {c.verified ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  )}
                  <span className="truncate">{c.label}</span>
                </span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 shrink-0">
                  {c.count.toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Answer Key Tabs */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900">{t.answerKeysTitle}</h2>

          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg self-start">
            {(['MANAGE', 'INSPECT', 'COMPARE', 'SUMMARY'] as YggMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setActiveMode(m)}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  activeMode === m
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        <div className="p-6">
          {activeMode === 'MANAGE' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-6">
                <div>
                  <div className="text-xs text-slate-500">Raw Rows</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                    {gt.manage.rawRowCount.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Unique IDs</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                    {gt.manage.uniqueRecordIdCount.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Clean Valid Rows</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-emerald-700 mt-1">
                    {gt.manage.cleanValidRowCount.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Quarantine Rows</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-amber-700 mt-1">
                    {(gt.manage.rawRowCount - gt.manage.cleanValidRowCount).toLocaleString()}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto border-t border-slate-200 pt-4">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-4 font-mono">Column</th>
                      <th className="py-2 px-4 text-right font-mono">Source Col #</th>
                      <th className="py-2 px-4 text-right font-mono">File B Col #</th>
                      <th className="py-2 pl-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {gt.manage.canonicalColumns.map((col, srcIdx) => {
                      const cmpIdx = gt.manage.columnPermutationMap[col];
                      const moved = cmpIdx !== undefined && cmpIdx !== srcIdx;
                      return (
                        <tr key={col}>
                          <td className="py-2 pr-4 font-mono font-medium text-slate-900">{col}</td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-600">{srcIdx}</td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-900">{cmpIdx ?? '—'}</td>
                          <td className={`py-2 pl-4 ${moved ? 'text-amber-700 font-medium' : 'text-slate-500'}`}>
                            {moved ? (lang === 'th' ? 'สลับตำแหน่งในไฟล์ B' : 'Permuted in File B') : 'Aligned'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeMode === 'INSPECT' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-6">
                <div>
                  <div className="text-xs text-slate-500">Total Faults</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                    {gt.inspect.totalInjectedAnomalies.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Critical</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-red-700 mt-1">
                    {gt.inspect.bySeverity.critical.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">High</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-amber-700 mt-1">
                    {gt.inspect.bySeverity.high.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Independent Recall</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-emerald-700 mt-1">
                    {(gt.inspect.independentRecallRate * 100).toFixed(2)}%
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto border-t border-slate-200 pt-4">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-4 font-mono">Anomaly Type</th>
                      <th className="py-2 pl-4 text-right">Expected Count</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {Object.entries(gt.inspect.byType).map(([k, v]) => (
                      <tr key={k}>
                        <td className="py-2 pr-4 font-mono text-slate-800">{k}</td>
                        <td className="py-2 pl-4 text-right font-mono tabular-nums font-medium text-slate-900">
                          {v.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeMode === 'COMPARE' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-6">
                <div>
                  <div className="text-xs text-slate-500">Matched by ID</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                    {gt.compare.matchedByRecordId.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Modified Records</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-red-700 mt-1">
                    {gt.compare.valueMismatchCount.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Missing / Added</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-amber-700 mt-1">
                    -{gt.compare.missingInComparisonCount} / +{gt.compare.addedInComparisonCount}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Balanced-Total Traps</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-emerald-700 mt-1">
                    {gt.compare.balancedTotalTrapCount}{' '}
                    <span className="text-xs font-sans font-normal text-slate-500">
                      {lang === 'th' ? 'คู่' : 'pairs'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto max-h-80 border-t border-slate-200 pt-4">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 bg-slate-50 sticky top-0">
                      <th className="py-2 px-3 font-mono">Record ID</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3">Field</th>
                      <th className="py-2 px-3 text-right font-mono">Clean Reference</th>
                      <th className="py-2 px-3 text-right font-mono">File B</th>
                      <th className="py-2 px-3 text-right font-mono">Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {gt.compare.diffSample.slice(0, 40).map((d, idx) => (
                      <tr key={`${d.recordId}-${idx}`} className="hover:bg-slate-50">
                        <td className="py-2 px-3 font-mono font-medium text-slate-900">{d.recordId}</td>
                        <td className="py-2 px-3 text-slate-700">
                          {d.status === 'modified'
                            ? d.isBalancedPairTrap ? 'Modified (Balanced Pair)' : 'Modified'
                            : d.status === 'missing_in_comparison'
                              ? 'Missing in File B'
                              : 'Added in File B'}
                        </td>
                        <td className="py-2 px-3 font-mono">{d.column ?? '—'}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                          {d.sourceValue ?? '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900">
                          {d.comparisonValue ?? '—'}
                        </td>
                        <td
                          className={`py-2 px-3 text-right font-mono tabular-nums font-medium ${
                            (d.numericDelta ?? 0) > 0
                              ? 'text-emerald-700'
                              : (d.numericDelta ?? 0) < 0
                                ? 'text-red-700'
                                : 'text-slate-400'
                          }`}
                        >
                          {d.numericDelta !== undefined
                            ? `${d.numericDelta > 0 ? '+' : ''}${d.numericDelta.toString()}`
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeMode === 'SUMMARY' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-6">
                <div>
                  <div className="text-xs text-slate-500">Clean Baseline Net</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                    {gt.summary.cleanReferenceNetTotal.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{' '}
                    <span className="text-xs font-normal text-slate-500">{gt.summary.currency}</span>
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Emitted Net Total</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                    {gt.summary.emittedNetTotal.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{' '}
                    <span className="text-xs font-normal text-slate-500">{gt.summary.currency}</span>
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Refunds ({gt.summary.refundCount})</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-red-700 mt-1">
                    -{gt.summary.refundTotal.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Net Variance</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-amber-700 mt-1">
                    {gt.summary.netVarianceFromCleanReference >= 0 ? '+' : ''}
                    {gt.summary.netVarianceFromCleanReference.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 border-t border-slate-200 pt-5">
                <div>
                  <h3 className="text-xs font-semibold text-slate-500 mb-3">
                    {lang === 'th' ? 'สรุปตามหมวดหมู่ / บัญชี' : 'Rollup by Category / Account'}
                  </h3>
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 pr-3">Group</th>
                        <th className="py-2 px-3 text-right">Rows</th>
                        <th className="py-2 pl-3 text-right">Net ({gt.summary.currency})</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {gt.summary.byCategoryOrAccount.map((item) => (
                        <tr key={item.key}>
                          <td className="py-2 pr-3 font-medium text-slate-800">{item.key}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                            {item.recordCount.toLocaleString()}
                          </td>
                          <td className="py-2 pl-3 text-right font-mono tabular-nums text-slate-900">
                            {item.netTotal.toLocaleString(undefined, {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-500 mb-3">
                    {lang === 'th' ? 'สรุปตามกลุ่มบุคคลจำลอง' : 'Rollup by Persona Archetype'}
                  </h3>
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 pr-3">Persona</th>
                        <th className="py-2 px-3 text-right">Rows</th>
                        <th className="py-2 pl-3 text-right">Net ({gt.summary.currency})</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {gt.summary.byPersona.map((item) => (
                        <tr key={item.key}>
                          <td className="py-2 pr-3 font-mono text-slate-800">{item.key}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                            {item.recordCount.toLocaleString()}
                          </td>
                          <td className="py-2 pl-3 text-right font-mono tabular-nums text-slate-900">
                            {item.netTotal.toLocaleString(undefined, {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
