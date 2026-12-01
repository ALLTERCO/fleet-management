export const PDF_CONTENT_TYPE = 'application/pdf';

export function firstLine(text: string): string {
    return text.split('\n')[0].trim();
}

export function formatMiB(bytes: number): string {
    return `${Math.round(bytes / (1024 * 1024))} MiB`;
}
