// Who created and who last changed a saved action, and one audit row per write
// to the action registries. A flow's id and name come from headers the flow
// itself sets, so they are marked as claimed, never as verified.

import {
    ACTION_VARIABLES_META_REGISTRY,
    ACTION_VARIABLES_REGISTRY
} from '@contracts/registryNames';
import {Injectable} from '@nestjs/common';
import {Registry} from '@platform/rpc/services/Registry';
import {type ActionActor, readActor} from '@platform/rpc/types/actionActor';

import {AuditParamExtras} from '../utils/auditParamExtras.util';
import {logRpc} from './AuditLogger';
import {
    currentAutomationSource,
    isNodeRedServiceSender
} from './ports/nodeRedSender.slot';

import type {Caller} from '@platform/rpc/Caller';
import type {ActionProvenanceContract} from '../types/audit.interfaces';

function actorOf(sender: Caller): ActionActor {
    const user = sender.getUser();
    const at = new Date().toISOString();
    if (!isNodeRedServiceSender(sender)) {
        return {kind: 'person', id: user?.userId ?? user?.username ?? '', at};
    }
    const source = currentAutomationSource();
    return {
        kind: 'node-red',
        id: user?.username ?? '',
        at,
        ...(source?.flowId ? {flowId: source.flowId} : {}),
        ...(source?.flowName ? {flowName: source.flowName} : {}),
        ...(source?.flowId || source?.flowName
            ? {flowClaimed: true as const}
            : {})
    };
}

const ACTION_WRITE_AUDIT_METHOD = 'Action.Write';

const ACTION_REGISTRIES: ReadonlySet<string> = new Set([
    'actions',
    ACTION_VARIABLES_REGISTRY,
    ACTION_VARIABLES_META_REGISTRY
]);

function isActionRegistryName(registry: string): boolean {
    return ACTION_REGISTRIES.has(registry);
}

// A flow names itself, so any flow name or id in a run row is marked claimed.
function runActor(value: unknown): ActionActor | null {
    const actor = readActor(value);
    if (!actor) return null;
    return actor.kind === 'node-red' && (actor.flowId || actor.flowName)
        ? {...actor, flowClaimed: true}
        : actor;
}

/** Provenance for saved actions; the audit facade module provides it. */
@Injectable()
export class AuditActionProvenance implements ActionProvenanceContract {
    public constructor(
        private readonly extras: AuditParamExtras,
        private readonly registry: Registry
    ) {}

    public actionActor(sender: Caller): ActionActor {
        return actorOf(sender);
    }

    public isActionRegistry(registry: string): boolean {
        return isActionRegistryName(registry);
    }

    /** One audit row for a write to the saved-action or action-variable registries. */
    public auditActionWrite(
        sender: Caller,
        write: {
            registry: string;
            key: string;
            operation: 'create' | 'update' | 'delete';
            actionId?: string | number;
            name?: string;
        }
    ): void {
        const user = sender.getUser();
        logRpc({
            username: user?.username,
            actorUserId: user?.userId,
            method: ACTION_WRITE_AUDIT_METHOD,
            params: {...write, actor: actorOf(sender)},
            organizationId: sender.getOrganizationId()
        });
    }

    /**
     * Names, in the audit row of a device call, who created and last changed the
     * saved action it runs for. Audit only: an unknown id is recorded as unknown,
     * a lookup failure never stops the call.
     */
    public async noteActionRun(
        sender: Caller,
        callParams: unknown,
        actionId: string | undefined
    ): Promise<void> {
        if (!actionId) return;
        let found: {createdBy?: unknown; changedBy?: unknown} | undefined;
        try {
            const list = (await this.registry.getFromRegistry(
                'actions',
                'rpc',
                sender.getOrganizationId()
            )) as Array<{
                id: unknown;
                createdBy?: unknown;
                changedBy?: unknown;
            }>;
            found = Array.isArray(list)
                ? list.find((row) => String(row.id) === actionId)
                : undefined;
        } catch {
            found = undefined;
        }
        this.extras.addAuditExtras(callParams, {
            _actionRun: found
                ? {
                      actionId,
                      createdBy: runActor(found.createdBy),
                      changedBy: runActor(found.changedBy)
                  }
                : {actionId, known: false}
        });
    }
}
