import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PRESETS,
  createYggBenchmarkSpec,
  runSimulation,
} from '../src/engine/index.ts';
import { serializeDatasetJson, serializeToCsv } from '../src/engine/exporters.ts';
import { compileOfflineScenarioSpec, designScenarioWithProvider } from '../src/server/aiScenarioDesigner.ts';
import { QuotaGovernor } from '../src/server/quotaGovernor.ts';
import { buildXlsxBuffer } from '../src/server/xlsxExporter.ts';

describe('Simulated Universe — Core Deterministic Engine', () => {
  it('reproduces bit-for-bit identical datasets and ground truth from identical Scenario + Seed', () => {
    const spec = createYggBenchmarkSpec('M', 'DETERMINISTIC-SEED-42');
    const runA = runSimulation(spec);
    const runB = runSimulation(spec);

    expect(runA.groundTruth.datasetFingerprint).toBe(runB.groundTruth.datasetFingerprint);
    expect(runA.groundTruth.comparisonFingerprint).toBe(runB.groundTruth.comparisonFingerprint);
    expect(runA.rows).toEqual(runB.rows);
    expect(runA.comparisonRows).toEqual(runB.comparisonRows);
    expect(runA.groundTruth.inspect.anomalies).toEqual(runB.groundTruth.inspect.anomalies);
    expect(runA.groundTruth.summary).toEqual(runB.groundTruth.summary);
  });

  it('produces distinct datasets when the random seed changes', () => {
    const runA = runSimulation(createYggBenchmarkSpec('S', 'SEED-ALPHA'));
    const runB = runSimulation(createYggBenchmarkSpec('S', 'SEED-BETA'));
    expect(runA.groundTruth.datasetFingerprint).not.toBe(runB.groundTruth.datasetFingerprint);
  });

  it('supports all four data domains with 100% independent anomaly recall', () => {
    for (const preset of BUILTIN_PRESETS) {
      const result = runSimulation(preset);
      expect(result.rows.length).toBe(preset.rowCount);
      expect(result.personas.length).toBeGreaterThanOrEqual(4);
      expect(result.groundTruth.computedIndependently).toBe(true);
      expect(result.groundTruth.inspect.totalInjectedAnomalies).toBeGreaterThan(0);
      expect(result.groundTruth.inspect.independentRecallRate).toBe(1);
      expect(result.groundTruth.inspect.verificationPassed).toBe(true);
    }
  });
});

describe('YGG Excel Data Processor Pilot Benchmark (100 to 100,000 rows)', () => {
  it('injects and independently verifies all 6 mandatory YGG edge cases in Tier S (100) and Tier M (1,000)', () => {
    for (const tier of ['S', 'M'] as const) {
      const spec = createYggBenchmarkSpec(tier);
      const res = runSimulation(spec);
      const { manage, inspect, compare, summary } = res.groundTruth;

      // 1. Balanced-total trap: matching grand sum on matched pairs while line items diverge
      expect(inspect.byType.balanced_total_mismatch).toBeGreaterThanOrEqual(4);
      expect(compare.balancedTotalTrapCount).toBeGreaterThanOrEqual(2);
      expect(compare.balancedTotalTrapDetected).toBe(true);

      // 2. Swapped rows and columns in comparison file B
      expect(compare.rowsReordered).toBe(true);
      expect(compare.columnsSwapped).toBe(true);
      expect(res.comparisonColumns).not.toEqual(res.columns);

      // 3. Decimal precision
      expect(inspect.byType.decimal_precision).toBeGreaterThan(0);

      // 4. Refunds
      expect(summary.refundCount).toBeGreaterThan(0);
      expect(summary.refundTotal).toBeGreaterThan(0);

      // 5. Duplicates & missing data
      expect(manage.duplicateRowCount).toBeGreaterThan(0);
      expect(manage.rowsWithMissingRequiredFields).toBeGreaterThan(0);

      // 6. Mixed dates & wrong data types
      expect(manage.rowsWithNonIsoDates).toBeGreaterThan(0);
      expect(manage.rowsWithTypeViolations).toBeGreaterThan(0);

      // Independent recall verification
      expect(inspect.independentRecallRate).toBe(1);
    }
  });

  it('scales cleanly to Tier XL (100,000 rows) with independent validation', () => {
    const spec = createYggBenchmarkSpec('XL', 'YGG-XL-STRESS-TEST');
    const res = runSimulation(spec);

    expect(res.rows.length).toBe(100000);
    expect(res.comparisonRows.length).toBeGreaterThan(95000);
    expect(res.groundTruth.inspect.verificationPassed).toBe(true);
    expect(res.groundTruth.inspect.independentRecallRate).toBe(1);
    expect(res.groundTruth.compare.balancedTotalTrapDetected).toBe(true);
  }, 30000);
});

