import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import type { AnomalyType, ScenarioSpecification, SimulationResult } from '../engine/types.ts';
import { UI_COPY, type UiLang } from '../i18n/labels.ts';

interface DataExplorerViewProps {
  lang: UiLang;
  result: SimulationResult;
  onUpdateSpec: (spec: ScenarioSpecification) => void;
}

type ExplorerMode = 'source' | 'comparison' | 'faults' | 'personas';
const PAGE_SIZE = 40;

const ANOMALY_NAMES: Record<AnomalyType, { th: string; en: string }> = {
  balanced_total_mismatch: {
    th: 'ยอดรวมตรง แต่ยอดรายรายการผิด (+Δ / -Δ)',
    en: 'Balanced-Total Line Trap (+Δ / -Δ)',
  },
  amount_mismatch: {
    th: 'ยอดคำนวณไม่ตรงสูตร',
    en: 'Standalone Formula Mismatch',
  },
  row_column_swap: {
    th: 'สลับลำดับแถวและคอลัมน์ (ไฟล์ B)',
    en: 'Row & Column Swap (File B)',
  },
  decimal_precision: {
    th: 'ทศนิยมละเอียด 3–4 ตำแหน่ง',
    en: 'Sub-Cent Decimal Precision',
  },
  refund_record: {
    th: 'รายการคืนเงิน / ใบลดหนี้',
    en: 'Refunds & Credit Notes',
  },
  duplicate_record: {
    th: 'แถวซ้ำ / รหัสเอกสารซ้ำ',
    en: 'Duplicate Records / IDs',
  },
  missing_data: {
    th: 'ช่องข้อมูลจำเป็นว่าง (NULL)',
    en: 'Missing Required Fields',
  },
  mixed_date_format: {
    th: 'รูปแบบวันที่ปะปนกัน',
    en: 'Mixed Regional Date Formats',
  },
  type_mismatch: {
    th: 'ข้อมูลผิดประเภท (ตัวอักษรในช่องตัวเลข)',
    en: 'Numeric Type Violations',
  },
  unexpected_behavior: {
    th: 'กรณีพิเศษที่มักคาดไม่ถึง',
    en: 'Developer Blind-Spot Outliers',
  },
};

