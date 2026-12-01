export function formText(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

export function hasUploadTicket(
    body: unknown
): body is Record<string, unknown> {
    return (
        typeof body === 'object' &&
        body !== null &&
        formText((body as Record<string, unknown>).ticket).length > 0
    );
}
