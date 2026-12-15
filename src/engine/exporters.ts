import type { DataRow, SimulationResult } from './types.ts';

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/** RFC 4180 compliant CSV serializer */
export function serializeToCsv(columns: readonly string[], rows: readonly DataRow[]): string {
  const lines = new Array<string>(rows.length + 1);
  lines[0] = columns.map(escapeCsvCell).join(',');

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const cells = new Array<string>(columns.length);
    for (let c = 0; c < columns.length; c++) {
      cells[c] = escapeCsvCell(row[columns[c]]);
    }
    lines[i + 1] = cells.join(',');
  }
  return lines.join('\r\n');
}

/** Export dataset as formatted JSON */
export function serializeDatasetJson(
  columns: readonly string[],
  rows: readonly DataRow[],
  meta?: Record<string, unknown>
): string {
  return JSON.stringify(
    {
      ...(meta ? { metadata: meta } : {}),
      columns,
      rowCount: rows.length,
      rows,
    },
    null,
    2
  );
}

/** Export complete Test Factory Ground Truth bundle (Scenario Spec + MANAGE/INSPECT/COMPARE/SUMMARY) */
export function serializeGroundTruthBundle(result: SimulationResult): string {
  return JSON.stringify(
    {
      schemaVersion: 'simulated-universe/ground-truth/v1',
      generatedAt: new Date().toISOString(),
      scenarioSpecification: result.spec,
      personas: result.personas,
      groundTruth: result.groundTruth,
    },
    null,
    2
  );
}

/** Trigger browser download for text/blob payloads */
export function triggerBrowserDownload(filename: string, content: BlobPart, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
