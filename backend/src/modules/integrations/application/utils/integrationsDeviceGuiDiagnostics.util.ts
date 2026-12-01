export function safeText(value: string, maxChars: number): string {
    return Array.from(value, (character) => {
        const code = character.charCodeAt(0);
        return code < 32 || code === 127 ? ' ' : character;
    })
        .join('')
        .slice(0, maxChars);
}

export function deviceGuiTraceId(
    sessionId: string | undefined
): string | undefined {
    return sessionId?.slice(0, 8);
}
