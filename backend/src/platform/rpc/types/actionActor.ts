// The stored shape of "who did this" on a saved action; no imports so the
// registry can read it.

export interface ActionActor {
    kind: 'node-red' | 'person';
    id: string;
    at: string;
    flowId?: string;
    flowName?: string;
    /** True when flowId/flowName were sent by the flow, not checked by Fleet. */
    flowClaimed?: true;
}

/** Keeps only well-formed actor records read back from storage. */
export function readActor(value: unknown): ActionActor | undefined {
    if (typeof value !== 'object' || value === null) return undefined;
    const actor = value as Record<string, unknown>;
    if (actor.kind !== 'node-red' && actor.kind !== 'person') return undefined;
    if (typeof actor.id !== 'string' || typeof actor.at !== 'string') {
        return undefined;
    }
    return actor as unknown as ActionActor;
}
