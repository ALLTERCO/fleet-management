// Read the JSON-RPC id back out of an outgoing request frame.
export function requestId(serialized: string): number | undefined {
    try {
        const id = JSON.parse(serialized)?.id;
        return typeof id === 'number' ? id : undefined;
    } catch {
        return undefined;
    }
}
