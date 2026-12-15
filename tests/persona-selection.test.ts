import { expect, it } from 'vitest';
import { createYggBenchmarkSpec, runSimulation } from '../src/engine/index.ts';
import { serializeDatasetJson } from '../src/engine/exporters.ts';

it('uses a selected archetype in source, clean reference, comparison and exported JSON', () => {
  const scenario = createYggBenchmarkSpec('S', 'PERSONA-ACCEPTANCE');
  scenario.personas = [{ archetype: 'standard_customer', weight: 1 }];
  const custom = { ...scenario, personaFilter: 'accountant' as const };
  const result = runSimulation(custom);
  expect(result.spec.personaFilter).toBe('accountant');
  for (const rows of [result.rows, result.cleanReferenceRows, result.comparisonRows]) {
    expect(new Set(rows.map(row => row.persona_type))).toEqual(new Set(['accountant']));
  }
  const exported = JSON.parse(serializeDatasetJson(result.columns, result.rows));
  expect(exported.rowCount).toBe(100);
  // JSON represents both signed zeros as 0, preserving the numeric value.
  expect(JSON.stringify(exported.rows)).toBe(JSON.stringify(result.rows));
  expect(runSimulation(JSON.parse(JSON.stringify(result.spec))).groundTruth.datasetFingerprint)
    .toBe(result.groundTruth.datasetFingerprint);
  expect(runSimulation({ ...result.spec, personaFilter: undefined }).rows).toEqual(runSimulation(scenario).rows);
});
