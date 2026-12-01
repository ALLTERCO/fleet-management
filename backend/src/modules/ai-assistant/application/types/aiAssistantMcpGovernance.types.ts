// read = reads; write = plus non-sensitive writes; full = all; RBAC, confirm, audit always apply
export type McpLevel = 'read' | 'write' | 'full';

/** Why a person must say yes at confirm, or null for tier B. */
export type HumanApprovalClass =
    | 'credential'
    | 'automation'
    | 'sensitive'
    | 'device';

// --- Device commands in flight per tenant (shared reservation) --------

/** Device reads and device writes are capped apart. */
export type DeviceCommandClass = 'read' | 'write';

export interface DeviceCommandSlot {
    release(): Promise<void>;
}
