import { SeededRandom } from './prng.ts';
import type { PersonaArchetype, PersonaProfile, PersonaWeight } from './types.ts';

interface ArchetypeDefinition {
  label: string;
  departmentOrSegment: string;
  technicalLiteracy: 'low' | 'medium' | 'high';
  baseErrorPropensity: number;
  typicalBehaviors: string[];
}

export const PERSONA_DEFINITIONS: Record<PersonaArchetype, ArchetypeDefinition> = {
  standard_customer: {
    label: 'Standard Customer',
    departmentOrSegment: 'Retail / Direct Buyer',
    technicalLiteracy: 'medium',
    baseErrorPropensity: 0.02,
    typicalBehaviors: [
      'Completes standard checkout flows with valid ISO formatting',
      'Occasionally submits partial returns or coupon discounts',
      'Predictable order basket sizes and payment methods',
    ],
  },
  accountant: {
    label: 'Accountant',
    departmentOrSegment: 'Finance & General Ledger',
    technicalLiteracy: 'high',
    baseErrorPropensity: 0.04,
    typicalBehaviors: [
      'Posts multi-decimal journal entries and period-end accruals',
      'Issues credit memos and adjusting entries referencing prior invoices',
      'Reconciles debit/credit balances using strict account codes',
    ],
  },
  shop_owner: {
    label: 'Shop Owner',
    departmentOrSegment: 'Store Operations',
    technicalLiteracy: 'medium',
    baseErrorPropensity: 0.08,
    typicalBehaviors: [
      'Applies ad-hoc manual price overrides and rounding adjustments',
      'Imports end-of-day POS exports with mixed regional date formats',
      'Performs manual stock adjustments during peak sales periods',
    ],
  },
  non_technical_user: {
    label: 'Non-Technical User',
    departmentOrSegment: 'Back-Office Data Entry',
    technicalLiteracy: 'low',
    baseErrorPropensity: 0.16,
    typicalBehaviors: [
      'Copies spreadsheet rows accidentally creating exact duplicates',
      'Types currency symbols and commas directly inside numeric cells',
      'Leaves optional or unfamiliar required columns blank',
    ],
  },
  erroneous_user: {
    label: 'Erroneous / Out-of-Sequence Operator',
    departmentOrSegment: 'Unvalidated Manual Upload',
    technicalLiteracy: 'low',
    baseErrorPropensity: 0.3,
    typicalBehaviors: [
      'Reorders spreadsheet columns or pastes rows out of sequence',
      'Enters text strings such as "TBD" or "ERR" into numeric fields',
      'Inverts refund signs or overrides totals without recalculating lines',
    ],
  },
};

const SYNTHETIC_FIRST_NAMES = [
  'Narin', 'Suda', 'Liam', 'Hana', 'Arthit', 'Clara', 'Mateo', 'Mei',
  'Kanya', 'Owen', 'Priya', 'Noah', 'Sora', 'Elena', 'Tawan', 'Maya',
  'Rohan', 'Chloé', 'Nattapong', 'Iris', 'Lucas', 'Amina', 'Kenji', 'Nadia',
];

const SYNTHETIC_LAST_NAMES = [
  'Srisai', 'Bennett', 'Tanaka', 'Morales', 'Kowalski', 'Lim', 'Chaiyaporn',
  'patel', 'Lindqvist', 'Navarro', 'Okafor', 'Chen', 'Vong', 'Mercer',
  'Rattanakul', 'Haddad', 'Silva', 'Bauer', 'Kimura', 'Novak',
].map((n) => n.charAt(0).toUpperCase() + n.slice(1));

export function buildPersonaCohort(
  weights: PersonaWeight[],
  rng: SeededRandom
): PersonaProfile[] {
  const activeWeights = weights.length > 0
    ? weights.filter((w) => w.weight > 0)
    : ([
        { archetype: 'standard_customer', weight: 0.35 },
        { archetype: 'accountant', weight: 0.2 },
        { archetype: 'shop_owner', weight: 0.2 },
        { archetype: 'non_technical_user', weight: 0.15 },
        { archetype: 'erroneous_user', weight: 0.1 },
      ] as PersonaWeight[]);

  const profiles: PersonaProfile[] = [];
  let seq = 1;

  for (const entry of activeWeights) {
    const def = PERSONA_DEFINITIONS[entry.archetype];
    const multiplier = entry.errorRateMultiplier ?? 1;
    // Generate 2 distinct synthetic individuals per archetype for rich realistic attribution
    for (let k = 0; k < 2; k++) {
      const first = rng.pick(SYNTHETIC_FIRST_NAMES);
      const last = rng.pick(SYNTHETIC_LAST_NAMES);
      profiles.push({
        personaId: `PER-${String(seq).padStart(3, '0')}`,
        displayName: `${first} ${last}`,
        archetype: entry.archetype,
        archetypeLabel: def.label,
        departmentOrSegment: def.departmentOrSegment,
        technicalLiteracy: def.technicalLiteracy,
        typicalBehaviors: def.typicalBehaviors,
        errorPropensity: Math.min(0.95, Number((def.baseErrorPropensity * multiplier).toFixed(3))),
        assignedRecordCount: 0,
      });
      seq++;
    }
  }

  return profiles;
}
