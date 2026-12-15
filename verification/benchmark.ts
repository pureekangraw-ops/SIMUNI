import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  BUILTIN_PRESETS, computeIndependentGroundTruth, createYggBenchmarkSpec, generateSyntheticData, sanitizeScenarioSpec,
  type SimulationResult,
} from '../src/engine/index.ts';
import { serializeDatasetJson, serializeGroundTruthBundle, serializeToCsv } from '../src/engine/exporters.ts';
import { buildXlsxBuffer } from '../src/server/xlsxExporter.ts';

const [kind, seed, directory, variant] = process.argv.slice(2);
const preset = ['S', 'M', 'L', 'XL'].includes(kind)
  ? createYggBenchmarkSpec(kind as 'S' | 'M' | 'L' | 'XL', seed)
  : BUILTIN_PRESETS.find(item => item.domain === kind);
if (!preset || !seed || !directory) throw new Error('Usage: node verification/benchmark.ts TIER_OR_DOMAIN SEED DIRECTORY [balanced]');
const spec = sanitizeScenarioSpec({
  ...preset, seed, createdAt: '2026-01-01T00:00:00.000Z',
  ...(variant === 'balanced' ? {
    comparison: { ...preset.comparison, addRowRate: 0, dropRowRate: 0 },
  } : {}),
});
await mkdir(directory, { recursive: true });
const generationStart = performance.now();
const raw = generateSyntheticData(spec);
const generationMs = performance.now() - generationStart;
const validationStart = performance.now();
const groundTruth = computeIndependentGroundTruth(spec, raw);
const validationMs = performance.now() - validationStart;
const result: SimulationResult = {
  spec, groundTruth, executionMs: generationMs + validationMs, personas: raw.personas,
  columns: raw.columns, rows: raw.sourceRows, cleanReferenceRows: raw.cleanRows,
  comparisonColumns: raw.comparisonColumns, comparisonRows: raw.comparisonRows,
};
const tables = [
  { label: 'source', columns: result.columns, rows: result.rows },
  { label: 'comparison', columns: result.comparisonColumns, rows: result.comparisonRows },
  { label: 'clean-reference', columns: result.columns, rows: result.cleanReferenceRows },
];
const exportMs: Record<string, number> = {};
const peakRssKiB: Record<string, number> = { afterValidation: process.resourceUsage().maxRSS };
const timed = async (format: string, write: () => Promise<void>) => {
  const start = performance.now();
  await write();
  exportMs[format] = performance.now() - start;
  peakRssKiB[format] = process.resourceUsage().maxRSS;
};
const sha256: Record<string, string> = {};
const save = async (name: string, bytes: string | Buffer) => {
  sha256[name] = createHash('sha256').update(bytes).digest('hex');
  await writeFile(join(directory, name), bytes);
};
await timed('json', async () => {
  for (const { label, columns, rows } of tables) await save(`${label}.json`, serializeDatasetJson(columns, rows));
  await save('ground-truth.json', serializeGroundTruthBundle(result));
});
await timed('csv', async () => {
  for (const { label, columns, rows } of tables) await save(`${label}.csv`, serializeToCsv(columns, rows));
});
await timed('xlsx', async () => {
  await save('bundle.xlsx', await buildXlsxBuffer(result, 'bundle'));
});
const metrics = {
  kind, seed, rows: result.rows.length, comparisonRows: result.comparisonRows.length,
  generationMs, validationMs, exportMs, peakRssKiB,
  injected: groundTruth.inspect.totalInjectedAnomalies,
  deterministicSha256: Object.fromEntries(Object.entries(sha256).filter(([name]) => !name.endsWith('.xlsx'))),
  sha256,
};
await writeFile(join(directory, 'metrics.json'), JSON.stringify(metrics, null, 2) + '\n');
console.log(JSON.stringify(metrics));
