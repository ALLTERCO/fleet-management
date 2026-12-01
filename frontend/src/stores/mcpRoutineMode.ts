import {defineStore} from 'pinia';
import {ref} from 'vue';

import {domainErrorKind, formatRpcError} from '@/helpers/domainErrors';

import * as ws from '../tools/websocket';

import type {
    McpRoutineModeAction,
    McpRoutineModeGetParams,
    McpRoutineModeSetParams,
    McpRoutineModeStatus
} from '@api/mcp_approval';

export type {McpRoutineModeAction, McpRoutineModeStatus};

export interface McpScopedKey {
    tokenId: string;
    userId: string;
    createdBy: string;
    purpose: string;
    audience: string[];
    revokedAt: string | null;
}

interface ScopedKeyPage {
    items: McpScopedKey[];
}

export const OAUTH_KEY_PREFIX = 'oauth-client';

export function oauthKeyId(clientId: string, userId: string): string {
    return `${OAUTH_KEY_PREFIX}:${clientId}:${userId}`;
}

// Per-key routine mode: reversible small AI writes run without a prompt for a
// limited time. Only people reach these methods; the server decides who may.
export const useMcpRoutineModeStore = defineStore('mcpRoutineMode', () => {
    const keys = ref<McpScopedKey[]>([]);
    const keysLoaded = ref(false);
    const keysError = ref('');
    const statuses = ref<Record<string, McpRoutineModeStatus>>({});
    const statusErrors = ref<Record<string, string>>({});
    const busyKeyId = ref<string | null>(null);
    // Newest key-list request wins when two overlap.
    let keysSeq = 0;

    function getRpc(params: McpRoutineModeGetParams) {
        return ws.sendRPC<McpRoutineModeStatus>(
            'FLEET_MANAGER',
            'mcp_approval.GetRoutineMode',
            params
        );
    }

    function setRpc(params: McpRoutineModeSetParams) {
        return ws.sendRPC<McpRoutineModeStatus>(
            'FLEET_MANAGER',
            'mcp_approval.SetRoutineMode',
            params
        );
    }

    async function fetchKeys(): Promise<void> {
        const seq = ++keysSeq;
        keysError.value = '';
        try {
            const page = await ws.sendRPC<ScopedKeyPage>(
                'FLEET_MANAGER',
                'User.ListScopedPATs',
                {}
            );
            if (seq !== keysSeq) return;
            keys.value = (page.items ?? []).filter(
                (key) =>
                    !key.revokedAt &&
                    (key.audience ?? []).some((a) => a.startsWith('mcp:'))
            );
        } catch (err) {
            if (seq !== keysSeq) return;
            keys.value = [];
            keysError.value = formatRpcError(err, 'Could not load AI keys');
        } finally {
            if (seq === keysSeq) keysLoaded.value = true;
        }
    }

    async function fetchStatus(keyId: string): Promise<void> {
        try {
            const status = await getRpc({keyId});
            statuses.value = {...statuses.value, [keyId]: status};
            clearStatusError(keyId);
        } catch (err) {
            setStatusError(
                keyId,
                formatRpcError(err, 'Could not load routine mode')
            );
        }
    }

    /** Stable code decides the text: a denied switch-on means an admin block. */
    async function change(
        keyId: string,
        action: McpRoutineModeAction,
        durationMin?: number
    ): Promise<boolean> {
        busyKeyId.value = keyId;
        clearStatusError(keyId);
        try {
            const status = await setRpc(
                durationMin === undefined
                    ? {keyId, action}
                    : {keyId, action, durationMin}
            );
            statuses.value = {...statuses.value, [keyId]: status};
            return true;
        } catch (err) {
            if (
                action === 'enable' &&
                domainErrorKind(err) === 'PermissionDenied'
            ) {
                await fetchStatus(keyId);
                setStatusError(
                    keyId,
                    'An admin has blocked routine mode for this key.'
                );
            } else {
                setStatusError(
                    keyId,
                    formatRpcError(err, 'Could not change routine mode')
                );
            }
            return false;
        } finally {
            busyKeyId.value = null;
        }
    }

    function setStatusError(keyId: string, message: string): void {
        statusErrors.value = {...statusErrors.value, [keyId]: message};
    }

    function clearStatusError(keyId: string): void {
        if (!(keyId in statusErrors.value)) return;
        const {[keyId]: _gone, ...rest} = statusErrors.value;
        statusErrors.value = rest;
    }

    return {
        keys,
        keysLoaded,
        keysError,
        statuses,
        statusErrors,
        busyKeyId,
        fetchKeys,
        fetchStatus,
        change
    };
});
