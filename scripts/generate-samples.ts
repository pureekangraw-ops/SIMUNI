import fs from 'fs';
import path from 'path';
import {
  BUILTIN_PRESETS,
  createYggBenchmarkSpec,
  runSimulation,
} from '../src/engine/index.ts';
import {
  serializeGroundTruthBundle,
  serializeToCsv,
} from '../src/engine/exporters.ts';
import { buildXlsxBuffer } from '../src/server/xlsxExporter.ts';

async function main() {
  const root = process.cwd();
  const scenariosDir = path.join(root, 'samples', 'scenarios');
  const datasetsDir = path.join(root, 'samples', 'datasets');
  const groundTruthDir = path.join(root, 'samples', 'ground-truth');

  fs.mkdirSync(scenariosDir, { recursive: true });
  fs.mkdirSync(datasetsDir, { recursive: true });
  fs.mkdirSync(groundTruthDir, { recursive: true });

  // 1. Export canonical sample scenario specifications
  const sampleSpecs = [
    createYggBenchmarkSpec('S'),
    BUILTIN_PRESETS.find((p) => p.domain === 'accounting')!,
    BUILTIN_PRESETS.find((p) => p.domain === 'inventory')!,
  ];

  for (const spec of sampleSpecs) {
    fs.writeFileSync(
      path.join(scenariosDir, `${spec.id}.spec.json`),
      JSON.stringify(spec, null, 2),
      'utf-8'
    );

    const res = runSimulation(spec);

    // Export Source CSV + Comparison CSV + Ground Truth JSON
    fs.writeFileSync(
      path.join(datasetsDir, `${spec.id}_source.csv`),
      serializeToCsv(res.columns, res.rows),
      'utf-8'
    );

    if (res.spec.comparison.enabled) {
      fs.writeFileSync(
        path.join(datasetsDir, `${spec.id}_clean_reference.csv`),
        serializeToCsv(res.columns, res.cleanReferenceRows),
        'utf-8'
      );
      fs.writeFileSync(
        path.join(datasetsDir, `${spec.id}_comparison.csv`),
        serializeToCsv(res.comparisonColumns, res.comparisonRows),
        'utf-8'
      );
    }

    fs.writeFileSync(
      path.join(groundTruthDir, `${spec.id}_ground_truth.json`),
      serializeGroundTruthBundle(res),
      'utf-8'
    );

    if (spec.id === 'ygg-excel-pilot-s') {
      const xlsxBuf = await buildXlsxBuffer(res, 'bundle');
      fs.writeFileSync(
        path.join(datasetsDir, `${spec.id}_bundle.xlsx`),
        xlsxBuf
      );
    }
  }

  // 2. Run real multi-tier YGG throughput benchmark (100 -> 100,000 rows)
  console.log('=== YGG Multi-Tier Benchmark Metrics ===');
  for (const tier of ['S', 'M', 'L', 'XL'] as const) {
    const spec = createYggBenchmarkSpec(tier);
    const res1 = runSimulation(spec);
    const res2 = runSimulation(spec);
    const deterministic =
      res1.groundTruth.datasetFingerprint === res2.groundTruth.datasetFingerprint &&
      res1.groundTruth.comparisonFingerprint === res2.groundTruth.comparisonFingerprint;

    console.log(
      JSON.stringify({
        tier,
        rows: res1.rows.length,
        comparisonRows: res1.comparisonRows.length,
        executionMs: res1.executionMs,
        fingerprint: res1.groundTruth.datasetFingerprint,
        deterministic,
        injectedAnomalies: res1.groundTruth.inspect.totalInjectedAnomalies,
        recallRate: res1.groundTruth.inspect.independentRecallRate,
        balancedTrapPairs: res1.groundTruth.compare.balancedTotalTrapCount,
        balancedTrapDetected: res1.groundTruth.compare.balancedTotalTrapDetected,
      })
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
