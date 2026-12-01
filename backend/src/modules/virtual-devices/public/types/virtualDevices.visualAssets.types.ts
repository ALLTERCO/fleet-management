/** A parameterised row query, written structurally so callers pass their own database function. */
export type VisualAssetQueryRows = <T>(
    sql: string,
    params?: readonly unknown[]
) => Promise<T[]>;

/** The resource a visual-asset upload ticket is issued for. */
export interface VisualAssetUploadTicketPayload {
    resourceKind: 'virtual-device' | 'group' | 'bluetooth-device';
    resourceId: string;
}

/** The RPC response body for an issued upload ticket. */
export interface VisualAssetUploadTicketResponse {
    uploadTicket: string;
    expiresAt: string;
}
