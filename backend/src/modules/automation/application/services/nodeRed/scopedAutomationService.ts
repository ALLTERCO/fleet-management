import {randomBytes} from 'node:crypto';

import {IdentityAccessPermissionsFacade} from '@modules/identity-access/public/facade/identityAccess.permissions.facade';
import {Inject, Injectable} from '@nestjs/common';
import {exec} from '@platform/rpc/services/Commander';
import {DomainError} from '@platform/shared/errors/domainError';
import {getLogger} from '@platform/shared/services/logging/logger';
import {redactSecrets} from '@platform/shared/utils/secretRedaction';

import {
    restoreCurrentUserAuthority,
    snapshotJobAuthority
} from '../../../../organization/application/services/jobs/control';
import {scopedAutomationInvocationRepository} from '../../../adapters/repositories/nodeRed/scopedAutomationInvocationRepository';
import {scopedAutomationRepository} from '../../../adapters/repositories/nodeRed/scopedAutomationRepository';
import {type FlowRecord} from '../../types/automationNodeDefinitions.types';
import {
    hashScopedAutomationToken,
    SCOPED_AUTOMATION_SERVICE_DEPS,
    scopedAutomationPrincipal
} from '../../utils/automationScopedAutomation.util';
import {
    normalizeScopedDefinition,
    removeCompiledFlow,
    replaceCompiledFlow,
    scopedAutomationFlowId
} from '../../utils/automationScopedAutomationCompiler.util';
import {
    deployNodeRedFlows,
    fetchNodeRedFlows,
    NodeRedRequestError
} from './nodeRedFlowClient';
import {compileScopedAutomation} from './scopedAutomationCompiler';

import type {
    ScopedAutomationDefinition,
    ScopedAutomationRecord
} from '@contracts/scopedautomation';
import type {Caller} from '@platform/rpc/Caller';
import type {ScopedAutomationInvocationResult} from '../../types/automationScopedAutomationInvocationRepository.types';
import type {
    ScopedAutomationExecution,
    ScopedAutomationPrincipal
} from '../../types/automationScopedAutomationRepository.types';

type Repository = typeof scopedAutomationRepository;

interface ScopedAutomationServiceDeps {
    repository: Repository;
    invocations: typeof scopedAutomationInvocationRepository;
    fetchFlows(): Promise<{rev: string; flows: FlowRecord[]}>;
    deployFlows(
        revision: string,
        flows: readonly FlowRecord[]
    ): Promise<string>;
    restoreAuthority: typeof restoreCurrentUserAuthority;
    execute(sender: Caller, method: string, params: unknown): Promise<unknown>;
    makeToken(): string;
}

export const defaultDeps: ScopedAutomationServiceDeps = {
    repository: scopedAutomationRepository,
    invocations: scopedAutomationInvocationRepository,
    fetchFlows: fetchNodeRedFlows,
    deployFlows: deployNodeRedFlows,
    restoreAuthority: restoreCurrentUserAuthority,
    execute: exec,
    makeToken: () => randomBytes(32).toString('base64url')
};

/** What the scoped automation RPC component calls. */
interface ScopedAutomationOperations {
    create(input: {
        id: string;
        definition: ScopedAutomationDefinition;
        tenantId: string;
        sender: Caller;
    }): Promise<ScopedAutomationRecord>;
    update(input: {
        id: string;
        expectedRevision: number;
        definition: ScopedAutomationDefinition;
        tenantId: string;
        sender: Caller;
    }): Promise<ScopedAutomationRecord>;
    delete(input: {
        id: string;
        expectedRevision: number;
        tenantId: string;
        sender: Caller;
    }): Promise<void>;
    run(input: {
        id: string;
        tenantId: string;
        executionToken: string;
        invocationId?: string;
    }): Promise<ScopedAutomationInvocationResult>;
}

@Injectable()
export class ScopedAutomationService implements ScopedAutomationOperations {
    private readonly logger = getLogger('scoped-automation');

    constructor(
        @Inject(SCOPED_AUTOMATION_SERVICE_DEPS)
        private readonly deps: ScopedAutomationServiceDeps,
        private readonly identityAccessPermissions: IdentityAccessPermissionsFacade
    ) {}

