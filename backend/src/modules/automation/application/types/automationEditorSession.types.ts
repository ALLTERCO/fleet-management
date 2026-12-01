export type EditorSessionRefusal =
    | 'expired'
    | 'wrongOrganization'
    | 'permissionLost';

export interface OpenedEditorSession {
    sessionId: string;
    /** Hard end of the session, in epoch ms. */
    expiresAt: number;
}
