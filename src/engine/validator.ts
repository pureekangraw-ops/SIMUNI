import { DOMAIN_SCHEMAS, type GeneratedRawBundle } from './generator.ts';
import { computeDatasetFingerprint } from './prng.ts';
import { decimalMicros, microsToCents, roundedMoney } from './validationArithmetic.ts';
import type {
  AnomalySeverity,
  AnomalyType,
  CompareDiffItem,
  CompareGroundTruth,
  DataRow,
  DomainType,
  GroundTruthBundle,
  InspectGroundTruth,
  InspectFinding,
  ManageGroundTruth,
  ScenarioSpecification,
  SummaryBreakdownItem,
  SummaryGroundTruth,
} from './types.ts';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const formulaInputs = {
  sales: ['quantity', 'unit_price', 'discount_amount', 'tax_amount'],
  accounting: ['credit', 'debit'],
  inventory: ['closing_qty', 'unit_cost'],
  customers: ['quantity', 'unit_amount', 'fee_amount'],
};

function isRefund(row: DataRow): boolean {
  return row.status === 'refunded' || row.status === 'returned_to_vendor' ||
    row.transaction_type === 'refund' || row.entry_type === 'refund_credit_memo';
}


function isValidNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function hasSubCentPrecision(v: unknown): boolean {
  if (!isValidNumber(v)) return false;
  return decimalMicros(v) % 100 !== 0;
}

/**
 * Independently checks whether a row's internal line-level formula matches its reported amount.
 * Uses pure integer micro-unit arithmetic — completely independent of the generator and any AI output.
 */
function checkLineFormulaMismatch(domain: DomainType, row: DataRow): boolean {
  if (domain === 'sales') {
    const qty = row.quantity;
    const price = row.unit_price;
    const disc = row.discount_amount;
    const tax = row.tax_amount;
    const total = row.line_total;
    if (
      !isValidNumber(qty) ||
      !isValidNumber(price) ||
      !isValidNumber(disc) ||
      !isValidNumber(tax) ||
      !isValidNumber(total)
    ) {
      return false; // Handled by missing/type validator
    }
    const expectedMicros = Math.round(qty * decimalMicros(price)) - decimalMicros(disc) + decimalMicros(tax);
    const actualMicros = decimalMicros(total);
    return Math.abs(expectedMicros - actualMicros) !== 0;
  }

  if (domain === 'accounting') {
    const debit = row.debit;
    const credit = row.credit;
    const net = row.net_amount;
    if (!isValidNumber(debit) || !isValidNumber(credit) || !isValidNumber(net)) return false;
    const expectedMicros = decimalMicros(credit) - decimalMicros(debit);
    const actualMicros = decimalMicros(net);
    return Math.abs(expectedMicros - actualMicros) !== 0;
  }

  if (domain === 'inventory') {
    const closing = row.closing_qty;
    const cost = row.unit_cost;
    const val = row.stock_value;
    if (!isValidNumber(closing) || !isValidNumber(cost) || !isValidNumber(val)) return false;
    const expectedMicros = Math.round(closing * decimalMicros(cost));
    const actualMicros = decimalMicros(val);
    return Math.abs(expectedMicros - actualMicros) !== 0;
  }

  // customers
  const qty = row.quantity;
  const unit = row.unit_amount;
  const fee = row.fee_amount;
  const net = row.net_amount;
  if (!isValidNumber(qty) || !isValidNumber(unit) || !isValidNumber(fee) || !isValidNumber(net)) {
    return false;
  }
  const sign = row.transaction_type === 'refund' ? -1 : 1;
  const expectedMicros = sign * (Math.round(qty * decimalMicros(unit)) - decimalMicros(fee));
  const actualMicros = decimalMicros(net);
  return Math.abs(expectedMicros - actualMicros) !== 0;
}

/**
 * Independent Validator:
 * Computes MANAGE, INSPECT, COMPARE, and SUMMARY Ground Truth strictly via deterministic
 * algorithmic passes over the emitted datasets. Never uses AI answers as Ground Truth.
 */
