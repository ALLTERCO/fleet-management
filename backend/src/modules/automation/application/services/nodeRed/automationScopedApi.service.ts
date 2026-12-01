import {
    SCOPED_AUTOMATION_CREATE_PARAMS_SCHEMA,
    SCOPED_AUTOMATION_LIST_PARAMS_SCHEMA,
    SCOPED_AUTOMATION_UPDATE_PARAMS_SCHEMA,
    type ScopedAutomationCreateParams,
    type ScopedAutomationListParams,
    type ScopedAutomationUpdateParams
} from '@contracts/scopedautomation';
import {
    ScopedAutomationDeleteParamsSchemaDto,
    ScopedAutomationIdParamsSchemaDto,
    ScopedAutomationRunParamsSchemaDto
} from '@contracts/scopedautomation.params.dto';
import {IdentityAccessPermissionsFacade} from '@modules/identity-access/public/facade/identityAccess.permissions.facade';
import {Injectable} from '@nestjs/common';
import {requireOrganizationId} from '@platform/rpc/scope';
import RpcError from '@platform/rpc/types/RpcError';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import {scopedAutomationRepository} from '../../../adapters/repositories/nodeRed/scopedAutomationRepository';
import {scopedAutomationPrincipal} from '../../utils/automationScopedAutomation.util';
import {ScopedAutomationService} from '../nodeRed/scopedAutomationService';

import type {Caller} from '@platform/rpc/Caller';

/** The scoped automations a caller may list, author, change, delete and run. */
@Injectable()
export class AutomationScopedApiService {
    constructor(
        private readonly scopedAutomationService: ScopedAutomationService,
        private readonly identityAccessPermissions: IdentityAccessPermissionsFacade
    ) {}

    async create(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<ScopedAutomationCreateParams>(
            rawParams,
            SCOPED_AUTOMATION_CREATE_PARAMS_SCHEMA
        );
        if (
            !(await this.identityAccessPermissions.canAuthorDeviceScopedAutomation(
                sender,
                params.deviceIds
            ))
        ) {
            throw RpcError.PermissionDenied(sender.isAuthenticated());
        }
        const tenantId = requireOrganizationId(sender);
        return await this.scopedAutomationService.create({
            id: params.idempotencyKey,
            definition: params,
            tenantId,
            sender
        });
    }

    async list(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<ScopedAutomationListParams>(
            rawParams ?? {},
            SCOPED_AUTOMATION_LIST_PARAMS_SCHEMA
        );
        const tenantId = requireOrganizationId(sender);
        const limit = params.limit ?? 50;
        const offset = params.offset ?? 0;
        const page = await scopedAutomationRepository.list(
            scopedAutomationPrincipal(sender, tenantId),
            limit,
            offset
        );
        return {
            ...page,
            limit,
            offset,
            has_more: offset + page.items.length < page.total
        };
    }

    async get(params: ScopedAutomationIdParamsSchemaDto, sender: Caller) {
        const tenantId = requireOrganizationId(sender);
        const found = await scopedAutomationRepository.get(
            params.id,
            scopedAutomationPrincipal(sender, tenantId)
        );
        if (!found) throw RpcError.NotFound('scoped automation', params.id);
        return found;
    }

    async update(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<ScopedAutomationUpdateParams>(
            rawParams,
            SCOPED_AUTOMATION_UPDATE_PARAMS_SCHEMA
        );
        if (
            !(await this.identityAccessPermissions.canAuthorDeviceScopedAutomation(
                sender,
                params.deviceIds
            ))
        ) {
            throw RpcError.PermissionDenied(sender.isAuthenticated());
        }
        return await this.scopedAutomationService.update({
            id: params.id,
            expectedRevision: params.expectedRevision,
            definition: params,
            tenantId: requireOrganizationId(sender),
            sender
        });
    }

    async delete(
        params: ScopedAutomationDeleteParamsSchemaDto,
        sender: Caller
    ) {
        await this.scopedAutomationService.delete({
            ...params,
            tenantId: requireOrganizationId(sender),
            sender
        });
        return {id: params.id, deleted: true};
    }

    async run(params: ScopedAutomationRunParamsSchemaDto, sender: Caller) {
        return await this.scopedAutomationService.run({
            ...params,
            tenantId: requireOrganizationId(sender)
        });
    }
}
