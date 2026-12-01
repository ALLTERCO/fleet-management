// The fm-webhook-in node's own rule, so an id it rejects never routes here.
const HOOK_ID = /^[A-Za-z0-9_-]{8,128}$/;

export function isValidHookId(hookId: string): boolean {
    return HOOK_ID.test(hookId);
}

export function searchOf(originalUrl: string): string {
    const index = originalUrl.indexOf('?');
    return index < 0 ? '' : originalUrl.slice(index);
}
