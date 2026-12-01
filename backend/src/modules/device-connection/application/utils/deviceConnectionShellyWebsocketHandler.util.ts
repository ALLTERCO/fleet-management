export function closeReason(code: number, reason: Buffer): string {
    const text = reason.toString('utf8').trim();
    return text ? `${code}:${text}` : `${code}`;
}
