import type { GeneratedRawBundle } from './generator.ts';
import { fromCents, fromMicros, toCents, toMicros } from './prng.ts';
import type {
  AnomalySeverity,
  AnomalyType,
  CompareDiffItem,
  CompareGroundTruth,
  DataRow,
  DomainType,
  GroundTruthBundle,
  InspectGroundTruth,
  ManageGroundTruth,
  ScenarioSpecification,
  SummaryBreakdownItem,
  SummaryGroundTruth,
} from './types.ts';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function hasSubCentPrecision(v: unknown): boolean {
  if (!isValidNumber(v)) return false;
  const scaled100 = Math.round(v * 100);
  const scaled10000 = Math.round(v * 10000);
  return scaled10000 !== scaled100 * 100;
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
    const expectedMicros = Math.round(qty * toMicros(price)) - toMicros(disc) + toMicros(tax);
    const actualMicros = toMicros(total);
    return Math.abs(expectedMicros - actualMicros) > 10; // > 0.001 tolerance
  }

  if (domain === 'accounting') {
    const debit = row.debit;
    const credit = row.credit;
    const net = row.net_amount;
    if (!isValidNumber(debit) || !isValidNumber(credit) || !isValidNumber(net)) return false;
    const expectedMicros = toMicros(credit) - toMicros(debit);
    const actualMicros = toMicros(net);
    return Math.abs(expectedMicros - actualMicros) > 10;
  }

  if (domain === 'inventory') {
    const closing = row.closing_qty;
    const cost = row.unit_cost;
    const val = row.stock_value;
    if (!isValidNumber(closing) || !isValidNumber(cost) || !isValidNumber(val)) return false;
    const expectedMicros = Math.round(closing * toMicros(cost));
    const actualMicros = toMicros(val);
    return Math.abs(expectedMicros - actualMicros) > 10;
  }

  // customers
  const qty = row.quantity;
  const unit = row.unit_amount;
  const fee = row.fee_amount;
  const net = row.net_amount;
  if (!isValidNumber(qty) || !isValidNumber(unit) || !isValidNumber(fee) || !isValidNumber(net)) {
    return false;
  }
  if (row.transaction_type === 'refund') return false;
  const expectedMicros = Math.round(qty * toMicros(unit)) - toMicros(fee);
  const actualMicros = toMicros(net);
  return Math.abs(expectedMicros - actualMicros) > 10;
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
  const { schema, columns, cleanRows, sourceRows, comparisonColumns, comparisonRows, injectedAnomalies } = bundle;

  // ---------------------------------------------------------------------------
  // 1. MANAGE & INDEPENDENT INSPECT SCAN PASS
  // ---------------------------------------------------------------------------
  const seenIds = new Set<string>();
  const duplicateIndices = new Set<number>();
  const missingReqIndices = new Set<number>();
  const nonIsoDateIndices = new Set<number>();
  const typeViolationIndices = new Set<number>();
  const quarantineSet = new Set<number>();

  // Independent scanner flags per row index
  const independentlyDetectedRows = new Map<number, Set<string>>();
  const markDetected = (rowIdx: number, rule: string) => {
    let set = independentlyDetectedRows.get(rowIdx);
    if (!set) {
      set = new Set<string>();
      independentlyDetectedRows.set(rowIdx, set);
    }
    set.add(rule);
  };

  for (let i = 0; i < sourceRows.length; i++) {
    const row = sourceRows[i];
    const recId = String(row[schema.idColumn] ?? '');

    // Duplicate ID check
    if (recId && seenIds.has(recId)) {
      duplicateIndices.add(i);
      quarantineSet.add(i);
      markDetected(i, 'MANAGE_DUPLICATE_ID_DETECTION');
    } else if (recId) {
      seenIds.add(recId);
    }

    // Missing required fields check
    let hasMissing = false;
    for (const reqCol of schema.requiredColumns) {
      const val = row[reqCol];
      if (val === null || val === undefined || val === '') {
        hasMissing = true;
      }
    }
    if (hasMissing) {
      missingReqIndices.add(i);
      quarantineSet.add(i);
      markDetected(i, 'MANAGE_MISSING_REQUIRED_FIELD');
    }

    // Date format & temporal outlier check
    const rawDate = row[schema.dateColumn];
    if (rawDate !== null && rawDate !== undefined && rawDate !== '') {
      const dateStr = String(rawDate);
      if (!ISO_DATE_REGEX.test(dateStr)) {
        nonIsoDateIndices.add(i);
        quarantineSet.add(i);
        markDetected(i, 'MANAGE_DATE_FORMAT_NORMALIZATION');
      } else if (dateStr > '2030-01-01') {
        markDetected(i, 'INSPECT_TEMPORAL_OUTLIER');
      }
    }

    // Numeric type violation check on amount column
    const rawAmt = row[schema.amountColumn];
    if (rawAmt !== null && rawAmt !== undefined && rawAmt !== '' && !isValidNumber(rawAmt)) {
      typeViolationIndices.add(i);
      quarantineSet.add(i);
      markDetected(i, 'INSPECT_NUMERIC_TYPE_VIOLATION');
    }

    // Line-item formula mismatch check (catches both standalone & balanced-total traps!)
    if (checkLineFormulaMismatch(spec.domain, row)) {
      quarantineSet.add(i);
      markDetected(i, 'INSPECT_LINE_FORMULA_MISMATCH');
    }

    // Sub-cent decimal precision check
    if (
      hasSubCentPrecision(row.unit_price) ||
      hasSubCentPrecision(row.unit_cost) ||
      hasSubCentPrecision(row.unit_amount) ||
      hasSubCentPrecision(row[schema.amountColumn])
    ) {
      markDetected(i, 'INSPECT_HIGH_PRECISION_DECIMAL');
    }

    // Refund check
    if (
      row.status === 'refunded' ||
      row.status === 'returned_to_vendor' ||
      row.transaction_type === 'refund' ||
      row.entry_type === 'refund_credit_memo'
    ) {
      markDetected(i, 'SUMMARY_REFUND_TRACKING');
    }

    // Whitespace hygiene check
    const catVal = row[schema.categoryColumn];
    if (typeof catVal === 'string' && (catVal !== catVal.trim() || catVal.includes('\u00A0'))) {
      markDetected(i, 'MANAGE_WHITESPACE_HYGIENE');
    }

    // Zero-value record check
    if (isValidNumber(rawAmt) && rawAmt === 0) {
      markDetected(i, 'INSPECT_ZERO_VALUE_RECORD');
    }
  }

  const manage: ManageGroundTruth = {
    canonicalColumns: columns.slice(),
    sourceColumns: columns.slice(),
    comparisonColumns: comparisonColumns.slice(),
    columnPermutationMap: { ...bundle.columnPermutationMap },
    rawRowCount: sourceRows.length,
    uniqueRecordIdCount: seenIds.size,
    duplicateRowCount: duplicateIndices.size,
    rowsWithMissingRequiredFields: missingReqIndices.size,
    rowsWithNonIsoDates: nonIsoDateIndices.size,
    rowsWithTypeViolations: typeViolationIndices.size,
    cleanValidRowCount: sourceRows.length - quarantineSet.size,
    quarantineRowIndices: Array.from(quarantineSet).sort((a, b) => a - b).slice(0, 2000),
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
      const detectedRules = independentlyDetectedRows.get(a.rowIndex);
      if (detectedRules && detectedRules.has(a.expectedDetectionRule)) {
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
    independentScannerDetectedCount: sourceDetectedByIndependentScanner,
    independentRecallRate: Number(recallRate.toFixed(4)),
    verificationPassed: recallRate >= 0.99,
    verificationNotes,
  };

  // ---------------------------------------------------------------------------
  // 3. COMPARE GROUND TRUTH (Clean Reference vs Comparison File B)
  // ---------------------------------------------------------------------------
  let compare: CompareGroundTruth;

  if (spec.comparison.enabled && comparisonRows.length > 0) {
    // Build index maps by canonical ID column independent of row order or column order
    const cleanMap = new Map<string, DataRow>();
    let cleanGrandTotalCents = 0;
    for (let i = 0; i < cleanRows.length; i++) {
      const r = cleanRows[i];
      const id = String(r[schema.idColumn]);
      cleanMap.set(id, r);
      const amt = r[schema.amountColumn];
      if (isValidNumber(amt)) cleanGrandTotalCents += toCents(amt);
    }

    const compMap = new Map<string, DataRow>();
    let compGrandTotalCents = 0;
    for (let i = 0; i < comparisonRows.length; i++) {
      const r = comparisonRows[i];
      const id = String(r[schema.idColumn]);
      compMap.set(id, r);
      const amt = r[schema.amountColumn];
      if (isValidNumber(amt)) compGrandTotalCents += toCents(amt);
    }

    let matchedByRecordId = 0;
    let missingInComparisonCount = 0;
    let addedInComparisonCount = 0;
    let valueMismatchCount = 0;
    const diffSample: CompareDiffItem[] = [];

    // Track offsetting positive/negative deltas on matched records to independently detect balanced traps
    const deltaCounts = new Map<number, number>();
    let matchedDeltaSumCents = 0;

    for (const [id, srcRow] of cleanMap.entries()) {
      const cmpRow = compMap.get(id);
      if (!cmpRow) {
        missingInComparisonCount++;
        if (diffSample.length < 200) {
          diffSample.push({
            recordId: id,
            status: 'missing_in_comparison',
            column: schema.amountColumn,
            sourceValue: srcRow[schema.amountColumn],
          });
        }
        continue;
      }

      matchedByRecordId++;
      const sVal = srcRow[schema.amountColumn];
      const cVal = cmpRow[schema.amountColumn];
      if (isValidNumber(sVal) && isValidNumber(cVal)) {
        const dCents = toCents(cVal) - toCents(sVal);
        if (dCents !== 0) {
          valueMismatchCount++;
          matchedDeltaSumCents += dCents;
          deltaCounts.set(dCents, (deltaCounts.get(dCents) ?? 0) + 1);
          if (diffSample.length < 200) {
            diffSample.push({
              recordId: id,
              status: 'modified',
              column: schema.amountColumn,
              sourceValue: sVal,
              comparisonValue: cVal,
              numericDelta: fromCents(dCents),
              isBalancedPairTrap: true,
            });
          }
        }
      }
    }

    for (const [id, cmpRow] of compMap.entries()) {
      if (!cleanMap.has(id)) {
        addedInComparisonCount++;
        if (diffSample.length < 200) {
          diffSample.push({
            recordId: id,
            status: 'added_in_comparison',
            column: schema.amountColumn,
            comparisonValue: cmpRow[schema.amountColumn],
          });
        }
      }
    }

    // Count offsetting pairs (+d and -d)
    let offsettingPairs = 0;
    for (const [dCents, count] of deltaCounts.entries()) {
      if (dCents > 0) {
        const negCount = deltaCounts.get(-dCents) ?? 0;
        offsettingPairs += Math.min(count, negCount);
      }
    }

    const columnsSwapped = columns.some((col, idx) => comparisonColumns[idx] !== col);
    let rowsReordered = false;
    const minLen = Math.min(cleanRows.length, comparisonRows.length, 50);
    for (let i = 0; i < minLen; i++) {
      if (cleanRows[i][schema.idColumn] !== comparisonRows[i][schema.idColumn]) {
        rowsReordered = true;
        break;
      }
    }

    compare = {
      enabled: true,
      sourceRowCount: cleanRows.length,
      comparisonRowCount: comparisonRows.length,
      rowsReordered,
      columnsSwapped,
      matchedByRecordId,
      missingInComparisonCount,
      addedInComparisonCount,
      valueMismatchCount,
      sourceGrandTotalCents: cleanGrandTotalCents,
      comparisonGrandTotalCents: compGrandTotalCents,
      grandTotalDeltaCents: compGrandTotalCents - cleanGrandTotalCents,
      balancedTotalTrapCount: offsettingPairs,
      balancedTotalTrapDetected: offsettingPairs > 0 && matchedDeltaSumCents === 0,
      diffSample,
      totalDiffCount: missingInComparisonCount + addedInComparisonCount + valueMismatchCount,
    };
  } else {
    compare = {
      enabled: false,
      sourceRowCount: sourceRows.length,
      comparisonRowCount: 0,
      rowsReordered: false,
      columnsSwapped: false,
      matchedByRecordId: 0,
      missingInComparisonCount: 0,
      addedInComparisonCount: 0,
      valueMismatchCount: 0,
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
      const m = toMicros(val);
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

    if (!isValidNumber(amt)) {
      invalidNumericRowCount++;
      continue;
    }

    const m = toMicros(amt);
    emittedNetMicros += m;
    catBucket.net += m;
    perBucket.net += m;

    if (m >= 0) {
      emittedGrossMicros += m;
      catBucket.gross += m;
      perBucket.gross += m;
    }

    if (
      row.status === 'refunded' ||
      row.status === 'returned_to_vendor' ||
      row.transaction_type === 'refund' ||
      row.entry_type === 'refund_credit_memo'
    ) {
      refundCount++;
      refundMicros += Math.abs(m);
    }

    if (spec.domain === 'sales') {
      if (isValidNumber(row.discount_amount)) emittedDiscountMicros += toMicros(row.discount_amount);
      if (isValidNumber(row.tax_amount)) emittedTaxMicros += toMicros(row.tax_amount);
    } else if (spec.domain === 'accounting') {
      if (isValidNumber(row.debit)) accDebitMicros += toMicros(row.debit);
      if (isValidNumber(row.credit)) accCreditMicros += toMicros(row.credit);
    }
  }

  const mapToBreakdown = (
    m: Map<string, { count: number; gross: number; net: number }>
  ): SummaryBreakdownItem[] =>
    Array.from(m.entries())
      .map(([key, v]) => ({
        key,
        recordCount: v.count,
        grossTotal: fromMicros(v.gross),
        netTotal: fromMicros(v.net),
      }))
      .sort((a, b) => b.recordCount - a.recordCount);

  const summary: SummaryGroundTruth = {
    currency: spec.currency,
    cleanReferenceGrossTotal: fromMicros(cleanGrossMicros),
    cleanReferenceNetTotal: fromMicros(cleanNetMicros),
    emittedGrossTotal: fromMicros(emittedGrossMicros),
    emittedNetTotal: fromMicros(emittedNetMicros),
    emittedDiscountTotal: fromMicros(emittedDiscountMicros),
    emittedTaxTotal: fromMicros(emittedTaxMicros),
    refundCount,
    refundTotal: fromMicros(refundMicros),
    invalidNumericRowCount,
    netVarianceFromCleanReference: fromMicros(emittedNetMicros - cleanNetMicros),
    ...(spec.domain === 'accounting'
      ? {
          accountingDebitTotal: fromMicros(accDebitMicros),
          accountingCreditTotal: fromMicros(accCreditMicros),
          accountingImbalance: fromMicros(accCreditMicros - accDebitMicros),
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
    datasetFingerprint: bundle.sourceFingerprint,
    comparisonFingerprint: bundle.comparisonFingerprint,
    manage,
    inspect,
    compare,
    summary,
  };
}
