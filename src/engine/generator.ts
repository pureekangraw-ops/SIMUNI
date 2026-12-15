import { buildPersonaCohort } from './personas.ts';
import { computeDatasetFingerprint, fromCents, SeededRandom, toCents } from './prng.ts';
import type {
  AnomalyRule,
  AnomalySeverity,
  AnomalyType,
  DataRow,
  DomainType,
  InjectedAnomaly,
  PersonaArchetype,
  PersonaProfile,
  ScenarioSpecification,
} from './types.ts';

export interface DomainSchema {
  columns: string[];
  idColumn: string;
  dateColumn: string;
  amountColumn: string;
  categoryColumn: string;
  requiredColumns: string[];
}

export const DOMAIN_SCHEMAS: Record<DomainType, DomainSchema> = {
  sales: {
    columns: [
      'invoice_id',
      'transaction_date',
      'customer_id',
      'customer_name',
      'persona_type',
      'sku',
      'product_name',
      'category',
      'quantity',
      'unit_price',
      'discount_amount',
      'tax_amount',
      'line_total',
      'payment_method',
      'status',
      'currency',
    ],
    idColumn: 'invoice_id',
    dateColumn: 'transaction_date',
    amountColumn: 'line_total',
    categoryColumn: 'category',
    requiredColumns: ['invoice_id', 'transaction_date', 'customer_id', 'line_total'],
  },
  accounting: {
    columns: [
      'entry_id',
      'posting_date',
      'account_code',
      'account_name',
      'department',
      'counterparty',
      'debit',
      'credit',
      'net_amount',
      'entry_type',
      'reference_no',
      'persona_type',
      'currency',
      'status',
    ],
    idColumn: 'entry_id',
    dateColumn: 'posting_date',
    amountColumn: 'net_amount',
    categoryColumn: 'account_name',
    requiredColumns: ['entry_id', 'posting_date', 'account_code', 'net_amount'],
  },
  inventory: {
    columns: [
      'ledger_id',
      'counted_date',
      'sku',
      'product_name',
      'warehouse_code',
      'category',
      'opening_qty',
      'received_qty',
      'sold_qty',
      'adjustment_qty',
      'closing_qty',
      'unit_cost',
      'stock_value',
      'persona_type',
      'status',
    ],
    idColumn: 'ledger_id',
    dateColumn: 'counted_date',
    amountColumn: 'stock_value',
    categoryColumn: 'warehouse_code',
    requiredColumns: ['ledger_id', 'counted_date', 'sku', 'stock_value'],
  },
  customers: {
    columns: [
      'transaction_id',
      'transaction_date',
      'customer_id',
      'customer_name',
      'email',
      'segment',
      'persona_type',
      'transaction_type',
      'quantity',
      'unit_amount',
      'fee_amount',
      'net_amount',
      'currency',
      'status',
    ],
    idColumn: 'transaction_id',
    dateColumn: 'transaction_date',
    amountColumn: 'net_amount',
    categoryColumn: 'segment',
    requiredColumns: ['transaction_id', 'transaction_date', 'customer_id', 'net_amount'],
  },
};

const PRODUCTS = [
  { sku: 'SKU-1001', name: 'Thermal Label Printer', category: 'Hardware', price: 249.5 },
  { sku: 'SKU-1002', name: 'Barcode Handheld Scanner', category: 'Hardware', price: 118.75 },
  { sku: 'SKU-1003', name: 'Cloud POS Annual Seat', category: 'Software', price: 420.0 },
  { sku: 'SKU-1004', name: 'Receipt Paper Roll Pack', category: 'Supplies', price: 24.9 },
  { sku: 'SKU-1005', name: 'Countertop Cash Drawer', category: 'Hardware', price: 165.0 },
  { sku: 'SKU-1006', name: 'Inventory Analytics Module', category: 'Software', price: 299.95 },
  { sku: 'SKU-1007', name: 'NFC Tap Payment Dock', category: 'Hardware', price: 89.25 },
  { sku: 'SKU-1008', name: 'Thermal Shipping Labels', category: 'Supplies', price: 18.4 },
];

const ACCOUNTS = [
  { code: '4010', name: 'Product Sales Revenue', dept: 'Commercial' },
  { code: '4020', name: 'Subscription Revenue', dept: 'Commercial' },
  { code: '5010', name: 'Cost of Goods Sold', dept: 'Operations' },
  { code: '6100', name: 'Logistics & Fulfillment', dept: 'Operations' },
  { code: '6200', name: 'Cloud Infrastructure', dept: 'Engineering' },
  { code: '2150', name: 'Customer Refunds Payable', dept: 'Finance' },
];

