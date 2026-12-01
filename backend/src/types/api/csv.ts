// THE single CSV rule set, shared across both runtimes: formula guard, cell
// quoting and row building. The backend writers import it directly, the
// frontend via the @api alias. Kept dependency-free so it bundles into the
// browser. Test input for both sides: frontend/test/fixtures/csvFormulaCases.json.

export type CsvValue = string | number | boolean | null | undefined;

// CWE-1236: leading characters a spreadsheet runs as a formula: = + - @, TAB,
// CR, LF and the full-width = and +.
export const CSV_FORMULA_TRIGGERS = '=+-@\t\r\n＝＋';

export function escapeCsvFormula(value: string): string {
    if (value.length === 0) return value;
    return CSV_FORMULA_TRIGGERS.includes(value[0]) ? `'${value}` : value;
}

// Strings get the formula rule unless verbatim (a secret the user must copy);
// numbers, booleans and empty values are written as they are.
export function csvCell(
    value: CsvValue,
    options: {verbatim?: boolean} = {}
): string {
    if (value == null) return '';
    const text =
        typeof value === 'string' && !options.verbatim
            ? escapeCsvFormula(value)
            : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export interface CsvRowOptions {
    // Column indexes written exactly (secrets the user must copy).
    verbatimColumns?: readonly number[];
}

export function csvRow(
    cells: readonly CsvValue[],
    options: CsvRowOptions = {}
): string {
    const verbatim = new Set(options.verbatimColumns ?? []);
    return cells
        .map((cell, i) => csvCell(cell, {verbatim: verbatim.has(i)}))
        .join(',');
}

// Header row (never verbatim) plus data rows, LF-separated, no final newline.
export function buildCsv(
    headers: readonly string[],
    rows: readonly (readonly CsvValue[])[],
    options: CsvRowOptions = {}
): string {
    return [csvRow(headers), ...rows.map((row) => csvRow(row, options))].join(
        '\n'
    );
}
