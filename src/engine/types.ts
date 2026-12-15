export type DomainType = 'sales' | 'accounting' | 'inventory' | 'customers';

export type PersonaArchetype =
  | 'standard_customer'
  | 'accountant'
  | 'shop_owner'
  | 'non_technical_user'
  | 'erroneous_user';

export type AnomalyType =
  | 'balanced_total_mismatch'
  | 'amount_mismatch'
  | 'row_column_swap'
  | 'decimal_precision'
  | 'refund_record'
  | 'duplicate_record'
  | 'missing_data'
  | 'mixed_date_format'
  | 'type_mismatch'
  | 'unexpected_behavior';

export type AnomalySeverity = 'low' | 'medium' | 'high' | 'critical';

export interface PersonaWeight {
  archetype: PersonaArchetype;
  weight: number; // relative weight, normalized to 1.0
  errorRateMultiplier?: number;
}

export interface AnomalyRule {
  type: AnomalyType;
  enabled: boolean;
  /** Rate as fraction of rows (e.g., 0.02 = 2%), or explicit count if >= 1 */
  rate: number;
  severity: AnomalySeverity;
  description?: string;
}

export interface ComparisonConfig {
  enabled: boolean;
  shuffleRows: boolean;
  swapColumns: boolean;
  dropRowRate: number;
  addRowRate: number;
  balancedDriftPairs: number;
}

export interface ScenarioSpecification {
  id: string;
  name: string;
  version: string;
  objective: string;
  domain: DomainType;
  rowCount: number;
  seed: string;
  currency: 'USD' | 'THB' | 'EUR' | 'GBP';
  dateRange: {
    start: string; // YYYY-MM-DD
    end: string; // YYYY-MM-DD
  };
  personas: PersonaWeight[];
  personaFilter?: PersonaArchetype;
  anomalies: AnomalyRule[];
  comparison: ComparisonConfig;
  designedBy: 'preset' | 'openai' | 'gemini' | 'custom';
  createdAt: string;
  tags: string[];
}

export interface PersonaProfile {
  personaId: string;
  displayName: string;
  archetype: PersonaArchetype;
  archetypeLabel: string;
  departmentOrSegment: string;
  technicalLiteracy: 'low' | 'medium' | 'high';
  typicalBehaviors: string[];
  errorPropensity: number;
  assignedRecordCount: number;
}

export type CellValue = string | number | boolean | null;
export type DataRow = Record<string, CellValue>;

export interface InjectedAnomaly {
  id: string;
  type: AnomalyType;
  severity: AnomalySeverity;
  dataset: 'source' | 'comparison';
  rowIndex: number; // 0-based index in the emitted dataset
  recordId: string;
  column: string;
  originalValue: CellValue;
  mutatedValue: CellValue;
  pairRecordId?: string;
  sheetRow?: number;
  sheetColumn?: number;
  pairSheetRow?: number;
  deltaAmount?: number;
  personaArchetype: PersonaArchetype;
  explanation: string;
  expectedDetectionRule: string;
}

export interface ManageGroundTruth {
  canonicalColumns: string[];
  sourceColumns: string[];
  comparisonColumns: string[];
  columnPermutationMap: Record<string, number>;
  rawRowCount: number;
  uniqueRecordIdCount: number;
  duplicateRowCount: number;
  rowsWithMissingRequiredFields: number;
  rowsWithNonIsoDates: number;
  rowsWithTypeViolations: number;
  cleanValidRowCount: number;
  quarantineRowIndices: number[];
}

export interface InspectFinding {
  rowIndex: number;
  sheetRow: number;
  sheetColumn: number;
  column: string;
  rule: string;
  recordId: string;
}

export interface InspectGroundTruth {
  totalInjectedAnomalies: number;
  byType: Record<AnomalyType, number>;
  bySeverity: Record<AnomalySeverity, number>;
  anomalies: InjectedAnomaly[];
  findings: InspectFinding[];
  independentScannerDetectedCount: number;
  independentRecallRate: number; // 0..1
  verificationPassed: boolean;
  verificationNotes: string[];
}

export interface CompareDiffItem {
  recordId: string;
  status: 'modified' | 'missing_in_comparison' | 'added_in_comparison';
  column?: string;
  sourceValue?: CellValue;
  comparisonValue?: CellValue;
  numericDelta?: number;
  isBalancedPairTrap?: boolean;
  sourceSheetRow?: number;
  comparisonSheetRow?: number;
  comparisonSheetColumn?: number;
}

export interface CompareGroundTruth {
  sourceBasis: 'clean_reference';
  enabled: boolean;
  sourceRowCount: number;
  comparisonRowCount: number;
  rowsReordered: boolean;
  columnsSwapped: boolean;
  matchedByRecordId: number;
  missingInComparisonCount: number;
  addedInComparisonCount: number;
  valueMismatchCount: number;
  ambiguousKeyCount: number;
  sourceGrandTotalCents: number;
  comparisonGrandTotalCents: number;
  grandTotalDeltaCents: number;
  balancedTotalTrapCount: number;
  balancedTotalTrapDetected: boolean;
  diffSample: CompareDiffItem[];
  totalDiffCount: number;
}

export interface SummaryBreakdownItem {
  key: string;
  recordCount: number;
  grossTotal: number;
  netTotal: number;
}

export interface SummaryGroundTruth {
  currency: string;
  cleanReferenceGrossTotal: number;
  cleanReferenceNetTotal: number;
  emittedGrossTotal: number;
  emittedNetTotal: number;
  emittedDiscountTotal: number;
  emittedTaxTotal: number;
  refundCount: number;
  refundTotal: number;
  invalidNumericRowCount: number;
  netVarianceFromCleanReference: number;
  accountingDebitTotal?: number;
  accountingCreditTotal?: number;
  accountingImbalance?: number;
  byCategoryOrAccount: SummaryBreakdownItem[];
  byPersona: SummaryBreakdownItem[];
}

export interface GroundTruthBundle {
  specId: string;
  seed: string;
  domain: DomainType;
  computedIndependently: true;
  arithmeticMethod: 'integer-micro-units';
  datasetFingerprint: string;
  comparisonFingerprint: string | null;
  manage: ManageGroundTruth;
  inspect: InspectGroundTruth;
  compare: CompareGroundTruth;
  summary: SummaryGroundTruth;
}

export interface SimulationResult {
  spec: ScenarioSpecification;
  columns: string[];
  rows: DataRow[];
  comparisonColumns: string[];
  comparisonRows: DataRow[];
  cleanReferenceRows: DataRow[];
  personas: PersonaProfile[];
  groundTruth: GroundTruthBundle;
  executionMs: number;
}
