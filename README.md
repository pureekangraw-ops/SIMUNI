# Simulated Universe V1.0

> **Create worlds. Test possibilities. Verify reality.**

Simulated Universe is an AI-assisted Simulation & Synthetic Data Factory built for software quality engineering. It generates realistic synthetic datasets, operator personas, controlled anomaly scenarios, and independently verified Ground Truth answer keys—so engineering teams can stress-test software without ever exposing real customer data or confidential company records.

---

## Core Architecture & Pipeline

```text
User Request ──▶ AI Scenario Designer (OpenAI Mini/Nano, Gemini Fast, or Offline Rules)
                        │
                        ▼
               Scenario Specification (Portable, Reusable JSON)
                        │
                        ▼
               Deterministic Data Generator (Seeded Mulberry32 PRNG · 100–100,000 rows)
                        │
                        ▼
               Independent Validator (Integer Micro-Unit Arithmetic · Zero AI Ground Truth)
                        │
                        ▼
               Export Bundle (CSV, JSON, Multi-Sheet XLSX + MANAGE/INSPECT/COMPARE/SUMMARY Keys)
```

### Separation of Responsibilities

1. **AI designs rules, never raw rows or Ground Truth**: The AI Scenario Designer compiles natural-language testing objectives into a structured `ScenarioSpecification` JSON. Once saved, you can regenerate datasets indefinitely with **zero API calls**.
2. **Deterministic Reproducibility**: Providing the same `ScenarioSpecification` and `seed` always produces bit-for-bit identical source datasets, comparison datasets, anomaly coordinates, and cryptographic fingerprints.
3. **Independent Ground Truth Verification**: All reference totals, deduplication counts, schema maps, anomaly recall audits, and file-vs-file comparison diffs are calculated by an independent algorithmic validator using exact integer micro-unit arithmetic (`1 unit = 10,000 micro-units`).

---

## Capabilities

- **Data Simulator**: Generates synthetic `sales`, `accounting`, `inventory`, and `customers` datasets from **100 to 100,000 rows** with real exports to **JSON**, **RFC 4180 CSV**, and multi-sheet **XLSX**.
- **Persona Simulator**: Models 5 realistic actor archetypes (`standard_customer`, `accountant`, `shop_owner`, `non_technical_user`, `erroneous_user`) with deterministic behavioral error propensities.
- **Scenario Simulator**: Injects 10 tracked fault classes with known exact row/column coordinates:
  - Balanced-total line traps (`+Δ` and `-Δ` offsetting pairs where grand totals match while line math is wrong)
  - Standalone line-item formula mismatches
  - Row shuffling and column permutation (Comparison File B)
  - Sub-cent decimal precision edge cases (`.995`, `.335`, `.125`)
  - Refunds and credit notes
  - Duplicate records & duplicate IDs
  - Missing required fields (`null` / empty strings)
  - Mixed regional date formats (`DD/MM/YYYY`, `MM-DD-YYYY`, `YYYY/MM/DD`, text dates)
  - Numeric type violations (`"N/A"`, `"TBD"`, currency-formatted text)
  - Developer blind-spot outliers (future timestamps, non-breaking spaces, zero-value transactions)
- **Test Factory & YGG Excel Data Processor Pilot**: Ships with multi-tier benchmark presets (`Tier S: 100`, `Tier M: 1,000`, `Tier L: 10,000`, `Tier XL: 100,000`) and full Ground Truth answer keys for **MANAGE**, **INSPECT**, **COMPARE**, and **SUMMARY**.

---

## Local Machine Setup

### Prerequisites
- Node.js 20+ and npm

### Installation & Development

```bash
git clone <repository-url> simulated-universe
cd simulated-universe
npm install
cp .env.example .env
```

Start the local workbench (Express API + Vite frontend on port `3000`):

```bash
npm run dev
```

Open `http://localhost:3000`.

### Running Automated Tests (Offline — Zero API Required)

```bash
npm test
```

Generate fresh deterministic sample scenarios, datasets, and Ground Truth artifacts into `samples/`:

```bash
npx tsx scripts/generate-samples.ts
```

