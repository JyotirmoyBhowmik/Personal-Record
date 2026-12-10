/**
 * RFC-4180 CSV serialization and parsing helpers for JSON/CSV module exports and imports.
 */

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str =
    typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function toCsv(
  rows: Array<Record<string, unknown>>,
  columns?: string[],
): string {
  if (!rows.length) {
    return columns && columns.length ? `${columns.map(escapeCsvCell).join(',')}\n` : '';
  }
  const cols =
    columns && columns.length > 0
      ? columns
      : Array.from(
          rows.reduce((set, row) => {
            Object.keys(row).forEach((k) => set.add(k));
            return set;
          }, new Set<string>()),
        );

  const lines = [cols.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(cols.map((c) => escapeCsvCell(row[c])).join(','));
  }
  return `${lines.join('\n')}\n`;
}

export function parseCsv(rawText: string): Array<Record<string, string>> {
  const text = rawText.replace(/^\uFEFF/, '').trim();
  if (!text) return [];

  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      matrix.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      matrix.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    matrix.push(row);
  }

  if (matrix.length < 2) return [];
  const headers = matrix[0].map((h) => h.trim()).filter(Boolean);
  if (headers.length === 0) return [];

  const records: Array<Record<string, string>> = [];
  for (let r = 1; r < matrix.length; r++) {
    const cols = matrix[r];
    if (cols.every((c) => c.trim() === '')) continue;
    const rec: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      rec[headers[c]] = (cols[c] ?? '').trim();
    }
    records.push(rec);
  }
  return records;
}
