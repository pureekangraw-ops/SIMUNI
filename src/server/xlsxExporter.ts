import ExcelJS from 'exceljs';
import type { SimulationResult } from '../engine/types.ts';

export type XlsxExportMode = 'source' | 'comparison' | 'bundle';

/**
 * Generates an authentic multi-sheet .xlsx binary buffer using MIT-licensed ExcelJS.
 * Supports exporting source data, comparison file B (with swapped columns/rows),
 * or a complete Test Factory bundle with MANAGE/INSPECT/COMPARE/SUMMARY answer sheets.
 */
export async function buildXlsxBuffer(
  result: SimulationResult,
  mode: XlsxExportMode = 'bundle'
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Simulated Universe V1.0';
  workbook.created = new Date();

  const styleHeaderRow = (sheet: ExcelJS.Worksheet) => {
    const header = sheet.getRow(1);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF0F172A' },
    };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
  };

  if (mode === 'source' || mode === 'bundle') {
    const srcSheet = workbook.addWorksheet('Source_Data');
    srcSheet.columns = result.columns.map((col) => ({
      header: col,
      key: col,
      width: Math.max(14, Math.min(28, col.length + 4)),
    }));
    for (let i = 0; i < result.rows.length; i++) {
      srcSheet.addRow(result.rows[i]);
    }
    styleHeaderRow(srcSheet);
  }

  if (
    (mode === 'comparison' || mode === 'bundle') &&
    result.comparisonRows.length > 0
  ) {
    const cmpSheet = workbook.addWorksheet('Comparison_Data');
    cmpSheet.columns = result.comparisonColumns.map((col) => ({
      header: col,
      key: col,
      width: Math.max(14, Math.min(28, col.length + 4)),
    }));
    for (let i = 0; i < result.comparisonRows.length; i++) {
      cmpSheet.addRow(result.comparisonRows[i]);
    }
    styleHeaderRow(cmpSheet);
  }

  if (mode === 'bundle') {
    const gt = result.groundTruth;

    // Sheet: GT_SUMMARY
    const sumSheet = workbook.addWorksheet('GT_SUMMARY');
    sumSheet.columns = [
      { header: 'Metric', key: 'metric', width: 36 },
      { header: 'Value', key: 'value', width: 28 },
    ];
    sumSheet.addRows([
      { metric: 'Scenario ID', value: result.spec.id },
      { metric: 'Scenario Name', value: result.spec.name },
      { metric: 'Domain', value: result.spec.domain },
      { metric: 'Deterministic Seed', value: result.spec.seed },
      { metric: 'Dataset Fingerprint', value: gt.datasetFingerprint },
      { metric: 'Comparison Fingerprint', value: gt.comparisonFingerprint ?? 'N/A' },
      { metric: 'Arithmetic Verification Method', value: gt.arithmeticMethod },
      { metric: 'Currency', value: gt.summary.currency },
      { metric: 'Clean Reference Gross Total', value: gt.summary.cleanReferenceGrossTotal },
      { metric: 'Clean Reference Net Total', value: gt.summary.cleanReferenceNetTotal },
      { metric: 'Emitted Gross Total', value: gt.summary.emittedGrossTotal },
      { metric: 'Emitted Net Total', value: gt.summary.emittedNetTotal },
      { metric: 'Emitted Discount Total', value: gt.summary.emittedDiscountTotal },
      { metric: 'Emitted Tax Total', value: gt.summary.emittedTaxTotal },
      { metric: 'Refund Record Count', value: gt.summary.refundCount },
      { metric: 'Refund Value Total', value: gt.summary.refundTotal },
      { metric: 'Invalid Numeric Rows', value: gt.summary.invalidNumericRowCount },
      { metric: 'Net Variance vs Clean Reference', value: gt.summary.netVarianceFromCleanReference },
    ]);
    styleHeaderRow(sumSheet);

    // Sheet: GT_MANAGE_COMPARE
    const mcSheet = workbook.addWorksheet('GT_MANAGE_COMPARE');
    mcSheet.columns = [
      { header: 'Mode', key: 'mode', width: 16 },
      { header: 'Metric', key: 'metric', width: 36 },
      { header: 'Expected Answer', key: 'value', width: 32 },
    ];
    mcSheet.addRows([
      { mode: 'MANAGE', metric: 'Raw Row Count', value: gt.manage.rawRowCount },
      { mode: 'MANAGE', metric: 'Unique Record IDs', value: gt.manage.uniqueRecordIdCount },
      { mode: 'MANAGE', metric: 'Duplicate Rows', value: gt.manage.duplicateRowCount },
      { mode: 'MANAGE', metric: 'Rows Missing Required Fields', value: gt.manage.rowsWithMissingRequiredFields },
      { mode: 'MANAGE', metric: 'Rows With Non-ISO Dates', value: gt.manage.rowsWithNonIsoDates },
      { mode: 'MANAGE', metric: 'Rows With Type Violations', value: gt.manage.rowsWithTypeViolations },
      { mode: 'MANAGE', metric: 'Clean Valid Row Count', value: gt.manage.cleanValidRowCount },
      { mode: 'COMPARE', metric: 'Rows Reordered', value: String(gt.compare.rowsReordered) },
      { mode: 'COMPARE', metric: 'Columns Swapped', value: String(gt.compare.columnsSwapped) },
      { mode: 'COMPARE', metric: 'Matched By Record ID', value: gt.compare.matchedByRecordId },
      { mode: 'COMPARE', metric: 'Missing In Comparison', value: gt.compare.missingInComparisonCount },
      { mode: 'COMPARE', metric: 'Added In Comparison', value: gt.compare.addedInComparisonCount },
      { mode: 'COMPARE', metric: 'Value Mismatches', value: gt.compare.valueMismatchCount },
      { mode: 'COMPARE', metric: 'Grand Total Delta (Cents)', value: gt.compare.grandTotalDeltaCents },
      { mode: 'COMPARE', metric: 'Balanced-Total Trap Pairs', value: gt.compare.balancedTotalTrapCount },
      { mode: 'COMPARE', metric: 'Balanced-Total Trap Detected', value: String(gt.compare.balancedTotalTrapDetected) },
    ]);
    styleHeaderRow(mcSheet);

    // Sheet: GT_INSPECT_ANOMALIES
    const anomSheet = workbook.addWorksheet('GT_INSPECT_ANOMALIES');
    anomSheet.columns = [
      { header: 'Anomaly ID', key: 'id', width: 14 },
      { header: 'Dataset', key: 'dataset', width: 12 },
      { header: 'Type', key: 'type', width: 24 },
      { header: 'Severity', key: 'severity', width: 12 },
      { header: 'Row Index', key: 'rowIndex', width: 12 },
      { header: 'Record ID', key: 'recordId', width: 16 },
      { header: 'Column', key: 'column', width: 18 },
      { header: 'Original Value', key: 'originalValue', width: 18 },
      { header: 'Mutated Value', key: 'mutatedValue', width: 18 },
      { header: 'Pair Record ID', key: 'pairRecordId', width: 16 },
      { header: 'Delta Amount', key: 'deltaAmount', width: 14 },
      { header: 'Expected Detection Rule', key: 'expectedDetectionRule', width: 30 },
      { header: 'Explanation', key: 'explanation', width: 52 },
    ];
    const cappedAnomalies = gt.inspect.anomalies.slice(0, 25000);
    for (const a of cappedAnomalies) {
      anomSheet.addRow({
        id: a.id,
        dataset: a.dataset,
        type: a.type,
        severity: a.severity,
        rowIndex: a.rowIndex,
        recordId: a.recordId,
        column: a.column,
        originalValue: a.originalValue === null ? 'NULL' : String(a.originalValue),
        mutatedValue: a.mutatedValue === null ? 'NULL' : String(a.mutatedValue),
        pairRecordId: a.pairRecordId ?? '',
        deltaAmount: a.deltaAmount ?? '',
        expectedDetectionRule: a.expectedDetectionRule,
        explanation: a.explanation,
      });
    }
    styleHeaderRow(anomSheet);
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
