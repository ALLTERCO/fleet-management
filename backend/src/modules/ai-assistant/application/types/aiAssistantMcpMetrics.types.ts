export type McpApprovalOutcome =
    | 'asked'
    | 'approved'
    | 'refused'
    | 'remembered';

// prompt = elicitation in the client; token = confirm-token preview; standing = a remembered yes.
export type McpApprovalChannel = 'prompt' | 'token' | 'standing';