export const DataExplorerView: React.FC<DataExplorerViewProps> = ({
  lang,
  result,
  onUpdateSpec,
}) => {
  const t = UI_COPY[lang].explorer;
  const [mode, setMode] = useState<ExplorerMode>('source');
  const [search, setSearch] = useState('');
  const [onlyFaults, setOnlyFaults] = useState(false);
  const [faultTypeFilter, setFaultTypeFilter] = useState<'all' | AnomalyType>('all');
  const [showTuner, setShowTuner] = useState(false);
  const [page, setPage] = useState(0);

  const anomalyRowSet = useMemo(() => {
    const set = new Set<number>();
    for (const a of result.groundTruth.inspect.anomalies) {
      if (a.dataset === 'source') set.add(a.rowIndex);
    }
    return set;
  }, [result]);

  const activeColumns = mode === 'comparison' ? result.comparisonColumns : result.columns;
  const activeRows = mode === 'comparison' ? result.comparisonRows : result.rows;

  const filteredRowIndices = useMemo(() => {
    if (mode !== 'source' && mode !== 'comparison') return [];
    const q = search.trim().toLowerCase();
    const out: number[] = [];
    for (let i = 0; i < activeRows.length; i++) {
      if (mode === 'source' && onlyFaults && !anomalyRowSet.has(i)) continue;
      if (q) {
        const row = activeRows[i];
        let matched = false;
        for (let c = 0; c < activeColumns.length; c++) {
          const v = row[activeColumns[c]];
          if (v !== null && v !== undefined && String(v).toLowerCase().includes(q)) {
            matched = true;
            break;
          }
        }
        if (!matched) continue;
      }
      out.push(i);
    }
    return out;
  }, [mode, activeRows, activeColumns, search, onlyFaults, anomalyRowSet]);

  const filteredAnomalies = useMemo(() => {
    if (mode !== 'faults') return [];
    const q = search.trim().toLowerCase();
    return result.groundTruth.inspect.anomalies.filter((a) => {
      if (faultTypeFilter !== 'all' && a.type !== faultTypeFilter) return false;
      if (!q) return true;
      return (
        a.recordId.toLowerCase().includes(q) ||
        a.column.toLowerCase().includes(q) ||
        a.explanation.toLowerCase().includes(q)
      );
    });
  }, [mode, result.groundTruth.inspect.anomalies, faultTypeFilter, search]);

  const totalItems =
    mode === 'faults'
      ? filteredAnomalies.length
      : mode === 'personas'
        ? result.personas.length
        : filteredRowIndices.length;

  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);

  const handleToggleRule = (type: AnomalyType, enabled: boolean) => {
    onUpdateSpec({
      ...result.spec,
      anomalies: result.spec.anomalies.map((r) => (r.type === type ? { ...r, enabled } : r)),
    });
  };

  const handleRateChange = (type: AnomalyType, rate: number) => {
    onUpdateSpec({
      ...result.spec,
      anomalies: result.spec.anomalies.map((r) =>
        r.type === type ? { ...r, rate: Math.max(0, rate) } : r
      ),
    });
  };

  const switchMode = (next: ExplorerMode) => {
    setMode(next);
    setPage(0);
  };

  return (
    <div className="space-y-6">
      {/* Header & Clean Controls */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">{t.title}</h1>
            <p className="text-sm text-slate-600 mt-1">{t.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => setShowTuner((v) => !v)}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              showTuner
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            {showTuner ? t.hideTune : t.tuneFaults}
          </button>
        </div>

        {/* Collapsible Fault Rate Tuner */}
        {showTuner && (
          <div className="pt-4 border-t border-slate-200">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2.5 text-xs">
              {result.spec.anomalies.map((rule) => (
                <div
                  key={rule.type}
                  className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-100"
                >
                  <label className="inline-flex items-center gap-2.5 text-slate-800 cursor-pointer min-w-0">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={(e) => handleToggleRule(rule.type, e.target.checked)}
                      className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                    />
                    <span className="truncate">{ANOMALY_NAMES[rule.type][lang]}</span>
                  </label>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      type="number"
                      step={
                        rule.type === 'balanced_total_mismatch' || rule.type === 'row_column_swap'
                          ? 1
                          : 0.005
                      }
                      min={0}
                      max={rule.type === 'balanced_total_mismatch' ? 100 : 0.25}
                      value={rule.rate}
                      onChange={(e) => handleRateChange(rule.type, Number(e.target.value))}
                      className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-right font-mono tabular-nums text-xs text-slate-900"
                    />
                    <span className="w-12 text-right font-mono tabular-nums text-slate-500">
                      {(result.groundTruth.inspect.byType[rule.type] ?? 0).toLocaleString()}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Main Unified Table Container */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Toolbar */}
        <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => switchMode('source')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'source'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.tabSource} ({result.rows.length.toLocaleString()})
              </button>
              <button
                type="button"
                disabled={result.comparisonRows.length === 0}
                onClick={() => switchMode('comparison')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap disabled:opacity-40 ${
                  mode === 'comparison'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.tabCompare} ({result.comparisonRows.length.toLocaleString()})
              </button>
              <button
                type="button"
                onClick={() => switchMode('faults')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'faults'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.tabFaults} ({result.groundTruth.inspect.totalInjectedAnomalies.toLocaleString()})
              </button>
              <button
                type="button"
                onClick={() => switchMode('personas')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'personas'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.tabPersonas} ({result.personas.length})
              </button>
            </div>

            {mode === 'source' && (
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={onlyFaults}
                  onChange={(e) => {
                    setOnlyFaults(e.target.checked);
                    setPage(0);
                  }}
                  className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                />
                {t.onlyFaults}
              </label>
            )}

            {mode === 'faults' && (
              <select
                value={faultTypeFilter}
                onChange={(e) => {
                  setFaultTypeFilter(e.target.value as 'all' | AnomalyType);
                  setPage(0);
                }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="all">{lang === 'th' ? 'ทุกประเภท' : 'All Fault Types'}</option>
                {(Object.keys(ANOMALY_NAMES) as AnomalyType[]).map((key) => (
                  <option key={key} value={key}>
                    {ANOMALY_NAMES[key][lang]} ({result.groundTruth.inspect.byType[key] ?? 0})
                  </option>
                ))}
              </select>
            )}
          </div>

          {mode !== 'personas' && (
            <div className="relative w-full lg:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
                placeholder={t.searchPlaceholder}
                className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          )}
        </div>

        {/* Table Body */}
        <div className="overflow-x-auto">
          {(mode === 'source' || mode === 'comparison') && (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 px-3 font-mono w-14">#</th>
                  {activeColumns.map((col) => (
                    <th key={col} className="py-2.5 px-3 font-mono whitespace-nowrap">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRowIndices
                  .slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
                  .map((rowIdx) => {
                    const row = activeRows[rowIdx];
                    const isFlagged = mode === 'source' && anomalyRowSet.has(rowIdx);
                    return (
                      <tr
                        key={rowIdx}
                        className={isFlagged ? 'bg-amber-50/70 hover:bg-amber-50' : 'hover:bg-slate-50'}
                      >
                        <td className="py-2.5 px-3 font-mono tabular-nums text-slate-400">{rowIdx}</td>
                        {activeColumns.map((col) => {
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
          )}

          {mode === 'faults' && (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 px-4 font-mono">{lang === 'th' ? 'ชีต · แถว / คอลัมน์' : 'Sheet · Row / Column'}</th>
                  <th className="py-2.5 px-3 font-mono">Record ID</th>
                  <th className="py-2.5 px-3">{lang === 'th' ? 'ประเภทความผิดปกติ' : 'Fault Type'}</th>
                  <th className="py-2.5 px-3 font-mono">{lang === 'th' ? 'คอลัมน์' : 'Column'}</th>
                  <th className="py-2.5 px-3 font-mono">{lang === 'th' ? 'ค่าเดิม' : 'Original'}</th>
                  <th className="py-2.5 px-3 font-mono">{lang === 'th' ? 'ค่าที่แทรก' : 'Mutated'}</th>
                  <th className="py-2.5 px-4">{lang === 'th' ? 'คำอธิบาย' : 'Details'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAnomalies
                  .slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
                  .map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500">{a.sheetRow ? `${a.dataset === 'source' ? 'Source' : 'B'} · ${a.sheetRow} / ${a.sheetColumn}` : '—'}</td>
                      <td className="py-2.5 px-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                        {a.recordId}
                      </td>
                      <td className="py-2.5 px-3 text-slate-800 whitespace-nowrap">
                        {ANOMALY_NAMES[a.type][lang]}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">{a.column}</td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 max-w-[120px] truncate">
                        {a.originalValue === null ? 'NULL' : String(a.originalValue)}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-red-700 font-medium max-w-[120px] truncate">
                        {a.mutatedValue === null ? 'NULL' : a.mutatedValue === '' ? '(empty)' : String(a.mutatedValue)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 max-w-md truncate">{a.explanation}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}

          {mode === 'personas' && (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 px-4">{lang === 'th' ? 'ชื่อบุคคลจำลอง' : 'Persona'}</th>
                  <th className="py-2.5 px-3">{lang === 'th' ? 'บทบาท' : 'Archetype'}</th>
                  <th className="py-2.5 px-3">{lang === 'th' ? 'พฤติกรรมเด่น' : 'Behavior Pattern'}</th>
                  <th className="py-2.5 px-3 text-right">{lang === 'th' ? 'โอกาสกรอกผิด' : 'Error Rate'}</th>
                  <th className="py-2.5 px-4 text-right">{lang === 'th' ? 'จำนวนรายการ' : 'Assigned Rows'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {result.personas.map((p) => (
                  <tr key={p.personaId} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                      {p.displayName}{' '}
                      <span className="font-mono text-slate-400 font-normal">{p.personaId}</span>
                    </td>
                    <td className="py-3 px-3 text-slate-700 whitespace-nowrap">{p.archetypeLabel}</td>
                    <td className="py-3 px-3 text-slate-600">{p.typicalBehaviors[0]}</td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                      {(p.errorPropensity * 100).toFixed(1)}%
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                      {p.assignedRecordCount.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Pagination */}
        {mode !== 'personas' && (
          <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
            <div className="font-mono tabular-nums">
              {t.showing} {totalItems === 0 ? 0 : safePage * PAGE_SIZE + 1}–
              {Math.min((safePage + 1) * PAGE_SIZE, totalItems)} {t.of}{' '}
              {totalItems.toLocaleString()} {t.rowsUnit}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                {t.prev}
              </button>
              <span className="font-mono tabular-nums px-1">
                {safePage + 1} / {totalPages.toLocaleString()}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages - 1}
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                {t.next}
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