export function computeIndependentGroundTruth(
  spec: ScenarioSpecification,
  bundle: GeneratedRawBundle
): GroundTruthBundle {
  const schema = DOMAIN_SCHEMAS[spec.domain];
  const { columns, cleanRows, sourceRows, comparisonColumns, comparisonRows, injectedAnomalies } = bundle;

  // ---------------------------------------------------------------------------
  // 1. MANAGE & INDEPENDENT INSPECT SCAN PASS
  // ---------------------------------------------------------------------------
  const seenIds = new Set<string>();
  const duplicateIndices = new Set<number>();
  const missingReqIndices = new Set<number>();
  const nonIsoDateIndices = new Set<number>();
  const typeViolationIndices = new Set<number>();
  const quarantineSet = new Set<number>();

  const findings: InspectFinding[] = [];
  const detectedCells = new Set<string>();
  const rowColumnKey = (rowIndex: number, column: string, rule: string) =>
    `${rowIndex}:${column}:${rule}`;
  const sourceColumnIndex = new Map(columns.map((column, index) => [column, index + 1]));
  const markDetected = (rowIndex: number, column: string, rule: string) => {
    detectedCells.add(rowColumnKey(rowIndex, column, rule));
    findings.push({
      rowIndex,
      sheetRow: rowIndex + 2,
      sheetColumn: sourceColumnIndex.get(column)!,
      column,
      rule,
      recordId: String(sourceRows[rowIndex][schema.idColumn] ?? ''),
    });
  };

  const numericColumns = [...formulaInputs[spec.domain], schema.amountColumn];
  const precisionColumns = columns.filter(column =>
    ['unit_price', 'unit_cost', 'unit_amount', schema.amountColumn].includes(column)
  );
  for (let i = 0; i < sourceRows.length; i++) {
    const row = sourceRows[i];
    const recId = String(row[schema.idColumn] ?? '');

    // Duplicate ID check
    if (recId && seenIds.has(recId)) {
      duplicateIndices.add(i);
      quarantineSet.add(i);
      markDetected(i, schema.idColumn, 'MANAGE_DUPLICATE_ID_DETECTION');
    } else if (recId) {
      seenIds.add(recId);
    }

    // Missing required fields check
    let hasMissing = false;
    for (const reqCol of schema.requiredColumns) {
      const val = row[reqCol];
      if (val === null || val === undefined || val === '') {
        hasMissing = true;
        markDetected(i, reqCol, 'MANAGE_MISSING_REQUIRED_FIELD');
      }
    }
    if (hasMissing) {
      missingReqIndices.add(i);
      quarantineSet.add(i);
    }

    // Date format & temporal outlier check
    const rawDate = row[schema.dateColumn];
    if (rawDate !== null && rawDate !== undefined && rawDate !== '') {
      const dateStr = String(rawDate);
      if (!ISO_DATE_REGEX.test(dateStr)) {
        nonIsoDateIndices.add(i);
        quarantineSet.add(i);
        markDetected(i, schema.dateColumn, 'MANAGE_DATE_FORMAT_NORMALIZATION');
      } else if (dateStr > '2030-01-01') {
        markDetected(i, schema.dateColumn, 'INSPECT_TEMPORAL_OUTLIER');
      }
    }

    const rawAmt = row[schema.amountColumn];
    for (const column of numericColumns) {
      const value = row[column];
      if (value !== null && value !== undefined && value !== '' && !isValidNumber(value)) {
        typeViolationIndices.add(i);
        quarantineSet.add(i);
        markDetected(i, column, 'INSPECT_NUMERIC_TYPE_VIOLATION');
      }
    }
    // Line-item formula mismatch check (catches both standalone & balanced-total traps!)
    if (checkLineFormulaMismatch(spec.domain, row)) {
      quarantineSet.add(i);
      markDetected(i, schema.amountColumn, 'INSPECT_LINE_FORMULA_MISMATCH');
    }

    // Sub-cent decimal precision check
    for (const column of precisionColumns) {
      if (hasSubCentPrecision(row[column])) {
        markDetected(i, column, 'INSPECT_HIGH_PRECISION_DECIMAL');
      }
    }

    // Refund check
    if (isRefund(row)) {
      markDetected(i, spec.domain === 'inventory' ? 'status' : schema.amountColumn, 'SUMMARY_REFUND_TRACKING');
    }

    // Whitespace hygiene check
    const catVal = row[schema.categoryColumn];
    if (typeof catVal === 'string' && (catVal !== catVal.trim() || catVal.includes('\u00A0'))) {
      markDetected(i, schema.categoryColumn, 'MANAGE_WHITESPACE_HYGIENE');
    }

    // Zero-value record check
    if (isValidNumber(rawAmt) && rawAmt === 0) {
      markDetected(i, schema.amountColumn, 'INSPECT_ZERO_VALUE_RECORD');
    }
  }

  const manage: ManageGroundTruth = {
    canonicalColumns: columns.slice(),
    sourceColumns: columns.slice(),
    comparisonColumns: comparisonColumns.slice(),
    columnPermutationMap: Object.fromEntries((spec.comparison.enabled ? comparisonColumns : columns).map((column, i) => [column, i])),
    rawRowCount: sourceRows.length,
    uniqueRecordIdCount: seenIds.size,
    duplicateRowCount: duplicateIndices.size,
    rowsWithMissingRequiredFields: missingReqIndices.size,
    rowsWithNonIsoDates: nonIsoDateIndices.size,
    rowsWithTypeViolations: typeViolationIndices.size,
    cleanValidRowCount: sourceRows.length - quarantineSet.size,
    quarantineRowIndices: Array.from(quarantineSet).sort((a, b) => a - b),
  };

  // ---------------------------------------------------------------------------
  // 2. INSPECT VERIFICATION (Reconcile Injected Manifest vs Independent Scanner)
  // ---------------------------------------------------------------------------
  const byType: Record<AnomalyType, number> = {
    balanced_total_mismatch: 0,
    amount_mismatch: 0,
    row_column_swap: 0,
    decimal_precision: 0,
    refund_record: 0,
    duplicate_record: 0,
    missing_data: 0,
    mixed_date_format: 0,
    type_mismatch: 0,
    unexpected_behavior: 0,
  };

  const bySeverity: Record<AnomalySeverity, number> = {
    low: 0,
    medium: 0,
    high: 0,
    critical: 0,
  };

  let sourceInjectedCount = 0;
  let sourceDetectedByIndependentScanner = 0;

  for (const a of injectedAnomalies) {
    byType[a.type] = (byType[a.type] ?? 0) + 1;
    bySeverity[a.severity] = (bySeverity[a.severity] ?? 0) + 1;

    if (a.dataset === 'source') {
      sourceInjectedCount++;
      const row = sourceRows[a.rowIndex];
      if (row && row[a.column] === a.mutatedValue &&
          String(row[schema.idColumn] ?? '') === a.recordId &&
          detectedCells.has(rowColumnKey(a.rowIndex, a.column, a.expectedDetectionRule))) {
        sourceDetectedByIndependentScanner++;
      }
    }
  }

  const recallRate =
    sourceInjectedCount > 0 ? sourceDetectedByIndependentScanner / sourceInjectedCount : 1;

  const verificationNotes: string[] = [
    `Independent scanner audited ${sourceRows.length.toLocaleString()} source rows using integer micro-unit arithmetic.`,
    `Matched ${sourceDetectedByIndependentScanner.toLocaleString()} / ${sourceInjectedCount.toLocaleString()} source-level injected anomalies (${(recallRate * 100).toFixed(2)}% recall).`,
  ];

  if (byType.balanced_total_mismatch > 0) {
    verificationNotes.push(
      `Detected ${byType.balanced_total_mismatch} balanced-total trap records (${byType.balanced_total_mismatch / 2} offsetting pairs) via line-level formula validation.`
    );
  }

  const inspect: InspectGroundTruth = {
    totalInjectedAnomalies: injectedAnomalies.length,
    byType,
    bySeverity,
    anomalies: injectedAnomalies,
    findings,
    independentScannerDetectedCount: sourceDetectedByIndependentScanner,
    independentRecallRate: Number(recallRate.toFixed(4)),
    verificationPassed: recallRate === 1,
    verificationNotes,
  };

  // ---------------------------------------------------------------------------
  // 3. COMPARE GROUND TRUTH (Clean Reference vs Comparison File B)
  // ---------------------------------------------------------------------------
  let compare: CompareGroundTruth;

  if (spec.comparison.enabled) {
    // Build index maps by canonical ID column independent of row order or column order
    const ambiguousKeys = new Set<string>();
    const cleanMap = new Map<string, DataRow>();
    const cleanPositions = new Map<string, number>();
    let cleanGrandTotalMicros = 0;
    for (let i = 0; i < cleanRows.length; i++) {
      const r = cleanRows[i];
      const id = String(r[schema.idColumn] ?? '');
      if (!id.trim() || cleanMap.has(id)) ambiguousKeys.add(id);
      cleanMap.set(id, r);
      cleanPositions.set(id, i);
      const amt = r[schema.amountColumn];
      if (isValidNumber(amt)) cleanGrandTotalMicros += decimalMicros(amt);
    }

    const compMap = new Map<string, DataRow>();
    const compPositions = new Map<string, number>();
    let compGrandTotalMicros = 0;
    for (let i = 0; i < comparisonRows.length; i++) {
      const r = comparisonRows[i];
      const id = String(r[schema.idColumn] ?? '');
      if (!id.trim() || compMap.has(id)) ambiguousKeys.add(id);
      compMap.set(id, r);
      compPositions.set(id, i);
      const amt = r[schema.amountColumn];
      if (isValidNumber(amt)) compGrandTotalMicros += decimalMicros(amt);
    }

    let matchedByRecordId = 0;
    let missingInComparisonCount = 0;
    let addedInComparisonCount = 0;
    let valueMismatchCount = 0;
    const diffSample: CompareDiffItem[] = [];

    const deltaRows = new Map<number, string[]>();
    let matchedDeltaSum = 0;

    for (const [id, srcRow] of cleanMap) {
      if (ambiguousKeys.has(id)) continue;
      const cmpRow = compMap.get(id);
      const sourceSheetRow = cleanPositions.get(id)! + 2;
      if (!cmpRow) {
        missingInComparisonCount++;
        if (diffSample.length < 200) {
          diffSample.push({ recordId: id, status: 'missing_in_comparison', sourceSheetRow });
        }
        continue;
      }

      matchedByRecordId++;
      const comparisonSheetRow = compPositions.get(id)! + 2;
      let modified = false;
      for (const col of columns) {
        const sourceValue = srcRow[col];
        const comparisonValue = cmpRow[col];
        if (sourceValue === comparisonValue) continue;
        modified = true;
        let numericDelta: number | undefined;
        if (isValidNumber(sourceValue) && isValidNumber(comparisonValue)) {
          const delta = decimalMicros(comparisonValue) - decimalMicros(sourceValue);
          numericDelta = delta / 10000;
          if (col === schema.amountColumn && delta !== 0) {
            matchedDeltaSum += delta;
            const rows = deltaRows.get(delta) ?? [];
            rows.push(id);
            deltaRows.set(delta, rows);
          }
        }
        if (diffSample.length < 200) {
          diffSample.push({
            recordId: id, status: 'modified', column: col, sourceValue, comparisonValue,
            sourceSheetRow, comparisonSheetRow, comparisonSheetColumn: comparisonColumns.indexOf(col) + 1,
            numericDelta,
          });
        }
      }
      if (modified) valueMismatchCount++;
    }

    for (const [id, cmpRow] of compMap.entries()) {
      if (ambiguousKeys.has(id)) continue;
      if (!cleanMap.has(id)) {
        addedInComparisonCount++;
        if (diffSample.length < 200) {
          diffSample.push({
            recordId: id,
            status: 'added_in_comparison',
            comparisonSheetRow: compPositions.get(id)! + 2,
            column: schema.amountColumn,
            comparisonValue: cmpRow[schema.amountColumn],
          });
        }
      }
    }

    let offsettingPairs = 0;
    const pairedIds = new Set<string>();
    for (const [delta, positive] of deltaRows) {
      if (delta <= 0) continue;
      const negative = deltaRows.get(-delta) ?? [];
      const pairCount = Math.min(positive.length, negative.length);
      offsettingPairs += pairCount;
      for (let i = 0; i < pairCount; i++) {
        pairedIds.add(positive[i]);
        pairedIds.add(negative[i]);
      }
    }
    for (const diff of diffSample) {
      if (diff.column === schema.amountColumn && diff.status === 'modified') {
        diff.isBalancedPairTrap = pairedIds.has(diff.recordId);
      }
    }
    const columnsSwapped = columns.some((col, idx) => comparisonColumns[idx] !== col);
    let rowsReordered = false;
    let previousPosition = -1;
    for (const id of compMap.keys()) {
      if (ambiguousKeys.has(id)) continue;
      const position = cleanPositions.get(id);
      if (position === undefined) continue;
      if (position < previousPosition) {
        rowsReordered = true;
        break;
      }
      previousPosition = position;
    }

    compare = {
      enabled: true,
      sourceBasis: 'clean_reference',
      sourceRowCount: cleanRows.length,
      comparisonRowCount: comparisonRows.length,
      rowsReordered,
      columnsSwapped,
      matchedByRecordId,
      missingInComparisonCount,
      addedInComparisonCount,
      valueMismatchCount,
      ambiguousKeyCount: ambiguousKeys.size,
      sourceGrandTotalCents: microsToCents(cleanGrandTotalMicros),
      comparisonGrandTotalCents: microsToCents(compGrandTotalMicros),
      grandTotalDeltaCents: microsToCents(compGrandTotalMicros - cleanGrandTotalMicros),
      balancedTotalTrapCount: offsettingPairs,
      balancedTotalTrapDetected: ambiguousKeys.size === 0 && offsettingPairs > 0 && matchedDeltaSum === 0,
      diffSample,
      totalDiffCount: missingInComparisonCount + addedInComparisonCount + valueMismatchCount + ambiguousKeys.size,
    };
  } else {
    compare = {
      enabled: false,
      sourceBasis: 'clean_reference',
      sourceRowCount: sourceRows.length,
      comparisonRowCount: 0,
      rowsReordered: false,
      columnsSwapped: false,
      matchedByRecordId: 0,
      missingInComparisonCount: 0,
      addedInComparisonCount: 0,
      valueMismatchCount: 0,
      ambiguousKeyCount: 0,
      sourceGrandTotalCents: 0,
      comparisonGrandTotalCents: 0,
      grandTotalDeltaCents: 0,
      balancedTotalTrapCount: 0,
      balancedTotalTrapDetected: false,
      diffSample: [],
      totalDiffCount: 0,
    };
  }

  // ---------------------------------------------------------------------------
  // 4. SUMMARY GROUND TRUTH (Pure Independent Integer Micro-Unit Aggregation)
  // ---------------------------------------------------------------------------
  let cleanGrossMicros = 0;
  let cleanNetMicros = 0;
  for (let i = 0; i < cleanRows.length; i++) {
    const val = cleanRows[i][schema.amountColumn];
    if (isValidNumber(val)) {
      const m = decimalMicros(val);
      cleanNetMicros += m;
      if (m > 0) cleanGrossMicros += m;
    }
  }

  let emittedGrossMicros = 0;
  let emittedNetMicros = 0;
  let emittedDiscountMicros = 0;
  let emittedTaxMicros = 0;
  let refundCount = 0;
  let refundMicros = 0;
  let invalidNumericRowCount = 0;
  let accDebitMicros = 0;
  let accCreditMicros = 0;

  const categoryAgg = new Map<string, { count: number; gross: number; net: number }>();
  const personaAgg = new Map<string, { count: number; gross: number; net: number }>();

  for (let i = 0; i < sourceRows.length; i++) {
    const row = sourceRows[i];
    const amt = row[schema.amountColumn];
    const rawCat = String(row[schema.categoryColumn] ?? 'Unknown').trim() || 'Unknown';
    const rawPer = String(row.persona_type ?? 'unknown');

    let catBucket = categoryAgg.get(rawCat);
    if (!catBucket) {
      catBucket = { count: 0, gross: 0, net: 0 };
      categoryAgg.set(rawCat, catBucket);
    }
    catBucket.count++;

    let perBucket = personaAgg.get(rawPer);
    if (!perBucket) {
      perBucket = { count: 0, gross: 0, net: 0 };
      personaAgg.set(rawPer, perBucket);
    }
    perBucket.count++;

    if (spec.domain === 'sales') {
      if (isValidNumber(row.discount_amount)) emittedDiscountMicros += decimalMicros(row.discount_amount);
      if (isValidNumber(row.tax_amount)) emittedTaxMicros += decimalMicros(row.tax_amount);
    } else if (spec.domain === 'accounting') {
      if (isValidNumber(row.debit)) accDebitMicros += decimalMicros(row.debit);
      if (isValidNumber(row.credit)) accCreditMicros += decimalMicros(row.credit);
    }
    if (isRefund(row)) refundCount++;

    if (!isValidNumber(amt)) {
      invalidNumericRowCount++;
      continue;
    }

    const m = decimalMicros(amt);
    emittedNetMicros += m;
    catBucket.net += m;
    perBucket.net += m;

    if (m >= 0) {
      emittedGrossMicros += m;
      catBucket.gross += m;
      perBucket.gross += m;
    }

    if (isRefund(row)) refundMicros += Math.abs(m);
  }

  const mapToBreakdown = (
    m: Map<string, { count: number; gross: number; net: number }>
  ): SummaryBreakdownItem[] =>
    Array.from(m.entries())
      .map(([key, v]) => ({
        key,
        recordCount: v.count,
        grossTotal: roundedMoney(v.gross),
        netTotal: roundedMoney(v.net),
      }))
      .sort((a, b) => b.recordCount - a.recordCount);

  const summary: SummaryGroundTruth = {
    currency: spec.currency,
    cleanReferenceGrossTotal: roundedMoney(cleanGrossMicros),
    cleanReferenceNetTotal: roundedMoney(cleanNetMicros),
    emittedGrossTotal: roundedMoney(emittedGrossMicros),
    emittedNetTotal: roundedMoney(emittedNetMicros),
    emittedDiscountTotal: roundedMoney(emittedDiscountMicros),
    emittedTaxTotal: roundedMoney(emittedTaxMicros),
    refundCount,
    refundTotal: roundedMoney(refundMicros),
    invalidNumericRowCount,
    netVarianceFromCleanReference: roundedMoney(emittedNetMicros - cleanNetMicros),
    ...(spec.domain === 'accounting'
      ? {
          accountingDebitTotal: roundedMoney(accDebitMicros),
          accountingCreditTotal: roundedMoney(accCreditMicros),
          accountingImbalance: roundedMoney(accCreditMicros - accDebitMicros),
        }
      : {}),
    byCategoryOrAccount: mapToBreakdown(categoryAgg),
    byPersona: mapToBreakdown(personaAgg),
  };

  return {
    specId: spec.id,
    seed: spec.seed,
    domain: spec.domain,
    computedIndependently: true,
    arithmeticMethod: 'integer-micro-units',
    datasetFingerprint: computeDatasetFingerprint(columns, sourceRows),
    comparisonFingerprint: spec.comparison.enabled ? computeDatasetFingerprint(comparisonColumns, comparisonRows) : null,
    manage,
    inspect,
    compare,
    summary,
  };
}
