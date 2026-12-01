import {buildCsv, type CsvValue} from '@api/csv';

export function saveTextFile(filename: string, text: string): void {
    const blob = new Blob([text], {type: 'text/csv;charset=utf-8;'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

export function downloadCsv(
    filename: string,
    headers: string[],
    rows: CsvValue[][]
) {
    saveTextFile(filename, buildCsv(headers, rows));
}
