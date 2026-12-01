// kind.* — vendor catalog + per-org custom kinds. Reads merge both sources via
// the resolver; writes manage only this org's custom kinds.

import {Injectable} from '@nestjs/common';

import {incrementCounter} from '../../../../../platform/observability/Observability';
import Component from '../../../../../platform/rpc/component/Component';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    KIND_DELETE_PARAMS_SCHEMA,
    KIND_DESCRIBE,
    KIND_GET_PARAMS_SCHEMA,
    KIND_UPDATE_PARAMS_SCHEMA,
    type KindDeleteParams,
    type KindGetParams,
    type KindUpdateParams
} from '../../../../../types/api/kind';
import {
    KindCreateParamsSchemaDto,
    KindListParamsSchemaDto
} from '../../../../../types/api/kind.params.dto';
import {IdentityAccessFacade} from '../../../../identity-access/public/facade/identityAccess.facade';
import {
    countKindReferences,
    createCustomKind,
    deleteCustomKind,
    isDuplicateSlugError,
    updateCustomKind
} from '../../../adapters/repositories/kindRepository';
import {GROUP_KIND_CATALOG} from '../groupKindCatalog';
import {listKindsFor, resolveKind} from '../kindResolver';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

const VALID_CATEGORIES = new Set(GROUP_KIND_CATALOG.map((k) => k.category));

// Custom kinds reuse vendor categories so section gating stays predictable.
function assertVendorCategory(category: string): void {
    if (!VALID_CATEGORIES.has(category as never)) {
        throw RpcError.InvalidParams(
            `Unknown category '${category}' — custom kinds reuse vendor categories`
        );
    }
}

function requireOrg(sender: Caller): string {
    const orgId = sender.getOrganizationId();
    if (!orgId) throw RpcError.Unauthorized();
    return orgId;
}

// Turn a duplicate-slug DB error into a clean client error; re-throw the rest.
function rejectDuplicateSlug(err: unknown, slug: string): never {
    if (isDuplicateSlugError(err)) {
        throw RpcError.InvalidParams(
            `A kind with slug '${slug}' already exists`
        );
    }
    throw err;
}

// A kind is a tenant catalog entry, not a device: no scope selector names it.
const NOT_A_DEVICE_ID = (): undefined => undefined;

@Injectable()
export default class KindComponent extends Component {
    constructor(private readonly identityAccess: IdentityAccessFacade) {
        super('kind', {
            set_config_methods: false,
            auto_apply_config: false,
            viewer_visible: true
        });
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return KIND_DESCRIBE;
    }

    @Component.Expose('List', {params: KindListParamsSchemaDto})
    @Component.CrudPermission('devices', 'read')
    async list(p: KindListParamsSchemaDto, sender: Caller) {
        return {
            kinds: await listKindsFor(requireOrg(sender), p.appliesTo ?? 'both')
        };
    }

    @Component.Expose('Get')
    @Component.CrudPermission('devices', 'read', NOT_A_DEVICE_ID)
    async get(params: unknown, sender: Caller) {
        await this.identityAccess.requireTenantWideComponentPermission(
            sender,
            'devices',
            'read'
        );
        const p = validateOrThrow<KindGetParams>(
            params,
            KIND_GET_PARAMS_SCHEMA
        );
        const kind = await resolveKind(p.id, requireOrg(sender));
        if (!kind) throw RpcError.NotFound('Kind', p.id);
        return kind;
    }

    @Component.Expose('Create', {params: KindCreateParamsSchemaDto})
    @Component.CrudPermission('devices', 'update')
    async create(p: KindCreateParamsSchemaDto, sender: Caller) {
        assertVendorCategory(p.category);
        try {
            const created = await createCustomKind(requireOrg(sender), p.slug, {
                name: p.name,
                category: p.category,
                icon: p.icon ?? null,
                appliesTo: p.appliesTo
            });
            incrementCounter('fm_custom_kind_created');
            return created;
        } catch (err) {
            rejectDuplicateSlug(err, p.slug);
        }
    }

    @Component.Expose('Update')
    @Component.CrudPermission('devices', 'update', NOT_A_DEVICE_ID)
    async update(params: unknown, sender: Caller) {
        await this.identityAccess.requireTenantWideComponentPermission(
            sender,
            'devices',
            'update'
        );
        const p = validateOrThrow<KindUpdateParams>(
            params,
            KIND_UPDATE_PARAMS_SCHEMA
        );
        assertVendorCategory(p.category);
        const updated = await updateCustomKind(p.id, requireOrg(sender), {
            name: p.name,
            category: p.category,
            icon: p.icon ?? null,
            appliesTo: p.appliesTo
        });
        if (!updated) throw RpcError.NotFound('Kind', p.id);
        return updated;
    }

    @Component.Expose('Delete')
    @Component.CrudPermission('devices', 'update', NOT_A_DEVICE_ID)
    async delete(params: unknown, sender: Caller) {
        await this.identityAccess.requireTenantWideComponentPermission(
            sender,
            'devices',
            'update'
        );
        const p = validateOrThrow<KindDeleteParams>(
            params,
            KIND_DELETE_PARAMS_SCHEMA
        );
        const orgId = requireOrg(sender);
        const refs = await countKindReferences(p.id);
        if (refs > 0) {
            throw RpcError.OperationFailed(
                `delete kind ${p.id} — still referenced by ${refs} device(s) or group(s)`
            );
        }
        if (!(await deleteCustomKind(p.id, orgId))) {
            throw RpcError.NotFound('Kind', p.id);
        }
        return {deleted: true};
    }
}
