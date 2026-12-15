import 'dotenv/config';
import express from 'express';
import { timingSafeEqual } from 'node:crypto';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  createYggBenchmarkSpec,
  DOMAIN_SCHEMAS,
  runSimulation,
  sanitizeScenarioSpec,
} from './src/engine/index.ts';
import type { ScenarioSpecification } from './src/engine/types.ts';
import {
  designScenarioWithProvider,
  type AiProviderMode,
} from './src/server/aiScenarioDesigner.ts';
import {
  ALLOWED_GEMINI_FAST_MODELS,
  ALLOWED_OPENAI_MINI_NANO_MODELS,
  createDefaultQuotaGovernor,
} from './src/server/quotaGovernor.ts';
import { buildXlsxBuffer, type XlsxExportMode } from './src/server/xlsxExporter.ts';

const app = express();
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST?.trim() || '127.0.0.1';
const adminToken = process.env.AI_ADMIN_TOKEN?.trim() ?? '';
const configuredProvider = process.env.AI_PROVIDER ?? 'offline';
const adminConfigured = adminToken.length >= 32;
const isAdmin = (authorization?: string) => {
  const expected = Buffer.from(`Bearer ${adminToken}`);
  const received = Buffer.from(authorization ?? '');
  return adminConfigured && received.length === expected.length && timingSafeEqual(received, expected);
};
const governor = createDefaultQuotaGovernor();