const WAREHOUSES = ['WH-BKK-01', 'WH-CNX-02', 'WH-SGP-03', 'WH-TYO-04'];
const SEGMENTS = ['Enterprise', 'SMB', 'Direct Retail', 'Marketplace'];
const PAYMENT_METHODS = ['Bank Transfer', 'Credit Card', 'PromptPay', 'Invoice Net-30'];
const SYNTHETIC_CUSTOMERS = [
  'Northstar Supply Co.',
  'Kestrel Retail Group',
  'Mekong Goods Trading',
  'Silverline Studio',
  'Harborview Mart',
  'Bluefin Logistics',
  'Lanna Craft House',
  'Apex Office Systems',
  'Crescent Coffee Roasters',
  'Veridian Apparel',
  'Solstice Electronics',
  'Banyan Home Goods',
];

function parseIsoDateToDays(iso: string): number {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return Math.floor(Date.UTC(2026, 0, 1) / 86400000);
  }
  return Math.floor(Date.UTC(parts[0], parts[1] - 1, parts[2]) / 86400000);
}

function daysToIsoDate(days: number): string {
  const d = new Date(days * 86400000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatAlternateDate(isoDate: string, variant: number): string {
  const [y, m, d] = isoDate.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  switch (variant % 4) {
    case 0:
      return `${d}/${m}/${y}`; // DD/MM/YYYY
    case 1:
      return `${m}-${d}-${y}`; // MM-DD-YYYY
    case 2:
      return `${y}/${m}/${d}`; // YYYY/MM/DD
    default:
      return `${Number(d)} ${months[Math.max(0, Number(m) - 1)]} ${y}`; // 14 Dec 2026
  }
}

function resolveAnomalyCount(rule: AnomalyRule | undefined, rowCount: number): number {
  if (!rule || !rule.enabled || rule.rate <= 0) return 0;
  if (rule.rate >= 1) {
    return Math.min(Math.floor(rule.rate), Math.max(1, Math.floor(rowCount * 0.25)));
  }
  return Math.max(1, Math.round(rowCount * rule.rate));
}

export interface GeneratedRawBundle {
  schema: DomainSchema;
  columns: string[];
  cleanRows: DataRow[];
  sourceRows: DataRow[];
  comparisonColumns: string[];
  comparisonRows: DataRow[];
  personas: PersonaProfile[];
  injectedAnomalies: InjectedAnomaly[];
  columnPermutationMap: Record<string, number>;
  sourceFingerprint: string;
  comparisonFingerprint: string | null;
}

export function generateSyntheticData(spec: ScenarioSpecification): GeneratedRawBundle {
  const safeRowCount = Math.max(10, Math.min(100000, Math.floor(spec.rowCount)));
  const rng = new SeededRandom(`${spec.seed}::${spec.domain}::${safeRowCount}`);
  const schema = DOMAIN_SCHEMAS[spec.domain];
  const columns = schema.columns.slice();

  const selectedPersona = spec.personas.find((weight) => weight.archetype === spec.personaFilter);
  const cohortWeights = spec.personaFilter
    ? [{ ...selectedPersona, archetype: spec.personaFilter, weight: 1 }]
    : spec.personas;
  const personas = buildPersonaCohort(cohortWeights, rng);
  const personaWeights = personas.map((p) => {
    const match = cohortWeights.find((w) => w.archetype === p.archetype);
    return match ? match.weight : 0.2;
  });

  const startDay = parseIsoDateToDays(spec.dateRange.start);
  const endDay = Math.max(startDay + 1, parseIsoDateToDays(spec.dateRange.end));

  // Build rule lookup
  const ruleMap = new Map<AnomalyType, AnomalyRule>();
  for (const r of spec.anomalies) {
    ruleMap.set(r.type, r);
  }

  // 1. Generate clean baseline rows
  const cleanRows: DataRow[] = new Array(safeRowCount);
  const sourceRows: DataRow[] = new Array(safeRowCount);
  const rowPersonaArchetype: PersonaArchetype[] = new Array(safeRowCount);

  for (let i = 0; i < safeRowCount; i++) {
    const persona = personas[rng.weightedIndex(personaWeights)];
    persona.assignedRecordCount++;
    rowPersonaArchetype[i] = persona.archetype;

    const dayOffset = rng.int(0, endDay - startDay);
    const isoDate = daysToIsoDate(startDay + dayOffset);
    const seqStr = String(i + 1).padStart(6, '0');

    let row: DataRow;

    if (spec.domain === 'sales') {
      const product = PRODUCTS[rng.int(0, PRODUCTS.length - 1)];
      const qty = rng.int(1, 12);
      const unitPriceCents = toCents(product.price * (0.9 + rng.next() * 0.25));
      const unitPrice = fromCents(unitPriceCents);
      const grossCents = qty * unitPriceCents;
      const discountPct = rng.bool(0.25) ? rng.int(2, 15) : 0;
      const discountCents = Math.round((grossCents * discountPct) / 100);
      const taxableCents = grossCents - discountCents;
      const taxCents = Math.round(taxableCents * 0.07);
      const lineTotal = fromCents(taxableCents + taxCents);
      const custIdx = rng.int(0, SYNTHETIC_CUSTOMERS.length - 1);

      row = {
        invoice_id: `INV-${seqStr}`,
        transaction_date: isoDate,
        customer_id: `CUST-${String(custIdx + 101).padStart(4, '0')}`,
        customer_name: SYNTHETIC_CUSTOMERS[custIdx],
        persona_type: persona.archetype,
        sku: product.sku,
        product_name: product.name,
        category: product.category,
        quantity: qty,
        unit_price: unitPrice,
        discount_amount: fromCents(discountCents),
        tax_amount: fromCents(taxCents),
        line_total: lineTotal,
        payment_method: PAYMENT_METHODS[rng.int(0, PAYMENT_METHODS.length - 1)],
        status: 'completed',
        currency: spec.currency,
      };
    } else if (spec.domain === 'accounting') {
      const acc = ACCOUNTS[rng.int(0, ACCOUNTS.length - 1)];
      const isCreditEntry = acc.code.startsWith('4') || acc.code.startsWith('2');
      const amountCents = rng.int(1500, 1250000);
      const debit = isCreditEntry ? 0 : fromCents(amountCents);
      const credit = isCreditEntry ? fromCents(amountCents) : 0;
      const net = fromCents(isCreditEntry ? amountCents : -amountCents);
      const counterparty = SYNTHETIC_CUSTOMERS[rng.int(0, SYNTHETIC_CUSTOMERS.length - 1)];

      row = {
        entry_id: `GL-${seqStr}`,
        posting_date: isoDate,
        account_code: acc.code,
        account_name: acc.name,
        department: acc.dept,
        counterparty,
        debit,
        credit,
        net_amount: net,
        entry_type: isCreditEntry ? 'revenue_posting' : 'expense_posting',
        reference_no: `REF-${String(rng.int(10000, 99999))}`,
        persona_type: persona.archetype,
        currency: spec.currency,
        status: 'posted',
      };
    } else if (spec.domain === 'inventory') {
      const product = PRODUCTS[rng.int(0, PRODUCTS.length - 1)];
      const opening = rng.int(20, 400);
      const received = rng.int(0, 120);
      const sold = rng.int(0, Math.min(opening + received, 150));
      const adjustment = rng.bool(0.15) ? rng.int(-5, 5) : 0;
      const closing = Math.max(0, opening + received - sold + adjustment);
      const unitCostCents = toCents(product.price * 0.58);
      const stockValue = fromCents(closing * unitCostCents);

      row = {
        ledger_id: `STK-${seqStr}`,
        counted_date: isoDate,
        sku: product.sku,
        product_name: product.name,
        warehouse_code: WAREHOUSES[rng.int(0, WAREHOUSES.length - 1)],
        category: product.category,
        opening_qty: opening,
        received_qty: received,
        sold_qty: sold,
        adjustment_qty: adjustment,
        closing_qty: closing,
        unit_cost: fromCents(unitCostCents),
        stock_value: stockValue,
        persona_type: persona.archetype,
        status: closing < 15 ? 'low_stock' : 'in_stock',
      };
    } else {
      const custIdx = rng.int(0, SYNTHETIC_CUSTOMERS.length - 1);
      const custName = SYNTHETIC_CUSTOMERS[custIdx];
      const emailSlug = custName.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '');
      const qty = rng.int(1, 5);
      const unitAmountCents = rng.int(1200, 45000);
      const feeCents = Math.round(qty * unitAmountCents * 0.025);
      const netCents = qty * unitAmountCents - feeCents;

      row = {
        transaction_id: `TXN-${seqStr}`,
        transaction_date: isoDate,
        customer_id: `CUST-${String(custIdx + 201).padStart(4, '0')}`,
        customer_name: custName,
        email: `billing+${custIdx + 1}@${emailSlug}.example.test`,
        segment: SEGMENTS[rng.int(0, SEGMENTS.length - 1)],
        persona_type: persona.archetype,
        transaction_type: 'purchase',
        quantity: qty,
        unit_amount: fromCents(unitAmountCents),
        fee_amount: fromCents(feeCents),
        net_amount: fromCents(netCents),
        currency: spec.currency,
        status: 'settled',
      };
    }

    cleanRows[i] = { ...row };
    sourceRows[i] = { ...row };
  }

  // 2. Deterministic Anomaly Injection with exact tracking (disjoint index pool prevents clobbering)
  const injectedAnomalies: InjectedAnomaly[] = [];
  const usedIndices = new Set<number>();
  let anomalySeq = 1;

  const pickFreshIndex = (maxExclusive = sourceRows.length): number => {
    for (let attempts = 0; attempts < 50; attempts++) {
      const idx = rng.int(0, maxExclusive - 1);
      if (!usedIndices.has(idx)) {
        usedIndices.add(idx);
        return idx;
      }
    }
    for (let idx = 0; idx < maxExclusive; idx++) {
      if (!usedIndices.has(idx)) {
        usedIndices.add(idx);
        return idx;
      }
    }
    return -1;
  };

  const pushAnomaly = (
    type: AnomalyType,
    severity: AnomalySeverity,
    dataset: 'source' | 'comparison',
    rowIndex: number,
    column: string,
    originalValue: DataRow[string],
    mutatedValue: DataRow[string],
    explanation: string,
    expectedDetectionRule: string,
    extra?: { pairRecordId?: string; deltaAmount?: number; recordId?: string }
  ) => {
    const targetRow = dataset === 'source' ? sourceRows[rowIndex] : undefined;
    const recId =
      extra?.recordId ??
      String(targetRow?.[schema.idColumn] ?? cleanRows[rowIndex]?.[schema.idColumn] ?? `ROW-${rowIndex}`);
    injectedAnomalies.push({
      id: `ANM-${String(anomalySeq++).padStart(5, '0')}`,
      type,
      severity,
      dataset,
      rowIndex,
      recordId: recId,
      column,
      originalValue,
      mutatedValue,
      pairRecordId: extra?.pairRecordId,
      deltaAmount: extra?.deltaAmount,
      personaArchetype: rowPersonaArchetype[Math.min(rowIndex, rowPersonaArchetype.length - 1)] ?? 'erroneous_user',
      explanation,
      expectedDetectionRule,
    });
  };

  // A) Refund Records (valid negative credit notes with consistent math so they are cleanly distinguishable)
  const refundRule = ruleMap.get('refund_record');
  const refundCount = resolveAnomalyCount(refundRule, safeRowCount);
  for (let k = 0; k < refundCount; k++) {
    const idx = pickFreshIndex();
    if (idx < 0) break;
    const row = sourceRows[idx];
    const origAmount = Number(row[schema.amountColumn]);

    if (spec.domain === 'sales') {
      const negQty = -Math.abs(Number(row.quantity));
      const negDiscount = -Math.abs(Number(row.discount_amount));
      const negTax = -Math.abs(Number(row.tax_amount));
      const negTotal = -Math.abs(origAmount);
      row.quantity = negQty;
      row.discount_amount = negDiscount;
      row.tax_amount = negTax;
      row.line_total = negTotal;
      row.status = 'refunded';
      pushAnomaly(
        'refund_record',
        refundRule?.severity ?? 'medium',
        'source',
        idx,
        'line_total',
        origAmount,
        negTotal,
        `Credit note refund reversing sale ${row.invoice_id} with negative quantity (${negQty}) and amount (${negTotal}).`,
        'SUMMARY_REFUND_TRACKING'
      );
    } else if (spec.domain === 'accounting') {
      const absAmt = Math.abs(origAmount);
      row.debit = absAmt;
      row.credit = 0;
      row.net_amount = -absAmt;
      row.entry_type = 'refund_credit_memo';
      row.status = 'refunded';
      pushAnomaly(
        'refund_record',
        refundRule?.severity ?? 'medium',
        'source',
        idx,
        'net_amount',
        origAmount,
        -absAmt,
        `Accounting refund credit memo ${row.entry_id} reversing posted revenue.`,
        'SUMMARY_REFUND_TRACKING'
      );
    } else if (spec.domain === 'inventory') {
      const returnQty = rng.int(1, 10);
      row.adjustment_qty = -returnQty;
      row.closing_qty = Math.max(0, Number(row.opening_qty) + Number(row.received_qty) - Number(row.sold_qty) - returnQty);
      const newVal = fromCents(toCents(Number(row.unit_cost)) * Number(row.closing_qty));
      row.stock_value = newVal;
      const originalStatus = row.status;
      row.status = 'returned_to_vendor';
      pushAnomaly(
        'refund_record',
        refundRule?.severity ?? 'medium',
        'source',
        idx,
        'status',
        originalStatus,
        'returned_to_vendor',
        `Supplier return / stock credit on ${row.ledger_id} adjusting closing value to ${newVal}.`,
        'SUMMARY_REFUND_TRACKING'
      );
    } else {
      const negAmt = -Math.abs(origAmount);
      row.transaction_type = 'refund';
      row.net_amount = negAmt;
      row.status = 'refunded';
      pushAnomaly(
        'refund_record',
        refundRule?.severity ?? 'medium',
        'source',
        idx,
        'net_amount',
        origAmount,
        negAmt,
        `Customer refund transaction ${row.transaction_id} for ${negAmt}.`,
        'SUMMARY_REFUND_TRACKING'
      );
    }
  }

  // B) Decimal Precision Edge Cases (3-4 decimal fractional prices/rates that remain mathematically valid)
  const decRule = ruleMap.get('decimal_precision');
  const decCount = resolveAnomalyCount(decRule, safeRowCount);
  const edgeFractions = [19.995, 0.335, 12.125, 100.005, 14.285, 47.665];
  for (let k = 0; k < decCount; k++) {
    const idx = pickFreshIndex();
    if (idx < 0) break;
    const row = sourceRows[idx];
    const frac = Number(edgeFractions[k % edgeFractions.length].toFixed(4));
    if (spec.domain === 'sales') {
      const origPrice = row.unit_price;
      const qty = Number(row.quantity);
      row.unit_price = frac;
      row.discount_amount = 0;
      const exactSub = qty * frac;
      const exactTax = Math.round(exactSub * 0.07 * 10000) / 10000;
      const exactTotal = Math.round((exactSub + exactTax) * 10000) / 10000;
      row.tax_amount = exactTax;
      row.line_total = exactTotal;
      pushAnomaly(
        'decimal_precision',
        decRule?.severity ?? 'medium',
        'source',
        idx,
        'unit_price',
        origPrice,
        frac,
        `Sub-cent unit price (${frac}) producing 4-decimal line total (${exactTotal}) to test rounding precision.`,
        'INSPECT_HIGH_PRECISION_DECIMAL'
      );
    } else if (spec.domain === 'accounting') {
      const origNet = row.net_amount;
      const sign = Number(origNet) >= 0 ? 1 : -1;
      const val = Number((sign * (125 + frac)).toFixed(4));
      row.debit = val < 0 ? Math.abs(val) : 0;
      row.credit = val >= 0 ? val : 0;
      row.net_amount = val;
      pushAnomaly(
        'decimal_precision',
        decRule?.severity ?? 'medium',
        'source',
        idx,
        'net_amount',
        origNet,
        val,
        `Sub-cent accounting posting (${val}) testing floating-point summation fidelity.`,
        'INSPECT_HIGH_PRECISION_DECIMAL'
      );
    } else if (spec.domain === 'inventory') {
      const origCost = row.unit_cost;
      row.unit_cost = frac;
      row.stock_value = Number((Number(row.closing_qty) * frac).toFixed(4));
      pushAnomaly(
        'decimal_precision',
        decRule?.severity ?? 'medium',
        'source',
        idx,
        'unit_cost',
        origCost,
        frac,
        `Fractional unit cost (${frac}) producing 4-decimal stock valuation (${row.stock_value}).`,
        'INSPECT_HIGH_PRECISION_DECIMAL'
      );
    } else {
      const origAmt = row.unit_amount;
      row.unit_amount = frac;
      row.fee_amount = 0.005;
      row.net_amount = Number((Number(row.quantity) * frac - 0.005).toFixed(4));
      pushAnomaly(
        'decimal_precision',
        decRule?.severity ?? 'medium',
        'source',
        idx,
        'unit_amount',
        origAmt,
        frac,
        `Sub-cent transaction unit amount (${frac}) testing decimal precision handling.`,
        'INSPECT_HIGH_PRECISION_DECIMAL'
      );
    }
  }

  // C) Balanced-Total Line-Item Mismatch (YGG CRITICAL TRAP: +Δ on row A, -Δ on row B => column sum unchanged!)
  const balRule = ruleMap.get('balanced_total_mismatch');
  const balPairs = resolveAnomalyCount(balRule, Math.floor(safeRowCount / 2));
  const balancedPairIndices: Array<{ idxA: number; idxB: number; delta: number }> = [];

  for (let p = 0; p < balPairs; p++) {
    const idxA = pickFreshIndex();
    const idxB = pickFreshIndex();
    if (idxA < 0 || idxB < 0) break;

    const rowA = sourceRows[idxA];
    const rowB = sourceRows[idxB];
    const deltaCents = rng.int(500, 15000); // e.g., 5.00 to 150.00
    const delta = fromCents(deltaCents);

    const origA = Number(rowA[schema.amountColumn]);
    const origB = Number(rowB[schema.amountColumn]);
    const mutA = fromCents(toCents(origA) + deltaCents);
    const mutB = fromCents(toCents(origB) - deltaCents);

    rowA[schema.amountColumn] = mutA;
    rowB[schema.amountColumn] = mutB;
    balancedPairIndices.push({ idxA, idxB, delta });

    const recA = String(rowA[schema.idColumn]);
    const recB = String(rowB[schema.idColumn]);

    pushAnomaly(
      'balanced_total_mismatch',
      balRule?.severity ?? 'critical',
      'source',
      idxA,
      schema.amountColumn,
      origA,
      mutA,
      `Balanced-total trap (+${delta.toFixed(2)}): ${schema.amountColumn} altered from ${origA} to ${mutA}; offset by ${recB} so column grand total remains unchanged.`,
      'INSPECT_LINE_FORMULA_MISMATCH',
      { pairRecordId: recB, deltaAmount: delta }
    );

    pushAnomaly(
      'balanced_total_mismatch',
      balRule?.severity ?? 'critical',
      'source',
      idxB,
      schema.amountColumn,
      origB,
      mutB,
      `Balanced-total trap (-${delta.toFixed(2)}): ${schema.amountColumn} altered from ${origB} to ${mutB}; offsets ${recA} so column grand total remains unchanged.`,
      'INSPECT_LINE_FORMULA_MISMATCH',
      { pairRecordId: recA, deltaAmount: -delta }
    );
  }

  // D) Standalone Amount / Formula Mismatch
  const amtRule = ruleMap.get('amount_mismatch');
  const amtCount = resolveAnomalyCount(amtRule, safeRowCount);
  for (let k = 0; k < amtCount; k++) {
    const idx = pickFreshIndex();
    if (idx < 0) break;
    const row = sourceRows[idx];
    const orig = Number(row[schema.amountColumn]);
    const driftCents = (rng.bool() ? 1 : -1) * rng.int(100, 9500);
    const mutated = fromCents(toCents(orig) + driftCents);
    row[schema.amountColumn] = mutated;

    pushAnomaly(
      'amount_mismatch',
      amtRule?.severity ?? 'high',
      'source',
      idx,
      schema.amountColumn,
      orig,
      mutated,
      `Standalone arithmetic discrepancy: ${schema.amountColumn} changed from ${orig} to ${mutated} (delta ${fromCents(driftCents)}).`,
      'INSPECT_LINE_FORMULA_MISMATCH',
      { deltaAmount: fromCents(driftCents) }
    );
  }

  // E) Missing Data (null / empty required fields)
  const missRule = ruleMap.get('missing_data');
  const missCount = resolveAnomalyCount(missRule, safeRowCount);
  for (let k = 0; k < missCount; k++) {
    const idx = pickFreshIndex();
    if (idx < 0) break;
    const row = sourceRows[idx];
    // Pick a required column other than ID so recordId stays traceable
    const candidateCols = schema.requiredColumns.filter((c) => c !== schema.idColumn);
    const col = candidateCols[k % candidateCols.length];
    const orig = row[col];
    row[col] = k % 2 === 0 ? null : '';

    pushAnomaly(
      'missing_data',
      missRule?.severity ?? 'high',
      'source',
      idx,
      col,
      orig,
      row[col],
      `Required field "${col}" cleared to ${row[col] === null ? 'null' : 'empty string'}.`,
      'MANAGE_MISSING_REQUIRED_FIELD'
    );
  }

  // F) Mixed Date Formats
  const dateRule = ruleMap.get('mixed_date_format');
  const dateCount = resolveAnomalyCount(dateRule, safeRowCount);
  for (let k = 0; k < dateCount; k++) {
    const idx = pickFreshIndex();
    if (idx < 0) break;
    const row = sourceRows[idx];
    const orig = String(row[schema.dateColumn]);
    const alt = formatAlternateDate(orig, k);
    row[schema.dateColumn] = alt;

    pushAnomaly(
      'mixed_date_format',
      dateRule?.severity ?? 'medium',
      'source',
      idx,
      schema.dateColumn,
      orig,
      alt,
      `Non-ISO date format "${alt}" injected in place of "${orig}".`,
      'MANAGE_DATE_FORMAT_NORMALIZATION'
    );
  }

  // G) Type Mismatch (string/currency-corrupted numeric field)
  const typeRule = ruleMap.get('type_mismatch');
  const typeCount = resolveAnomalyCount(typeRule, safeRowCount);
  const badTypeTokens = ['N/A', 'TBD', 'ERR_REF', '1,250.00 THB', '$499.95'];
  for (let k = 0; k < typeCount; k++) {
    const idx = pickFreshIndex();
    if (idx < 0) break;
    const row = sourceRows[idx];
    const orig = row[schema.amountColumn];
    const badVal = badTypeTokens[k % badTypeTokens.length];
    row[schema.amountColumn] = badVal;

    pushAnomaly(
      'type_mismatch',
      typeRule?.severity ?? 'high',
      'source',
      idx,
      schema.amountColumn,
      orig,
      badVal,
      `Non-numeric string "${badVal}" injected into numeric column "${schema.amountColumn}".`,
      'INSPECT_NUMERIC_TYPE_VIOLATION'
    );
  }

  // H) Unexpected Developer Blind-Spot Behaviors
  const unexpRule = ruleMap.get('unexpected_behavior');
  const unexpCount = resolveAnomalyCount(unexpRule, safeRowCount);
  for (let k = 0; k < unexpCount; k++) {
    const idx = pickFreshIndex();
    if (idx < 0) break;
    const row = sourceRows[idx];
    const variant = k % 3;
    if (variant === 0) {
      // Future timestamp beyond date range
      const origDate = row[schema.dateColumn];
      const futureDate = '2099-12-31';
      row[schema.dateColumn] = futureDate;
      pushAnomaly(
        'unexpected_behavior',
        unexpRule?.severity ?? 'low',
        'source',
        idx,
        schema.dateColumn,
        origDate,
        futureDate,
        `Extreme future timestamp "${futureDate}" exceeding scenario horizon.`,
        'INSPECT_TEMPORAL_OUTLIER'
      );
    } else if (variant === 1) {
      // Leading/trailing whitespace + Unicode non-breaking space in ID or category
      const origCat = row[schema.categoryColumn];
      const dirtyCat = `  ${String(origCat)}\u00A0 `;
      row[schema.categoryColumn] = dirtyCat;
      pushAnomaly(
        'unexpected_behavior',
        unexpRule?.severity ?? 'low',
        'source',
        idx,
        schema.categoryColumn,
        origCat,
        dirtyCat,
        `Hidden leading/trailing and non-breaking spaces injected into "${schema.categoryColumn}" causing grouping splits.`,
        'MANAGE_WHITESPACE_HYGIENE'
      );
    } else {
      // Zero-value invoice / anomalous zero amount
      const origAmt = row[schema.amountColumn];
      if (spec.domain === 'sales') {
        row.quantity = 0;
        row.discount_amount = 0;
        row.tax_amount = 0;
        row.line_total = 0;
      } else {
        row[schema.amountColumn] = 0;
      }
      pushAnomaly(
        'unexpected_behavior',
        unexpRule?.severity ?? 'low',
        'source',
        idx,
        schema.amountColumn,
        origAmt,
        0,
        `Zero-value transaction (${row[schema.idColumn]}) testing divide-by-zero and empty-order edge handling.`,
        'INSPECT_ZERO_VALUE_RECORD'
      );
    }
  }

  // I) Duplicate Records (overwrites fresh unused rows > 0 with exact copies of earlier rows so duplicate occurs at targetIdx)
  const dupRule = ruleMap.get('duplicate_record');
  const dupCount = resolveAnomalyCount(dupRule, safeRowCount);
  for (let k = 0; k < dupCount; k++) {
    let targetIdx = pickFreshIndex();
    if (targetIdx === 0) {
      targetIdx = pickFreshIndex();
    }
    if (targetIdx <= 0) break;
    // Always copy from an earlier index (< targetIdx) and lock originIdx so later duplicates never overwrite it
    const originIdx = rng.int(0, targetIdx - 1);
    usedIndices.add(originIdx);
    const origRecordId = sourceRows[targetIdx][schema.idColumn];
    const copiedFromId = sourceRows[originIdx][schema.idColumn];
    sourceRows[targetIdx] = { ...sourceRows[originIdx] };

    pushAnomaly(
      'duplicate_record',
      dupRule?.severity ?? 'high',
      'source',
      targetIdx,
      schema.idColumn,
      origRecordId,
      copiedFromId,
      `Duplicate record injected at row ${targetIdx}: exact copy of ${copiedFromId} (replaced ${origRecordId}).`,
      'MANAGE_DUPLICATE_ID_DETECTION',
      { recordId: String(copiedFromId) }
    );
  }

  // 3. Build Comparison File B (for YGG COMPARE verification: swapped columns, shuffled rows, added/dropped rows, balanced drift)
  let comparisonColumns: string[] = columns.slice();
  let comparisonRows: DataRow[] = [];
  const columnPermutationMap: Record<string, number> = {};

  if (spec.comparison.enabled) {
    // Column permutation
    if (spec.comparison.swapColumns) {
      // Keep ID column visible, shuffle remaining columns deterministically, then place ID at index 2 for realistic sheet reorder
      const nonIdCols = columns.filter((c) => c !== schema.idColumn);
      const shuffledNonId = rng.shuffle(nonIdCols);
      const insertAt = Math.min(2, shuffledNonId.length);
      shuffledNonId.splice(insertAt, 0, schema.idColumn);
      comparisonColumns = shuffledNonId;
    }

    comparisonColumns.forEach((col, newIdx) => {
      columnPermutationMap[col] = newIdx;
    });

    // Clone clean rows as baseline for comparison file, then apply controlled comparison drifts
    const compCandidates: DataRow[] = cleanRows.map((r) => ({ ...r }));

    // Inject balanced-total drift pairs specifically between Clean Source baseline & Comparison File B
    const compPairs = Math.min(
      spec.comparison.balancedDriftPairs,
      Math.floor(compCandidates.length / 4)
    );
    const compUsed = new Set<number>();

    for (let p = 0; p < compPairs; p++) {
      let idxA = rng.int(0, compCandidates.length - 1);
      while (compUsed.has(idxA)) idxA = (idxA + 1) % compCandidates.length;
      let idxB = rng.int(0, compCandidates.length - 1);
      while (idxB === idxA || compUsed.has(idxB)) {
        idxB = (idxB + 1) % compCandidates.length;
      }
      compUsed.add(idxA);
      compUsed.add(idxB);

      const deltaCents = rng.int(250, 8000);
      const delta = fromCents(deltaCents);
      const rowA = compCandidates[idxA];
      const rowB = compCandidates[idxB];
      const origA = Number(rowA[schema.amountColumn]);
      const origB = Number(rowB[schema.amountColumn]);
      rowA[schema.amountColumn] = fromCents(toCents(origA) + deltaCents);
      rowB[schema.amountColumn] = fromCents(toCents(origB) - deltaCents);

      pushAnomaly(
        'row_column_swap',
        'critical',
        'comparison',
        idxA,
        schema.amountColumn,
        origA,
        rowA[schema.amountColumn],
        `Comparison balanced-total drift (+${delta.toFixed(2)}) on ${rowA[schema.idColumn]}, offset by ${rowB[schema.idColumn]} (-${delta.toFixed(2)}).`,
        'COMPARE_BALANCED_TOTAL_TRAP',
        {
          recordId: String(rowA[schema.idColumn]),
          pairRecordId: String(rowB[schema.idColumn]),
          deltaAmount: delta,
        }
      );
    }

    // Drop a small fraction of rows (not used in balanced pairs)
    const dropTarget = Math.min(
      Math.round(compCandidates.length * spec.comparison.dropRowRate),
      Math.floor(compCandidates.length * 0.1)
    );
    const dropSet = new Set<number>();
    for (let d = 0; d < dropTarget; d++) {
      let idx = rng.int(0, compCandidates.length - 1);
      while (compUsed.has(idx) || dropSet.has(idx)) idx = (idx + 1) % compCandidates.length;
      dropSet.add(idx);
    }

    const filteredComp = compCandidates.filter((_, i) => !dropSet.has(i));

    // Add extra comparison-only rows
    const addTarget = Math.min(
      Math.round(compCandidates.length * spec.comparison.addRowRate),
      Math.floor(compCandidates.length * 0.1)
    );
    for (let a = 0; a < addTarget; a++) {
      const template = { ...cleanRows[a % cleanRows.length] };
      template[schema.idColumn] = `EXTRA-${String(a + 1).padStart(5, '0')}`;
      filteredComp.push(template);
    }

    // Shuffle row order if enabled
    const orderedComp = spec.comparison.shuffleRows ? rng.shuffle(filteredComp) : filteredComp;

    // Re-key each comparison row in the permuted column order
    comparisonRows = orderedComp.map((row) => {
      const reordered: DataRow = {};
      for (const col of comparisonColumns) {
        reordered[col] = row[col];
      }
      return reordered;
    });

    if (spec.comparison.shuffleRows || spec.comparison.swapColumns) {
      pushAnomaly(
        'row_column_swap',
        'medium',
        'comparison',
        -1,
        schema.idColumn,
        columns.join(','),
        comparisonColumns.join(','),
        `Comparison file has ${spec.comparison.shuffleRows ? 'shuffled row order' : 'preserved row order'} and ${spec.comparison.swapColumns ? 'permuted column positions' : 'canonical column positions'}.`,
        'MANAGE_AND_COMPARE_SCHEMA_ALIGNMENT',
        { recordId: 'FILE_LEVEL' }
      );
    }
  } else {
    columns.forEach((col, i) => {
      columnPermutationMap[col] = i;
    });
  }

  const comparisonPositions = new Map(comparisonRows.map((row, index) => [String(row[schema.idColumn]), index]));
  for (const anomaly of injectedAnomalies) {
    if (anomaly.recordId === 'FILE_LEVEL') continue;
    if (anomaly.dataset === 'comparison') {
      anomaly.rowIndex = comparisonPositions.get(anomaly.recordId)!;
      if (anomaly.pairRecordId) anomaly.pairSheetRow = comparisonPositions.get(anomaly.pairRecordId)! + 2;
    }
    anomaly.sheetRow = anomaly.rowIndex + 2;
    const sheetColumns = anomaly.dataset === 'source' ? columns : comparisonColumns;
    anomaly.sheetColumn = sheetColumns.indexOf(anomaly.column) + 1;
  }

  const sourceFingerprint = computeDatasetFingerprint(columns, sourceRows);
  const comparisonFingerprint = spec.comparison.enabled
    ? computeDatasetFingerprint(comparisonColumns, comparisonRows)
    : null;

  return {
    schema,
    columns,
    cleanRows,
    sourceRows,
    comparisonColumns,
    comparisonRows,
    personas,
    injectedAnomalies,
    columnPermutationMap,
    sourceFingerprint,
    comparisonFingerprint,
  };
}
