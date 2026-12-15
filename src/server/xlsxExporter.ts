import ExcelJS from 'exceljs';
import { PassThrough } from 'node:stream';
import type { SimulationResult } from '../engine/types.ts';

export type XlsxExportMode = 'source' | 'comparison' | 'clean-reference' | 'bundle';

/**
 * Generates an authentic multi-sheet .xlsx binary buffer using MIT-licensed ExcelJS.
 * Supports exporting source data, comparison file B (with swapped columns/rows),
 * or a complete Test Factory bundle with MANAGE/INSPECT/COMPARE/SUMMARY answer sheets.
 */
export async function buildXlsxBuffer(
  result: SimulationResult,
  mode: XlsxExportMode = 'bundle'
): Promise<Buffer> {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(chunk));
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream, useStyles: true, useSharedStrings: true });
  workbook.creator = 'Simulated Universe V1.0';
  const created = new Date(result.spec.createdAt);
  workbook.created = Number.isNaN(created.getTime()) ? new Date(0) : created;
  workbook.modified = workbook.created;

  const styleHeaderRow = (sheet: ReturnType<typeof workbook.addWorksheet>) => {
    const header = sheet.getRow(1);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF0F172A' },
    };
    header.commit();
  };

  const writeData = (name: string, columns: string[], rows: SimulationResult['rows']) => {
    const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = columns.map((col) => ({
      header: col,
      key: col,
      width: Math.max(14, Math.min(28, col.length + 4)),
    }));
    styleHeaderRow(sheet);
    for (const row of rows) sheet.addRow(row).commit();
    sheet.commit();
  };

  if (mode === 'source' || mode === 'bundle') writeData('Source_Data', result.columns, result.rows);
  if (mode === 'comparison' || mode === 'bundle' && result.spec.comparison.enabled) {
    writeData('Comparison_Data', result.comparisonColumns, result.comparisonRows);
  }
  if (mode === 'clean-reference' || mode === 'bundle' && result.spec.comparison.enabled) {
    writeData('Clean_Reference', result.columns, result.cleanReferenceRows);
  }

  if (mode === 'bundle') {
    const gt = result.groundTruth;

    // Sheet: GT_SUMMARY
    const sumSheet = workbook.addWorksheet('GT_SUMMARY');
    sumSheet.columns = [
      { header: 'Metric', key: 'metric', width: 36 },
      { header: 'Value', key: 'value', width: 28 },
    ];
    const sumSheetRows = [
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
    ];
    styleHeaderRow(sumSheet);
    for (const row of sumSheetRows) sumSheet.addRow(row).commit();
    sumSheet.commit();

    // Sheet: GT_MANAGE_COMPARE
    const mcSheet = workbook.addWorksheet('GT_MANAGE_COMPARE');
    mcSheet.columns = [
      { header: 'Mode', key: 'mode', width: 16 },
      { header: 'Metric', key: 'metric', width: 36 },
      { header: 'Expected Answer', key: 'value', width: 32 },
    ];
    const mcSheetRows = [
      { mode: 'MANAGE', metric: 'Raw Row Count', value: gt.manage.rawRowCount },
      { mode: 'MANAGE', metric: 'Unique Record IDs', value: gt.manage.uniqueRecordIdCount },
      { mode: 'MANAGE', metric: 'Duplicate Rows', value: gt.manage.duplicateRowCount },
      { mode: 'MANAGE', metric: 'Rows Missing Required Fields', value: gt.manage.rowsWithMissingRequiredFields },
      { mode: 'MANAGE', metric: 'Rows With Non-ISO Dates', value: gt.manage.rowsWithNonIsoDates },
      { mode: 'MANAGE', metric: 'Rows With Type Violations', value: gt.manage.rowsWithTypeViolations },
      { mode: 'MANAGE', metric: 'Clean Valid Row Count', value: gt.manage.cleanValidRowCount },
      { mode: 'COMPARE', metric: 'Source Basis', value: gt.compare.sourceBasis },
      { mode: 'COMPARE', metric: 'Rows Reordered', value: String(gt.compare.rowsReordered) },
      { mode: 'COMPARE', metric: 'Columns Swapped', value: String(gt.compare.columnsSwapped) },
      { mode: 'COMPARE', metric: 'Matched By Record ID', value: gt.compare.matchedByRecordId },
      { mode: 'COMPARE', metric: 'Missing In Comparison', value: gt.compare.missingInComparisonCount },
      { mode: 'COMPARE', metric: 'Added In Comparison', value: gt.compare.addedInComparisonCount },
      { mode: 'COMPARE', metric: 'Value Mismatches', value: gt.compare.valueMismatchCount },
      { mode: 'COMPARE', metric: 'Grand Total Delta (Cents)', value: gt.compare.grandTotalDeltaCents },
      { mode: 'COMPARE', metric: 'Balanced-Total Trap Pairs', value: gt.compare.balancedTotalTrapCount },
      { mode: 'COMPARE', metric: 'Balanced-Total Trap Detected', value: String(gt.compare.balancedTotalTrapDetected) },
    ];
    styleHeaderRow(mcSheet);
    for (const row of mcSheetRows) mcSheet.addRow(row).commit();
    mcSheet.commit();

    // Sheet: GT_INSPECT_ANOMALIES
    const anomSheet = workbook.addWorksheet('GT_INSPECT_ANOMALIES');
    anomSheet.columns = [
      { header: 'Anomaly ID', key: 'id', width: 14 },
      { header: 'Dataset', key: 'dataset', width: 12 },
      { header: 'Type', key: 'type', width: 24 },
      { header: 'Severity', key: 'severity', width: 12 },
      { header: 'Row Index (0-based)', key: 'rowIndex', width: 20 },
      { header: 'Sheet Row (1-based)', key: 'sheetRow', width: 20 },
      { header: 'Sheet Column (1-based)', key: 'sheetColumn', width: 22 },
      { header: 'Paired Sheet Row', key: 'pairSheetRow', width: 18 },
      { header: 'Record ID', key: 'recordId', width: 16 },
      { header: 'Column', key: 'column', width: 18 },
      { header: 'Original Value', key: 'originalValue', width: 18 },
      { header: 'Mutated Value', key: 'mutatedValue', width: 18 },
      { header: 'Pair Record ID', key: 'pairRecordId', width: 16 },
      { header: 'Delta Amount', key: 'deltaAmount', width: 14 },
      { header: 'Expected Detection Rule', key: 'expectedDetectionRule', width: 30 },
      { header: 'Explanation', key: 'explanation', width: 52 },
    ];
    styleHeaderRow(anomSheet);
    for (const a of gt.inspect.anomalies) {
      anomSheet.addRow({
        id: a.id,
        dataset: a.dataset,
        type: a.type,
        severity: a.severity,
        rowIndex: a.rowIndex < 0 ? undefined : a.rowIndex,
        sheetRow: a.sheetRow,
        sheetColumn: a.sheetColumn,
        pairSheetRow: a.pairSheetRow,
        recordId: a.recordId,
        column: a.column,
        originalValue: a.originalValue === null ? 'NULL' : String(a.originalValue),
        mutatedValue: a.mutatedValue === null ? 'NULL' : String(a.mutatedValue),
        pairRecordId: a.pairRecordId ?? '',
        deltaAmount: a.deltaAmount ?? '',
        expectedDetectionRule: a.expectedDetectionRule,
        explanation: a.explanation,
      }).commit();
    }
    anomSheet.commit();
  }

  await workbook.commit();
  return Buffer.concat(chunks);
}
