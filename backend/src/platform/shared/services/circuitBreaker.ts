// Stops calling a failing dependency for a cooldown. After it, the next call
// probes: success closes the breaker, failure opens it again.
export interface CircuitBreaker {
    allows(): boolean;
    isOpen(): boolean;
    success(): void;
    failure(): void;
}

export function createCircuitBreaker(
    cooldownMs: number,
    // Read the clock at call time, so a test clock can drive it.
    now: () => number = () => Date.now()
): CircuitBreaker {
    let openUntil = 0;
    return {
        allows: () => now() >= openUntil,
        isOpen: () => openUntil > 0,
        success: () => {
            openUntil = 0;
        },
        failure: () => {
            openUntil = now() + cooldownMs;
        }
    };
}