app.use(express.json({ limit: '2mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'simulated-universe', version: '1.0.0' });
});

// Provider configuration & quota status (NEVER returns secret values)
app.get('/api/ai/status', (_req, res) => {
  const quota = governor.getSnapshot();
  res.json({
    configuredProvider,
    adminConfigured,
    providers: {
      openai: {
        configured: adminConfigured && configuredProvider === 'openai' && Boolean(process.env.OPENAI_API_KEY?.trim()),
        defaultModel: process.env.OPENAI_MODEL || ALLOWED_OPENAI_MINI_NANO_MODELS[0],
        allowedModels: ALLOWED_OPENAI_MINI_NANO_MODELS,
      },
      gemini: {
        configured: adminConfigured && configuredProvider === 'gemini' && Boolean(process.env.GEMINI_API_KEY?.trim()),
        defaultModel: process.env.GEMINI_MODEL || ALLOWED_GEMINI_FAST_MODELS[0],
        allowedModels: ALLOWED_GEMINI_FAST_MODELS,
      },
      offline: {
        configured: true,
        defaultModel: 'deterministic-rule-compiler',
        allowedModels: ['deterministic-rule-compiler'],
      },
    },
    quota: isAdmin(_req.get('Authorization')) ? quota : { ...quota, history: [] },
  });
});

// Update session quota limits or reset usage counter
app.post('/api/ai/quota/config', (req, res) => {
  if (!isAdmin(req.get('Authorization'))) {
    res.status(403).json({ error: 'A server administrator token is required.' });
    return;
  }
  const body = req.body as { maxRequests?: number; maxTokens?: number; reset?: boolean };
  if (!req.is('application/json') || !body ||
      (body.reset !== undefined && typeof body.reset !== 'boolean')) {
    res.status(400).json({ error: 'Invalid quota configuration.' });
    return;
  }
  try {
    governor.configure(body.maxRequests, body.maxTokens, body.reset);
    res.json({ quota: governor.getSnapshot() });
  } catch (err) {
    res.status((err as { statusCode?: number }).statusCode ?? 500).json({ error: (err as Error).message });
  }
});

// AI Scenario Designer endpoint
app.post('/api/ai/design-scenario', async (req, res) => {
  try {
    const body = req.body as {
      prompt?: string;
      provider?: AiProviderMode;
      model?: string;
      preferredDomain?: ScenarioSpecification['domain'];
      preferredRowCount?: number;
      seed?: string;
    };

    if (!req.is('application/json') || !body || typeof body.prompt !== 'string' || body.prompt.trim().length < 3) {
      res.status(400).json({ error: 'Please provide a scenario prompt (at least 3 characters).' });
      return;
    }

    if (body.preferredDomain !== undefined &&
        (typeof body.preferredDomain !== 'string' || !Object.hasOwn(DOMAIN_SCHEMAS, body.preferredDomain))) {
      res.status(400).json({ error: 'Unknown scenario domain.' });
      return;
    }
    if (body.preferredRowCount !== undefined && !Number.isSafeInteger(body.preferredRowCount)) {
      res.status(400).json({ error: 'The preferred row count must be an integer.' });
      return;
    }
    const authorized = isAdmin(req.get('Authorization'));
    if (body.provider && body.provider !== 'offline' && !authorized) {
      res.status(403).json({ error: 'A server administrator token is required for an external AI request.' });
      return;
    }

    const result = await designScenarioWithProvider(
      {
        prompt: body.prompt.slice(0, 1500),
        provider: body.provider ?? 'offline',
        model: body.model,
        preferredDomain: body.preferredDomain,
        preferredRowCount: body.preferredRowCount,
        seed: typeof body.seed === 'string' ? body.seed.slice(0, 80) : undefined,
      },
      governor
    );

    res.json({
      ...result,
      quota: { ...governor.getSnapshot(), history: [] },
    });
  } catch (err: unknown) {
    const status = (err as { statusCode?: number })?.statusCode ?? 500;
    const message = err instanceof Error ? err.message : 'Failed to design scenario.';
    res.status(status).json({ error: message });
  }
});

// Server-side deterministic XLSX exporter (handles up to 100k rows cleanly)
app.post('/api/export/xlsx', async (req, res) => {
  try {
    const body = req.body as {
      spec?: Partial<ScenarioSpecification>;
      mode?: XlsxExportMode;
    };

    if (!body?.spec) {
      res.status(400).json({ error: 'Scenario specification is required.' });
      return;
    }

    const mode: XlsxExportMode =
      body.mode === 'source' || body.mode === 'comparison' || body.mode === 'clean-reference' || body.mode === 'bundle'
        ? body.mode
        : 'bundle';

    const sanitized = sanitizeScenarioSpec(body.spec);
    const simResult = runSimulation(sanitized);
    const buffer = await buildXlsxBuffer(simResult, mode);

    const safeSlug = sanitized.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);
    const filename = `${safeSlug}_${mode}.xlsx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'XLSX export failed.';
    res.status(500).json({ error: message });
  }
});

// Live Offline Verification Runner (zero external API calls)
app.post('/api/verify/offline-suite', (_req, res) => {
  const checks: Array<{
    id: string;
    name: string;
    passed: boolean;
    durationMs: number;
    details: string;
  }> = [];

  const runCheck = (id: string, name: string, fn: () => string) => {
    const t0 = performance.now();
    try {
      const details = fn();
      checks.push({
        id,
        name,
        passed: true,
        durationMs: Number((performance.now() - t0).toFixed(2)),
        details,
      });
    } catch (e: unknown) {
      checks.push({
        id,
        name,
        passed: false,
        durationMs: Number((performance.now() - t0).toFixed(2)),
        details: e instanceof Error ? e.message : String(e),
      });
    }
  };

  runCheck('det-seed', 'Deterministic Seed Reproducibility (Tier S)', () => {
    const spec = createYggBenchmarkSpec('S', 'VERIFY-SEED-100');
    const a = runSimulation(spec);
    const b = runSimulation(spec);
    if (a.groundTruth.datasetFingerprint !== b.groundTruth.datasetFingerprint) {
      throw new Error('Dataset fingerprints diverged for identical seed.');
    }
    if (a.groundTruth.comparisonFingerprint !== b.groundTruth.comparisonFingerprint) {
      throw new Error('Comparison fingerprints diverged for identical seed.');
    }
    return `Identical fingerprint ${a.groundTruth.datasetFingerprint} across repeated runs.`;
  });

  runCheck('balanced-trap', 'Equal Totals with Changed Lines (Tier M)', () => {
    const spec = createYggBenchmarkSpec('M', 'VERIFY-SEED-1000');
    spec.comparison.addRowRate = 0;
    spec.comparison.dropRowRate = 0;
    const r = runSimulation(spec);
    if (!r.groundTruth.compare.balancedTotalTrapDetected || r.groundTruth.compare.grandTotalDeltaCents !== 0) {
      throw new Error('Failed to detect offsetting balanced-total trap pairs.');
    }
    return `Detected ${r.groundTruth.compare.balancedTotalTrapCount} offsetting pairs with equal clean-reference and File B totals.`;
  });

  runCheck('recall-audit', 'Source Injection Recall (Tier M)', () => {
    const spec = createYggBenchmarkSpec('M', 'VERIFY-RECALL-1000');
    const r = runSimulation(spec);
    if (!r.groundTruth.inspect.verificationPassed) {
      throw new Error(`Recall below threshold: ${r.groundTruth.inspect.independentRecallRate}`);
    }
    return `Recall ${(r.groundTruth.inspect.independentRecallRate * 100).toFixed(2)}% across ${r.groundTruth.inspect.anomalies.filter(anomaly => anomaly.dataset === 'source').length} source injections.`;
  });

  runCheck('scale-10k', 'Scale Smoke Check (10,000 rows)', () => {
    const spec = createYggBenchmarkSpec('L', 'VERIFY-SCALE-10K');
    const r = runSimulation(spec);
    if (r.rows.length !== 10000) {
      throw new Error(`Expected 10000 rows, got ${r.rows.length}`);
    }
    return `Generated & independently validated 10,000 rows + swapped comparison sheet in ${r.executionMs} ms.`;
  });

  res.json({
    passedAll: checks.every((c) => c.passed),
    totalChecks: checks.length,
    passedCount: checks.filter((c) => c.passed).length,
    checks,
  });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production' || process.argv.includes('--production');

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const listener = app.listen(PORT, HOST, () => {
    const address = listener.address();
    console.log(`Simulated Universe server listening on ${HOST}:${typeof address === 'object' ? address?.port : PORT}`);
  });
}

startServer();
