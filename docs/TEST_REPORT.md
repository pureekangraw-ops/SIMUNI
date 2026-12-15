# SIMUNI V1.0 verification

Baseline `6e69c71ca469a9fc6b8e5d07d2ee461e4ee8d208`. The original report remains available [at that commit](https://github.com/pureekangraw-ops/SIMUNI/blob/6e69c71ca469a9fc6b8e5d07d2ee461e4ee8d208/docs/TEST_REPORT.md).

The baseline installed with Bun 1.4.5's frozen lockfile. On Node 24.22.2, type-check, build and the original 8 tests passed. The original npm instructions encountered a conflicting Vite/esbuild peer range and provided no npm lockfile. The maintained install path uses the existing Bun lock.

## Reproduced defects

| Baseline observation | Correction |
| --- | --- |
| The manifest still reported 100% recall after changing a fault's column to another field on the same row. File B's fault rows still pointed to their positions before shuffling. | Check record, field and emitted value against cell-level findings. Resolve comparison coordinates after file ordering. |
| A field value change plus a 0.001 amount change left the comparison mismatch count unchanged. Zero row-change rates still generated an extra row. The comparison answer depended on an internal table. | Compare the emitted clean-reference and comparison files by ID and field, preserve sub-cent deltas, expose their coordinates, and honor zero rates. |
| A net amount of -1.005 produced -1.00. Generator and validator shared binary-floating-point rounding helpers. | Use separate decimal-to-integer validator arithmetic. Round aggregate results once, half away from zero. Python Decimal checks the exported data and outputs independently. |
| With a mocked provider, two concurrent calls passed a one-request and 1,000-token limit, consuming 3,700 reported tokens. A failed outbound request consumed zero request slots. | Require external opt-in, validate the exact model, reserve before dispatch, cap output, reconcile usage and retain failed attempts. |
| The server listened on all interfaces. The quota mutation route accepted unauthenticated writes. The offline page loaded external fonts. | Bind to loopback by default, authenticate quota and external AI calls, and use local font fallbacks. |
| The offline UI suite displayed an unconditional zero-network success check and labeled a row-count test as a memory test. | Expose measured in-app smoke results. Verify actual server/browser traffic and process RSS externally. |

## Retest method

- Run `bun install --frozen-lockfile`, `npm run lint`, `npm test` and `npm run build` on Node 24. The regression suite covers concurrent reservation, both providers with mocked responses, zero-key offline execution, comparison coordinates, false acceptance of a changed manifest, ambiguous IDs, blanks, refunds, and signed half-cent rounding.
- Run `verification/benchmark.ts` in fresh Node processes. It writes the source, clean reference, File B and answer key, and reports separate generation, validator and export timings plus process RSS. Run `verification/oracle.py` using openpyxl 3.1.5. It reads every row through independent JSON, CSV and XLSX readers and computes expected totals, scan findings and reconciliation with Decimal arithmetic. `verification/mutation_check.py` exercises data and answer tampering.
- The reference rule set covers the supported synthetic domains and four-decimal calculations. The benchmark includes two sales seeds per tier, an alpha rerun per tier, and additional accounting, inventory and customer runs. Scan confusion counts describe the checked rules and corpus.
- The shipped workbook writer streams worksheet rows into the ZIP buffer. The engine and final download still hold data in memory. XLSX bytes include ZIP metadata and may change between runs.
- The npm-registry audit still reports a moderate advisory on the legacy `glob` dependency of ExcelJS's archive stack. The tested export adds worksheet streams. The archiver's directory-glob API has different compatibility requirements, so this patch keeps its upstream dependency range. [Advisory](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g).
