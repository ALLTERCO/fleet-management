import {ACTION_VARIABLES_REGISTRY} from '@contracts/registryNames';
import {VARIABLES_LIST_PARAMS} from '@contracts/variables';
import {
    VariablesDeleteParamsDto,
    VariablesGetParamsDto,
    VariablesSetParamsDto
} from '@contracts/variables.params.dto';
import {AuditFacade} from '@modules/audit/public/facade/audit.facade';
import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {Injectable} from '@nestjs/common';
import {requireOrganizationId} from '@platform/rpc/scope';
import {Registry} from '@platform/rpc/services/Registry';
import {buildListResponse} from '@platform/rpc/utils/listResponse';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import {
    authzAuditActor,
    readyAuthzAuditWriter
} from '../../../../identity-access/application/services/authz/audit/AuthzAuditWriter';
import {variableValuePreview} from '../../utils/automationVariables.util';

import type {Caller} from '@platform/rpc/Caller';

interface VariableEntry {
    key: string;
    value: string;
}

/** The action variables of an organization: list, get, set and delete. */
@Injectable()
export class AutomationVariablesService {
    constructor(
        private readonly audit: AuditFacade,
        private readonly registry: Registry,
        private readonly devicesEvents: DevicesEventsFacade
    ) {}

    // Variables can hold secrets/operational data — actions:read.
    async list(params: unknown, sender: Caller) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            VARIABLES_LIST_PARAMS
        );
        const raw = await this.registry.getAll(
            ACTION_VARIABLES_REGISTRY,
            requireOrganizationId(sender)
        );
        const items: VariableEntry[] = Object.entries(raw).map(
            ([key, value]) => ({key, value: String(value)})
        );
        return buildListResponse(items, items.length, items.length, 0);
    }

    async get(v: VariablesGetParamsDto, sender: Caller) {
        const value = await this.registry.getFromRegistry(
            ACTION_VARIABLES_REGISTRY,
            v.key,
            requireOrganizationId(sender)
        );
        return {key: v.key, value: value ?? null};
    }

    async set(
        v: VariablesSetParamsDto,
        sender: Caller
    ): Promise<VariableEntry> {
        const organizationId = requireOrganizationId(sender);
        await this.registry.addToRegistry(
            ACTION_VARIABLES_REGISTRY,
            v.key,
            v.value,
            organizationId
        );
        await readyAuthzAuditWriter().writeVariableEvent({
            tenantId: organizationId,
            actorId: authzAuditActor(sender.getUser?.()),
            operation: 'set',
            key: v.key,
            valuePreview: variableValuePreview(v.value)
        });
        this.audit.auditActionWrite(sender, {
            registry: ACTION_VARIABLES_REGISTRY,
            key: v.key,
            operation: 'update'
        });
        this.devicesEvents.emitVariablesChanged(v.key, 'set', organizationId);
        return {key: v.key, value: v.value};
    }

    async delete(
        v: VariablesDeleteParamsDto,
        sender: Caller
    ): Promise<{deleted: boolean}> {
        const organizationId = requireOrganizationId(sender);
        await this.registry.removeFromRegistry(
            ACTION_VARIABLES_REGISTRY,
            v.key,
            undefined,
            organizationId
        );
        await readyAuthzAuditWriter().writeVariableEvent({
            tenantId: organizationId,
            actorId: authzAuditActor(sender.getUser?.()),
            operation: 'delete',
            key: v.key
        });
        this.audit.auditActionWrite(sender, {
            registry: ACTION_VARIABLES_REGISTRY,
            key: v.key,
            operation: 'delete'
        });
        this.devicesEvents.emitVariablesChanged(
            v.key,
            'delete',
            organizationId
        );
        return {deleted: true};
    }
}
