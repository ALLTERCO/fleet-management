export function notWired(): Error {
    return new Error('device-connection em_stats write port is not wired');
}
