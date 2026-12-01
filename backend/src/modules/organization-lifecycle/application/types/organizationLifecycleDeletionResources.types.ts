export interface DeletionFileContext {
    operationId: string;
    leaseToken: string;
    organizationId: string;
    signal: AbortSignal;
    assertFence(): Promise<void>;
}
