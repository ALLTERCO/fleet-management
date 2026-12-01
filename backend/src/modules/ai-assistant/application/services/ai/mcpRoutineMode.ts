// Per-key routine auto mode: timed, UI-set, tier B reversible writes only (see allowsRoutineApproval).

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {getLogger} from '@platform/shared/services/logging/logger';

import {BLOCK_KEEP_MS} from '../../utils/aiAssistantMcpRoutineMode.util';

import type {
    McpRoutineModePort,
    McpRoutineModeRecord
} from '@platform/redis/ports';
import type {OperateCaller} from '../../types/ai/types.js';

interface RoutineModeStatus {
    enabled: boolean;
    blocked: boolean;
    startedAt?: string;
    expiresAt?: string;
    declines: number;
    maxDeclines: number;
    maxMinutes: number;
}

// Lazy: a static import loads the Redis runtime into the docs-only stdio server (fleetDocsMcpServer.test fails).
async function routineStore(): Promise<McpRoutineModePort> {
    return (
        await import(
            '../../../../../platform/redis/services/redisServices.service.js'
        )
    ).mcpRoutineMode;
}

function isOn(record: McpRoutineModeRecord | null, nowMs: number): boolean {
    return record !== null && !record.blocked && record.expiresAtMs > nowMs;
}

/** The longest a routine mode may be asked for. */
export function routineModeMaxMinutes(): number {
    return tuning.mcp.routineModeMaxMin;
}

/** Routine mode as the approval path sees it: is it on, and how a prompt ended. */
interface RoutineModeGate {
    routineModeActive(caller: OperateCaller, nowMs?: number): Promise<boolean>;
    noteRoutineApproval(caller: OperateCaller): Promise<void>;
    noteRoutineDecline(caller: OperateCaller): Promise<boolean>;
}

@Injectable()
export class McpRoutineMode implements RoutineModeGate {
    private readonly logger = getLogger('mcpRoutineMode');

    /** Is routine mode on for the key behind this call? */
    public async routineModeActive(
        caller: OperateCaller,
        nowMs = Date.now()
    ): Promise<boolean> {
        if (!caller.organizationId || !caller.credentialId) return false;
        try {
            const store = await routineStore();
            return isOn(
                await store.get(caller.organizationId, caller.credentialId),
                nowMs
            );
        } catch (error) {
            this.logger.warn(
                'routine mode store unreadable, asking the person: %s',
                error instanceof Error ? error.message : String(error)
            );
            return false;
        }
    }

    /** A prompt in routine mode was answered yes: the run of declines ends. */
    public async noteRoutineApproval(caller: OperateCaller) {
        if (!caller.organizationId || !caller.credentialId) return;
        try {
            await (await routineStore()).clearDeclines(
                caller.organizationId,
                caller.credentialId
            );
        } catch (error) {
            this.logger.warn(
                'routine mode decline reset failed: %s',
                String(error)
            );
        }
    }

    /** A prompt was declined. True while routine mode stays on. */
    public async noteRoutineDecline(caller: OperateCaller): Promise<boolean> {
        if (!caller.organizationId || !caller.credentialId) return false;
        try {
            return await (await routineStore()).noteDecline(
                caller.organizationId,
                caller.credentialId,
                tuning.mcp.routineModeMaxDeclines
            );
        } catch (error) {
            this.logger.warn(
                'routine mode decline count failed: %s',
                String(error)
            );
            return false;
        }
    }
}

export async function routineModeStatus(
    organizationId: string,
    credentialId: string,
    nowMs = Date.now()
): Promise<RoutineModeStatus> {
    const record = await (await routineStore()).get(
        organizationId,
        credentialId
    );
    const on = isOn(record, nowMs);
    return {
        enabled: on,
        blocked: record?.blocked === true,
        ...(on && record
            ? {
                  startedAt: new Date(record.startedAtMs).toISOString(),
                  expiresAt: new Date(record.expiresAtMs).toISOString()
              }
            : {}),
        declines: on && record ? record.declines : 0,
        maxDeclines: tuning.mcp.routineModeMaxDeclines,
        maxMinutes: tuning.mcp.routineModeMaxMin
    };
}

type RoutineModeChange =
    | {action: 'enable'; durationMin: number}
    | {action: 'disable'}
    | {action: 'block'}
    | {action: 'unblock'};

/** False when an admin block stopped an enable. */
export async function changeRoutineMode(
    key: {organizationId: string; credentialId: string; setBy: string},
    change: RoutineModeChange,
    nowMs = Date.now()
): Promise<boolean> {
    const store = await routineStore();
    const {organizationId, credentialId, setBy} = key;
    // Only an unblock removes an admin block; a disable leaves it in place.
    if (change.action === 'disable' || change.action === 'unblock') {
        await store.remove(
            organizationId,
            credentialId,
            change.action === 'unblock'
        );
        return true;
    }
    if (change.action === 'block') {
        return store.put(
            {
                organizationId,
                credentialId,
                setBy,
                startedAtMs: nowMs,
                expiresAtMs: nowMs,
                declines: 0,
                blocked: true
            },
            nowMs + BLOCK_KEEP_MS,
            true
        );
    }
    const expiresAtMs = nowMs + change.durationMin * 60_000;
    return store.put(
        {
            organizationId,
            credentialId,
            setBy,
            startedAtMs: nowMs,
            expiresAtMs,
            declines: 0,
            blocked: false
        },
        expiresAtMs,
        false
    );
}
