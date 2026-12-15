import { describe, expect, it } from 'vitest';
import { computeIndependentGroundTruth, createYggBenchmarkSpec, generateSyntheticData } from '../src/engine/index.ts';

function testBundle() {
  const spec = createYggBenchmarkSpec('S', 'HAND-VERIFIED');
  spec.anomalies = [];
  spec.comparison = { enabled: true, shuffleRows: true, swapColumns: true, addRowRate: 0, dropRowRate: 0, balancedDriftPairs: 2 };
  return { spec, bundle: generateSyntheticData(spec) };
}

describe('ground truth regression controls', () => {
  it('checks the actual emitted cell, not only the injected row and rule', () => {
    const { spec, bundle } = testBundle();
    const row = bundle.sourceRows[0];
    const original = row.line_total;
    row.line_total = Number(original) + 1;
    bundle.injectedAnomalies.push({
      id: 'hand-control', type: 'amount_mismatch', severity: 'high', dataset: 'source',
      recordId: String(row.invoice_id), rowIndex: 0, column: 'line_total',
      originalValue: original, mutatedValue: row.line_total, personaArchetype: 'standard_customer',
      explanation: 'Hand-mutated amount', expectedDetectionRule: 'INSPECT_LINE_FORMULA_MISMATCH',
    });
    const checked = computeIndependentGroundTruth(spec, bundle);
    expect(checked.inspect.independentRecallRate).toBe(1);
    expect(checked.inspect.findings).toContainEqual({
      rowIndex: 0, sheetRow: 2, sheetColumn: 13, column: 'line_total',
      recordId: row.invoice_id, rule: 'INSPECT_LINE_FORMULA_MISMATCH',
    });
    bundle.injectedAnomalies.at(-1)!.column = 'tax_amount';
    expect(computeIndependentGroundTruth(spec, bundle).inspect.independentRecallRate).toBe(0);
    bundle.injectedAnomalies.at(-1)!.column = 'line_total';
    row.line_total = original;
    const repaired = computeIndependentGroundTruth(spec, bundle);
    expect(repaired.inspect.verificationPassed).toBe(false);
    expect(repaired.inspect.findings).toEqual([]);
    expect(repaired.datasetFingerprint).not.toBe(checked.datasetFingerprint);
  });

  it('preserves a negative half-cent and distinguishes zero-padded keys', () => {
    const { spec, bundle } = testBundle();
    bundle.sourceRows = [bundle.sourceRows[0], bundle.sourceRows[1], bundle.sourceRows[2]];
    Object.assign(bundle.sourceRows[0], {
      invoice_id: '0001', quantity: -1, unit_price: 1.005, discount_amount: 0, tax_amount: 0,
      line_total: -1.005, status: 'refunded',
    });
    Object.assign(bundle.sourceRows[1], {
      invoice_id: '1', quantity: 0, unit_price: 10, discount_amount: 0, tax_amount: 0,
      line_total: 0, status: 'completed',
    });
    Object.assign(bundle.sourceRows[2], {
      invoice_id: '0001', line_total: null, status: 'completed',
    });
    const { manage, summary, inspect } = computeIndependentGroundTruth(spec, bundle);
    expect(summary).toMatchObject({ emittedNetTotal: -1.01, refundCount: 1, refundTotal: 1.01, invalidNumericRowCount: 1 });
    expect(manage).toMatchObject({ uniqueRecordIdCount: 2, duplicateRowCount: 1, rowsWithMissingRequiredFields: 1 });
    expect(inspect.findings.filter(finding => finding.rule === 'INSPECT_LINE_FORMULA_MISMATCH')).toEqual([]);
  });

  it('identifies equal totals with wrong records, including physical coordinates after sorting', () => {
    const { spec, bundle } = testBundle();
    const audited = computeIndependentGroundTruth(spec, bundle);
    expect(audited.compare).toMatchObject({
      sourceBasis: 'clean_reference', columnsSwapped: true, rowsReordered: true,
      sourceRowCount: 100, comparisonRowCount: 100, grandTotalDeltaCents: 0,
      balancedTotalTrapCount: 2, valueMismatchCount: 4, ambiguousKeyCount: 0,
    });
    for (const diff of audited.compare.diffSample) {
      const col = bundle.comparisonColumns[diff.comparisonSheetColumn! - 1];
      const row = bundle.comparisonRows[diff.comparisonSheetRow! - 2];
      expect(col).toBe('line_total');
      expect(row.invoice_id).toBe(diff.recordId);
      expect(row[col]).toBe(diff.comparisonValue);
    }
    for (const anomaly of audited.inspect.anomalies.filter(item => item.sheetRow)) {
      expect(bundle.comparisonRows[anomaly.sheetRow! - 2].invoice_id).toBe(anomaly.recordId);
      expect(bundle.comparisonColumns[anomaly.sheetColumn! - 1]).toBe(anomaly.column);
    }
    const unchanged = bundle.comparisonRows.find(row =>
      !audited.compare.diffSample.some(diff => diff.recordId === row.invoice_id))!;
    unchanged.category = 'A changed non-amount cell';
    unchanged.line_total = Number(unchanged.line_total) + 0.001;
    const changed = computeIndependentGroundTruth(spec, bundle).compare;
    expect(changed.valueMismatchCount).toBe(5);
    expect(changed.diffSample.filter(diff => diff.recordId === unchanged.invoice_id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ column: 'category' }),
        expect.objectContaining({ column: 'line_total', numericDelta: 0.001, isBalancedPairTrap: false }),
      ])
    );
    bundle.comparisonRows.push({ ...unchanged });
    expect(computeIndependentGroundTruth(spec, bundle).compare.ambiguousKeyCount).toBe(1);
  });
});
