export function notWired(): Error {
    return new Error('Energy report completeness port is not wired');
}