Type-check and build production assets:

```bash
npm run lint
npm run build
```

---

## AI Configuration & Cost Governance

External users must provide their own API keys in `.env` (never commit `.env` or real credentials to Git).

```env
AI_PROVIDER="openai"            # "openai" | "gemini" | "offline"
OPENAI_API_KEY=""               # Required only when AI_PROVIDER="openai"
OPENAI_MODEL="gpt-4.1-mini"     # Mini/Nano models only; auto-upgrade is locked off
GEMINI_API_KEY=""               # Required only when AI_PROVIDER="gemini"
GEMINI_MODEL="gemini-4-hydrogen"
AI_MAX_REQUESTS_PER_SESSION="25"
AI_MAX_TOKENS_PER_SESSION="50000"
AI_ALLOW_AUTO_UPGRADE="false"
```

### Cost Control Safeguards
- Restricts AI requests to configured Mini/Nano or fast-tier models and **never auto-switches** to expensive paid flagship models.
- Records prompt/completion/total token usage per session and halts outbound API requests (HTTP `429`) when local request or token ceilings are reached.
- Supports **Offline Rule Compiler** and **Saved Scenario Specifications** to execute unlimited dataset generations with **0 API calls**.

> **Important Billing Disclaimer**: In-app request and token limits are local guardrails only and **cannot guarantee zero API charges**. Always inspect your project permissions and set hard monthly billing limits directly in your OpenAI or Google Cloud billing console before testing live APIs.

---

## Repository Layout

```text
simulated-universe/
├── server.ts                      # Express API proxy, Quota Governor, XLSX export & Vite server
├── src/
│   ├── engine/                    # Pure deterministic TypeScript Simulation Engine
│   │   ├── prng.ts                # Seeded Mulberry32 PRNG, micro-unit math & fingerprinting
│   │   ├── personas.ts            # Persona Simulator (5 archetypes)
│   │   ├── presets.ts             # YGG Pilot Tiers (S/M/L/XL) & domain presets
│   │   ├── generator.ts           # Synthetic Data Generator & Anomaly Injector
│   │   ├── validator.ts           # Independent Ground Truth Validator (MANAGE/INSPECT/COMPARE/SUMMARY)
│   │   └── exporters.ts           # RFC 4180 CSV & JSON exporters
│   ├── server/
│   │   ├── quotaGovernor.ts       # Token & request ceiling governor
│   │   ├── aiScenarioDesigner.ts  # OpenAI / Gemini / Offline Scenario Spec designer
│   │   └── xlsxExporter.ts        # MIT-licensed ExcelJS multi-sheet workbook builder
│   └── components/                # React workbench workspaces
├── tests/
│   └── simulation.test.ts         # Zero-API Vitest automated test suite
├── scripts/
│   └── generate-samples.ts        # Offline CLI sample dataset & ground truth generator
├── samples/                       # Sample Scenario Specs, Synthetic Datasets & Ground Truth JSON/CSV
├── docs/
│   └── TEST_REPORT.md             # Measured automated test & 100k-row benchmark report
├── .env.example                   # Environment template (zero secrets)
└── LICENSE                        # MIT License
```

---

## Dependency License Audit

All primary runtime and development dependencies use permissive open-source licenses compatible with an MIT public repository:

| Package | Purpose | License |
| --- | --- | --- |
| `react` / `react-dom` | UI rendering | MIT |
| `express` | Server API & static host | MIT |
| `exceljs` | Multi-sheet `.xlsx` generation | MIT |
| `lucide-react` | UI affordance icons | ISC |
| `tailwindcss` / `@tailwindcss/vite` | Styling framework | MIT |
| `vite` / `@vitejs/plugin-react` | Build tooling | MIT |
| `vitest` | Automated test runner | MIT |
| `dotenv` | Local environment loading | BSD-2-Clause |
| `@google/genai` | Optional Gemini server SDK | Apache-2.0 |
| `typescript` | Static type checking | Apache-2.0 |

---

## License

Proposed under the [MIT License](./LICENSE). All included sample datasets are 100% synthetically generated and contain zero confidential, customer, or proprietary organizational records.
