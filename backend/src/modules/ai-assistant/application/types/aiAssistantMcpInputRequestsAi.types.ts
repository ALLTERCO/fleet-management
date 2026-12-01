export interface RequestStatePayload {
    v: 1;
    /** Principal binding. */
    b: string;
    /** Digest of the tool name and arguments. */
    c: string;
    /** Digest of the prompt the human was shown. */
    p: string;
    /** Makes every state unique, so each is claimed on its own. */
    n: string;
    iat: number;
    exp: number;
}
