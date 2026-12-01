// Types other modules see from shellyEvents (TARGET 6.4).

export type NotifyEventEnvelope = {
    component?: string;
    event?: string;
    ts?: number;
} & Record<string, unknown>;
