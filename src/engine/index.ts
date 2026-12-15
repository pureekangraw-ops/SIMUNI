import { generateSyntheticData } from './generator.ts';
import { computeIndependentGroundTruth } from './validator.ts';
import type {
  AnomalyRule,
  AnomalyType,
  DomainType,
  PersonaArchetype,
  ScenarioSpecification,
  SimulationResult,
} from './types.ts';

const VALID_DOMAINS: DomainType[] = ['sales', 'accounting', 'inventory', 'customers'];
const VALID_CURRENCIES: Array<'USD' | 'THB' | 'EUR' | 'GBP'> = ['USD', 'THB', 'EUR', 'GBP'];
const VALID_PERSONAS: PersonaArchetype[] = [
  'standard_customer',
  'accountant',
  'shop_owner',
  'non_technical_user',
  'erroneous_user',
];
const VALID_ANOMALIES: AnomalyType[] = [
  'balanced_total_mismatch',
  'amount_mismatch',
  'row_column_swap',
  'decimal_precision',
  'refund_record',
  'duplicate_record',
  'missing_data',
  'mixed_date_format',
  'type_mismatch',
  'unexpected_behavior',
];

export function sanitizeScenarioSpec(input: Partial<ScenarioSpecification>): ScenarioSpecification {
  const domain: DomainType = VALID_DOMAINS.includes(input.domain as DomainType)
    ? (input.domain as DomainType)
    : 'sales';
  const currency = VALID_CURRENCIES.includes(input.currency as 'USD' | 'THB' | 'EUR' | 'GBP')
    ? (input.currency as 'USD' | 'THB' | 'EUR' | 'GBP')
    : 'USD';

  const rowCount = Math.max(
    10,
    Math.min(100000, Math.floor(Number(input.rowCount) || 100))
  );

  const personas = Array.isArray(input.personas)
    ? input.personas
        .filter((p) => p && VALID_PERSONAS.includes(p.archetype))
        .map((p) => ({
          archetype: p.archetype,
          weight: Math.max(0, Math.min(1, Number(p.weight) || 0.2)),
          errorRateMultiplier: p.errorRateMultiplier
            ? Math.max(0.1, Math.min(5, Number(p.errorRateMultiplier)))
            : 1,
        }))
    : [];

  const finalPersonas =
    personas.length > 0
      ? personas
      : [
          { archetype: 'standard_customer' as PersonaArchetype, weight: 0.35, errorRateMultiplier: 1 },
          { archetype: 'accountant' as PersonaArchetype, weight: 0.2, errorRateMultiplier: 1 },
          { archetype: 'shop_owner' as PersonaArchetype, weight: 0.2, errorRateMultiplier: 1 },
          { archetype: 'non_technical_user' as PersonaArchetype, weight: 0.15, errorRateMultiplier: 1 },
          { archetype: 'erroneous_user' as PersonaArchetype, weight: 0.1, errorRateMultiplier: 1 },
        ];

  const anomalies: AnomalyRule[] = Array.isArray(input.anomalies)
    ? input.anomalies
        .filter((a) => a && VALID_ANOMALIES.includes(a.type))
        .map((a) => ({
          type: a.type,
          enabled: Boolean(a.enabled),
          rate: Math.max(0, Math.min(500, Number(a.rate) || 0)),
          severity:
            a.severity === 'low' ||
            a.severity === 'medium' ||
            a.severity === 'high' ||
            a.severity === 'critical'
              ? a.severity
              : 'medium',
          description: typeof a.description === 'string' ? a.description.slice(0, 300) : undefined,
        }))
    : [];

  return {
    id:
      typeof input.id === 'string' && input.id.trim()
        ? input.id.trim().slice(0, 80)
        : `scenario-${Date.now()}`,
    name:
      typeof input.name === 'string' && input.name.trim()
        ? input.name.trim().slice(0, 120)
        : 'Custom Synthetic Scenario',
    version: typeof input.version === 'string' && input.version.trim() ? input.version.trim() : '1.0.0',
    objective:
      typeof input.objective === 'string' && input.objective.trim()
        ? input.objective.trim().slice(0, 600)
        : 'Synthetic software validation dataset with deterministic anomaly injection.',
    domain,
    rowCount,
    seed:
      typeof input.seed === 'string' && input.seed.trim()
        ? input.seed.trim().slice(0, 80)
        : 'SIM-UNIVERSE-SEED-001',
    currency,
    dateRange: {
      start:
        typeof input.dateRange?.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.dateRange.start)
          ? input.dateRange.start
          : '2026-01-01',
      end:
        typeof input.dateRange?.end === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.dateRange.end)
          ? input.dateRange.end
          : '2026-12-31',
    },
    personas: finalPersonas,
    ...(input.personaFilter && VALID_PERSONAS.includes(input.personaFilter)
      ? { personaFilter: input.personaFilter }
      : {}),
    anomalies,
    comparison: {
      enabled: input.comparison?.enabled ?? true,
      shuffleRows: input.comparison?.shuffleRows ?? true,
      swapColumns: input.comparison?.swapColumns ?? true,
      dropRowRate: Math.max(0, Math.min(0.2, Number(input.comparison?.dropRowRate ?? 0.01))),
      addRowRate: Math.max(0, Math.min(0.2, Number(input.comparison?.addRowRate ?? 0.01))),
      balancedDriftPairs: Math.max(
        0,
        Math.min(100, Math.floor(Number(input.comparison?.balancedDriftPairs ?? 2)))
      ),
    },
    designedBy:
      input.designedBy === 'openai' ||
      input.designedBy === 'gemini' ||
      input.designedBy === 'preset' ||
      input.designedBy === 'custom'
        ? input.designedBy
        : 'custom',
    createdAt: input.createdAt ?? new Date().toISOString(),
    tags: Array.isArray(input.tags)
      ? input.tags.filter((t): t is string => typeof t === 'string').slice(0, 10)
      : [domain],
  };
}

/**
 * Full deterministic pipeline:
 * Scenario Specification -> Data Generator -> Independent Validator -> Result Bundle
 */
export function runSimulation(rawSpec: ScenarioSpecification): SimulationResult {
  const start = performance.now();
  const spec = sanitizeScenarioSpec(rawSpec);
  const bundle = generateSyntheticData(spec);
  const groundTruth = computeIndependentGroundTruth(spec, bundle);
  const executionMs = Number((performance.now() - start).toFixed(2));

  return {
    spec,
    columns: bundle.columns,
    rows: bundle.sourceRows,
    cleanReferenceRows: bundle.cleanRows,
    comparisonColumns: bundle.comparisonColumns,
    comparisonRows: bundle.comparisonRows,
    personas: bundle.personas,
    groundTruth,
    executionMs,
  };
}

export * from './types.ts';
export * from './prng.ts';
export * from './personas.ts';
export * from './presets.ts';
export * from './generator.ts';
export * from './validator.ts';
