# Simulated Universe V1.0

> Create worlds. Test possibilities. Verify reality.

Simulated Universe creates synthetic data and reference answers for software tests. A saved scenario and seed reproduce the source data, comparison data and answer keys without an AI service. The optional AI designer produces scenario rules. The deterministic engine produces the rows and answers. The offline compiler recognizes domain, size and currency cues and applies a fixed anomaly template.

## Run locally

Use Node.js 24 and Bun 1.4.5. Bun installs the locked dependencies. Node runs the app, tests and verification scripts.

```sh
bun install --frozen-lockfile
npm run lint
npm test
npm run build
npm start
```

Open `http://127.0.0.1:3000`. For development, run `npm run dev`. Both server modes default to loopback and can read optional settings from `.env`. `HOST` explicitly selects another bind address. Keep the server behind a trusted network boundary when changing the bind address. `PORT` changes the listener port.

Regenerate the checked-in synthetic examples with `node scripts/generate-samples.ts`.

## Data and reference answers

The engine supports sales, accounting, inventory and customer transactions, with five seeded persona archetypes and presets for 100, 1,000, 10,000 and 100,000 rows. Scenario rules cover offsetting and standalone line arithmetic errors, reordered rows and columns, sub-cent amounts, refunds, duplicate IDs and records, missing fields, mixed dates, numeric text and other outliers.

| Data | Role |
| --- | --- |
| `Source_Data` | Emitted scenario rows, including deliberate faults. Input for MANAGE, INSPECT and SUMMARY. |
| `Clean_Reference` | Pre-injection rows. Input A for COMPARE and reference for clean SUMMARY totals. |
| `Comparison_Data` | Input B for COMPARE. The comparison preset may reorder cells or rows, add or remove records, and inject offsetting amounts. |
| `GT_*` | Answer sheets in the full XLSX export. Use separate question files when testing another tool. |

The validator scans source cells and retains the findings separately from the injection manifest. `independentRecallRate` measures source manifest matches by row, column, rule, record ID and observed value. Precision, false positives and false negatives for the verification corpus are measured separately by the external Oracle. Row indices are zero-based. Sheet row and column positions are one-based, including the header row. File-level manifest events have no cell coordinates.

COMPARE aligns shared records by ID and reports row counts and a bounded sample of changed cells, with coordinates on both sides where applicable. The answer key counts offsetting amount pairs among matched records. Additions and removals can still change whole-file totals. Ambiguous blank or duplicate key groups are excluded from record matching and counted separately.

The validator evaluates the generated domain formulas on a four-decimal grid. It sums valid numeric values before rounding monetary results to cents, using half away from zero. A blank or text amount is excluded from the amount total. Separately valid discount, tax, debit and credit columns still contribute to their respective totals. Counts and amount totals for refunds are reported separately.

JSON and XLSX retain numeric, string and blank values, including leading zeros in string IDs. CSV preserves text and column order. CSV readers infer types, and CSV empty fields represent both null and empty text. The displayed engine fingerprint supports repeatability checks. The verification harness records SHA-256 hashes for files. XLSX archive bytes can differ between runs while worksheet values remain identical.

## AI and quota

The default provider is `offline`. A missing provider in a design request also selects offline, even when a provider key is present. The workbench starts in offline mode and uses bundled assets without external font requests.

To enable an external provider, set `AI_PROVIDER` to `openai` or `gemini` in `.env`, supply its server-side key and set `AI_ADMIN_TOKEN` to a random value of at least 32 characters. Enter the administrator token in the UI when choosing an online provider or changing quota. The token is held in the current UI state. API clients send it as `Authorization: Bearer …`. Keep provider keys and the administrator token out of `VITE_*` variables and source control. See [the environment template](.env.example).

The server verifies the selected model with its provider before generation. The supported models are [OpenAI GPT-5.4 mini snapshot](https://developers.openai.com/api/docs/models/gpt-5.4-mini) and [Gemini 3.5 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite). The server limits output to 2,048 tokens and reserves the text request's UTF-8 byte size plus framing headroom. It reserves both request slots and tokens before dispatch, including for concurrent calls. A failed model lookup consumes one request slot. A failed generation with unavailable usage consumes the two attempted request slots and the conservative token reservation. Explicit retries use a fresh reservation. Provider transport uses fixed endpoints and a single attempt per request.

The counters are shared within one server process and reset on restart or by an authorized administrator. They are local token and request controls, separate from provider availability, dollar pricing, billing limits and rate limits. A usage report above its reservation suspends further AI calls until an authorized reset. The verification suite stubs provider calls and does not verify account entitlement or billable usage.

## Independent verification

The [test report](docs/TEST_REPORT.md) preserves the scope of the original 8-case test run and describes independent readback. To repeat an example with the source at hand, use a Python environment with `openpyxl==3.1.5`.

```sh
node verification/benchmark.ts S audit-alpha /tmp/simuni-check
python verification/oracle.py /tmp/simuni-check
python verification/mutation_check.py /tmp/simuni-check
```

The Python Oracle reads all three dataset files with JSON, CSV and openpyxl, checks the workbook's actual cell values and types, and derives expected results with Decimal arithmetic and file positions. It verifies the answers and hashes after export. The same scripts accept `M`, `L`, `XL`, `accounting`, `inventory` and `customers`.

## License

[MIT](LICENSE). The checked-in sample records are reproducible from local scenario specifications. Dependencies carry their own licenses.
