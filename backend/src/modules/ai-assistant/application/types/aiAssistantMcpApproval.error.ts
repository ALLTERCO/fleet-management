/** Why the "stop asking" rules refused: the api layer turns the reason into the RPC error clients match on. */
export class AiAssistantMcpApprovalError extends Error {
    public constructor(
        public readonly reason: 'unauthorized' | 'key_not_found',
        public readonly keyId?: string
    ) {
        super(reason === 'unauthorized' ? 'Unauthorized' : 'key not found');
        this.name = 'AiAssistantMcpApprovalError';
    }
}
