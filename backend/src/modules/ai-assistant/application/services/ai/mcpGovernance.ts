// Governance policy from env, kept out of the tool core so it has one home

import {createHash} from 'node:crypto';

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {getLogger} from '@platform/shared/services/logging/logger';

import {McpError} from '../../types/aiAssistantMcp.error.js';
import {
    hasMcpAudience,
    mcpLevelFromAudience,
    UNCOUNTED_DEVICE_COMMAND
} from '../../utils/aiAssistantMcpGovernance.util';

import type {
    McpConfirmationClaim,
    McpConfirmationClaimOutcome
} from '@platform/redis/ports';
import type {
    DeviceCommandClass,
    DeviceCommandSlot,
    McpLevel
} from '../../types/aiAssistantMcpGovernance.types';

// tuning.mcp is hot-readable, so limits change without a process restart.
function budgetFor(kind: 'read' | 'write'): number {
    return kind === 'read' ? tuning.mcp.readsPerMin : tuning.mcp.writesPerMin;
}

/** Level of an MCP credential, else null (others refused); FM_MCP_READ_ONLY clamps to read */
export function mcpIssuedCredentialLevel(
    credential:
        | {
              credentialId?: string;
              credentialClientId?: string;
              credentialAudience?: string[];
          }
        | undefined
): McpLevel | null {
    if (!credential?.credentialId && !credential?.credentialClientId) {
        return null;
    }
    const level = mcpLevelFromAudience(credential.credentialAudience);
    // Decided here so tools/list, every write gate and confirm all follow it.
    return level && tuning.mcp.readOnly ? 'read' : level;
}

// Empty allowlist allows all; scoped keys bind the header to an mcp-client:<name> audience
export function clientAllowed(
    clientId: string | undefined,
    audience?: string[]
): boolean {
    const raw = tuning.mcp.allowedClients.trim();
    if (!raw) return true;
    const allowed = raw.split(',').map((c) => c.trim());
    if (typeof clientId !== 'string' || !allowed.includes(clientId)) {
        return false;
    }
    if (!hasMcpAudience(audience)) return true;
    return audience?.includes(`mcp-client:${clientId}`) ?? false;
}

// --- Per-user read/write rate budget (shared token bucket) ------------

/** Per-minute budget in the shared store; a store error lets the call through */
export async function consumeRateBudget(
    user: string,
    kind: 'read' | 'write'
): Promise<void> {
    const limit = budgetFor(kind);
    const {rateLimiter} = await redisServices();
    if (await rateLimiter.consume(`mcp:${kind}:${user}`, limit, limit / 60)) {
        return;
    }
    await recordMcpMetric((metrics) => metrics.recordMcpRateBudgetHit(kind));
    throw new McpError(
        'rate_limited',
        `MCP ${kind} rate budget exceeded (${limit}/min)`,
        {retryable: true}
    );
}

function deviceCommandCap(commandClass: DeviceCommandClass): number {
    return commandClass === 'read'
        ? tuning.mcp.deviceReadsInFlight
        : tuning.mcp.deviceWritesInFlight;
}

/** Shared across instances; a store error lets the command through, like the rate budget. */
export async function acquireDeviceCommandSlot(command: {
    organizationId: string | null;
    commandClass: DeviceCommandClass;
    method: string;
}): Promise<DeviceCommandSlot> {
    const cap = deviceCommandCap(command.commandClass);
    const {reservation} = await redisServices();
    const slot = await reservation.reserve(
        `mcp:device-commands:${command.organizationId ?? 'no-organization'}:${command.commandClass}`,
        cap,
        tuning.mcp.deviceCommandSlotTtlSec
    );
    if (slot.ok) return releasedOnce(slot.release);
    if (slot.reason === 'backend_error') return UNCOUNTED_DEVICE_COMMAND;
    throw new McpError(
        'rate_limited',
        `${cap} MCP device ${command.commandClass}s are already running for this organization; retry when one finishes`,
        {
            method: command.method,
            retryable: true,
            details: {
                limit: 'device_commands_in_flight',
                commandClass: command.commandClass,
                cap
            }
        }
    );
}

// A second release would free a slot another command holds.
function releasedOnce(release: () => Promise<void>): DeviceCommandSlot {
    let released = false;
    return {
        release: async () => {
            if (released) return;
            released = true;
            await release();
        }
    };
}

// --- Single-use confirmation tokens ------------------------------------

/** Single-use claims on confirmation tokens and signed request states. */
interface ConfirmationTokenClaims {
    claimToken(
        token: string,
        lifetime: {issuedAtMs: number; expiresAtMs: number}
    ): Promise<void>;
}

@Injectable()
export class McpGovernance implements ConfirmationTokenClaims {
    private readonly logger = getLogger('mcpGovernance');

    /** Claim held in the shared store until expiry; store unreachable means refuse */
    public async claimToken(
        token: string,
        lifetime: {issuedAtMs: number; expiresAtMs: number}
    ): Promise<void> {
        const outcome = await this.recordClaim({
            tokenDigest: createHash('sha256').update(token).digest('hex'),
            ...lifetime
        });
        if (outcome === 'already_used') {
            throw new McpError(
                'invalid_confirmation',
                'confirmationToken already used'
            );
        }
        if (outcome === 'predates_store') {
            throw new McpError(
                'invalid_confirmation',
                'confirmationToken was issued before the claim store restarted; prepare again'
            );
        }
    }

    private async recordClaim(
        claim: McpConfirmationClaim
    ): Promise<McpConfirmationClaimOutcome> {
        try {
            const {mcpConfirmationClaims} = await redisServices();
            return await mcpConfirmationClaims.claim(claim);
        } catch (error) {
            this.logger.warn(
                'confirmation claim store unavailable, refusing the token: %s',
                error instanceof Error ? error.message : String(error)
            );
            throw new McpError(
                'operation_unavailable',
                'confirmationToken could not be checked; try again',
                {retryable: true}
            );
        }
    }
}

// Loaded on first use so the docs-only stdio server never loads Redis and metrics
function redisServices(): Promise<
    typeof import('@platform/redis/services/redisServices.service.js')
> {
    return import(
        '../../../../../platform/redis/services/redisServices.service.js'
    );
}

/** Records an MCP metric, loading the metrics runtime on first use. */
export async function recordMcpMetric(
    record: (metrics: typeof import('./mcpMetrics.js')) => void
): Promise<void> {
    record(await import('./mcpMetrics.js'));
}