describe('Exporters — CSV, JSON, and Multi-Sheet XLSX', () => {
  it('exports valid RFC 4180 CSV, JSON, and readable 6-sheet XLSX workbooks', async () => {
    const spec = createYggBenchmarkSpec('S', 'EXPORT-TEST-SEED');
    const result = runSimulation(spec);

    // CSV verification
    const csv = serializeToCsv(result.columns, result.rows);
    const csvLines = csv.split('\r\n');
    expect(csvLines.length).toBe(result.rows.length + 1);
    expect(csvLines[0]).toBe(result.columns.join(','));

    // JSON verification
    const jsonStr = serializeDatasetJson(result.columns, result.rows);
    const parsedJson = JSON.parse(jsonStr);
    expect(parsedJson.rowCount).toBe(100);
    expect(parsedJson.rows.length).toBe(100);

    // Authentic ExcelJS XLSX buffer round-trip verification
    const buffer = await buildXlsxBuffer(result, 'bundle');
    expect(buffer.byteLength).toBeGreaterThan(5000);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);

    const sheetNames = wb.worksheets.map((ws) => ws.name);
    expect(sheetNames).toEqual([
      'Source_Data',
      'Comparison_Data',
      'Clean_Reference',
      'GT_SUMMARY',
      'GT_MANAGE_COMPARE',
      'GT_INSPECT_ANOMALIES',
    ]);

    const sourceSheet = wb.getWorksheet('Source_Data');
    expect(sourceSheet?.rowCount).toBe(101); // 1 header + 100 rows
  });
});

describe('AI Cost Governance & Offline Zero-API Compliance', () => {
  it('reserves maximum usage before dispatch and blocks concurrent overcommit', () => {
    const gov = new QuotaGovernor(4, 1000);
    const settle = gov.reserve(500, 400);
    expect(() => gov.reserve(100, 100)).toThrow(/Remaining quota/);
    expect(() => gov.configure(500, 2000000, true)).toThrow(/active/);
    settle({ provider: 'openai', model: 'mock', scenarioName: 'A' }, true,
      { promptTokens: 300, completionTokens: 250, totalTokens: 550 }, true);
    const finish = gov.reserve(200, 200);
    finish({ provider: 'openai', model: 'mock', scenarioName: 'B' }, true, undefined, false);
    expect(gov.getSnapshot()).toMatchObject({
      requestCount: 4, totalTokens: 950, ceilingReached: true, allowAutoUpgrade: false,
    });
    expect(() => gov.reserve(1, 1)).toThrow(/Remaining quota/);
  });

  it('compiles scenarios in offline mode with 0 API calls and 0 tokens', async () => {
    const gov = new QuotaGovernor(1, 100);
    const offline = compileOfflineScenarioSpec({
      prompt: 'Simulate 250 accounting entries in THB with refunds and missing dates',
      provider: 'offline',
      seed: 'OFFLINE-TEST-01',
    });

    expect(offline.providerUsed).toBe('offline');
    expect(offline.usage.totalTokens).toBe(0);
    expect(offline.spec.domain).toBe('accounting');
    expect(offline.spec.rowCount).toBe(250);
    expect(offline.spec.currency).toBe('THB');

    // Also verify designScenarioWithProvider routes offline without consuming quota
    const viaRouter = await designScenarioWithProvider(
      { prompt: 'Generate 150 inventory records', provider: 'offline', seed: 'OFFLINE-TEST-02' },
      gov
    );
    expect(viaRouter.usage.totalTokens).toBe(0);
    expect(gov.getSnapshot().requestCount).toBe(0);
  });
});