    async create(input: {
        id: string;
        definition: ScopedAutomationDefinition;
        tenantId: string;
        sender: Caller;
    }): Promise<ScopedAutomationRecord> {
        const definition = normalizeScopedDefinition(input.definition);
        const token = this.deps.makeToken();
        const principal = scopedAutomationPrincipal(
            input.sender,
            input.tenantId
        );
        const authority = snapshotJobAuthority(
            input.sender,
            input.tenantId,
            'execute'
        );
        const draft = await this.deps.repository.createDraft({
            id: input.id,
            definition,
            tokenHash: hashScopedAutomationToken(token),
            authority,
            principal
        });
        const compiled = compileScopedAutomation(draft, token);
        await this.#deploy((flows) =>
            replaceCompiledFlow(
                flows,
                draft.flowId ?? compiled.flowId,
                compiled
            )
        ).catch((error: unknown) =>
            this.#failNewDraft({draft, principal, error})
        );
        return await this.deps.repository.activate({
            id: draft.id,
            expectedRevision: draft.revision,
            flowId: compiled.flowId,
            principal
        });
    }

    async update(input: {
        id: string;
        expectedRevision: number;
        definition: ScopedAutomationDefinition;
        tenantId: string;
        sender: Caller;
    }): Promise<ScopedAutomationRecord> {
        const definition = normalizeScopedDefinition(input.definition);
        const token = this.deps.makeToken();
        const principal = scopedAutomationPrincipal(
            input.sender,
            input.tenantId
        );
        const draft = await this.deps.repository.disableForChange({
            id: input.id,
            expectedRevision: input.expectedRevision,
            principal,
            definition,
            tokenHash: hashScopedAutomationToken(token),
            authority: snapshotJobAuthority(
                input.sender,
                input.tenantId,
                'execute'
            )
        });
        const compiled = compileScopedAutomation(draft, token);
        // A failed update leaves the automation switched off, never half on.
        await this.#deploy((flows) =>
            replaceCompiledFlow(flows, draft.flowId, compiled)
        ).catch((error: unknown) => {
            throw ScopedAutomationService.deployFailure(error);
        });
        return await this.deps.repository.activate({
            id: draft.id,
            expectedRevision: draft.revision,
            flowId: compiled.flowId,
            principal
        });
    }

    async delete(input: {
        id: string;
        expectedRevision: number;
        tenantId: string;
        sender: Caller;
    }): Promise<void> {
        const principal = scopedAutomationPrincipal(
            input.sender,
            input.tenantId
        );
        const draft = await this.deps.repository.disableForChange({
            id: input.id,
            expectedRevision: input.expectedRevision,
            principal
        });
        const current = await this.deps.fetchFlows();
        await this.deps.deployFlows(
            current.rev,
            removeCompiledFlow(
                current.flows,
                draft.flowId ?? scopedAutomationFlowId(draft.id),
                draft.id
            )
        );
        await this.deps.repository.remove({
            id: input.id,
            expectedRevision: draft.revision,
            principal
        });
    }

    async #deploy(
        change: (flows: FlowRecord[]) => readonly FlowRecord[]
    ): Promise<void> {
        const current = await this.deps.fetchFlows();
        await this.deps.deployFlows(current.rev, change(current.flows));
    }

    // A draft that never reached Node-RED is removed, then the deploy error is the one the caller sees.
    async #failNewDraft(input: {
        draft: ScopedAutomationRecord;
        principal: ScopedAutomationPrincipal;
        error: unknown;
    }): Promise<never> {
        await this.#discardDraft(input);
        throw ScopedAutomationService.deployFailure(input.error);
    }

    // Best effort: the deploy error is the one the caller needs to see.
    async #discardDraft(input: {
        draft: ScopedAutomationRecord;
        principal: ScopedAutomationPrincipal;
    }): Promise<void> {
        await this.deps.repository
            .remove({
                id: input.draft.id,
                expectedRevision: input.draft.revision,
                principal: input.principal
            })
            .catch((error: unknown) => {
                this.logger.warn(
                    'Could not remove scoped automation draft %s after a failed deploy',
                    input.draft.id,
                    {err: error}
                );
            });
    }

    // A failed lookup counts as a denial so the receipt settles, never wedges.
    async #currentAuthority(
        automation: ScopedAutomationExecution,
        deviceIds: readonly string[]
    ): Promise<Caller | null> {
        try {
            const sender = await this.deps.restoreAuthority(
                automation.authority
            );
            return sender &&
                (await this.identityAccessPermissions.canAuthorDeviceScopedAutomation(
                    sender,
                    deviceIds
                ))
                ? sender
                : null;
        } catch (error) {
            this.logger.warn(
                'Could not check the authority of scoped automation %s',
                automation.id,
                {err: error}
            );
            return null;
        }
    }

    async run(input: {
        id: string;
        tenantId: string;
        executionToken: string;
        invocationId?: string;
    }): Promise<ScopedAutomationInvocationResult> {
        const {id, tenantId} = input;
        const receipt = {
            id,
            tenantId,
            tokenHash: hashScopedAutomationToken(input.executionToken),
            invocationId: input.invocationId ?? 'legacy'
        };
        const claim = await this.deps.invocations.claim(receipt);
        if (claim.status === 'not_found') {
            throw DomainError.notFound('scoped automation', id);
        }
        if (claim.status === 'busy') {
            throw new DomainError('ResourceConflict', {
                message:
                    'automation execution is running or its outcome is unknown'
            });
        }
        const {automation} = claim;
        if (claim.status !== 'claimed') {
            const sender = await this.#currentAuthority(
                automation,
                automation.deviceIds
            );
            if (!sender || claim.status === 'denied') {
                throw new DomainError('PermissionDenied');
            }
            return claim.result;
        }
        const deviceResults: Array<{deviceId: string; result: unknown}> = [];
        for (const deviceId of automation.deviceIds) {
            const sender = await this.#currentAuthority(automation, [deviceId]);
            if (!sender) {
                if (deviceResults.length === 0) {
                    await this.deps.invocations.finish({
                        ...receipt,
                        result: {id, deviceResults},
                        denied: true
                    });
                }
                throw new DomainError('PermissionDenied');
            }
            deviceResults.push({
                deviceId,
                result: redactSecrets(
                    await this.deps.execute(sender, 'Device.Call', {
                        shellyID: deviceId,
                        method: automation.method,
                        params: automation.params ?? {}
                    })
                )
            });
        }
        const result = {id, deviceResults};
        if (!(await this.deps.invocations.finish({...receipt, result}))) {
            throw new DomainError('ResourceConflict', {
                message: 'automation execution could not be settled'
            });
        }
        return result;
    }

    // A 409 means someone deployed in between; the caller should read and retry.
    private static deployFailure(error: unknown): unknown {
        if (error instanceof NodeRedRequestError && error.status === 409) {
            return new DomainError('ResourceConflict', {
                message: 'Node-RED flows changed during deployment; try again'
            });
        }
        return error;
    }
}
