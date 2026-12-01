// Email assets plus OAuth consent start.

import * as PostgresProvider from '../../../../../../platform/database/PostgresProvider';
import {requireOrganizationId} from '../../../../../../platform/rpc/scope';
import RpcError from '../../../../../../platform/rpc/types/RpcError';
import {buildListResponse} from '../../../../../../platform/rpc/utils/listResponse';
import {validateOrThrow} from '../../../../../../platform/rpc/utils/validateOrThrow';
import {
    type EmailAsset,
    NOTIFICATION_EMAIL_ASSET_DELETE_PARAMS_SCHEMA,
    NOTIFICATION_EMAIL_ASSET_GET_PARAMS_SCHEMA,
    NOTIFICATION_EMAIL_ASSET_LIST_PARAMS_SCHEMA,
    NOTIFICATION_OAUTH_START_PARAMS_SCHEMA
} from '../../../../../../types/api/notification';
import {EMPTY_PARAMS_SCHEMA} from '../../../../../../types/api/upload';
import * as EmailAssets from '../../delivery/emailAssets';
import {startConsent} from '../../delivery/oauthConsent';
import {issueEmailAssetUploadTicket} from '../../ports/uploadTicket.slot';

import type {Caller} from '../../../../../../platform/rpc/Caller';

export async function emailAssetList(params: unknown, sender: Caller) {
    const p = validateOrThrow<{
        organizationId?: string;
        limit?: number;
        offset?: number;
    }>(params, NOTIFICATION_EMAIL_ASSET_LIST_PARAMS_SCHEMA);
    const orgId = requireOrganizationId(sender, p);
    const limit = p.limit ?? 200;
    const offset = p.offset ?? 0;
    const {items, total} = await EmailAssets.listAssets(orgId, limit, offset);
    return buildListResponse(
        items.map((a) => ({...a, organizationId: orgId})),
        total,
        limit,
        offset
    );
}

export async function emailAssetCreateUploadTicket(
    params: unknown,
    sender: Caller
) {
    validateOrThrow<Record<string, never>>(params ?? {}, EMPTY_PARAMS_SCHEMA);
    requireOrganizationId(sender, {});
    return issueEmailAssetUploadTicket(sender);
}

export async function emailAssetGet(
    params: unknown,
    sender: Caller
): Promise<EmailAsset> {
    const p = validateOrThrow<{organizationId?: string; id: number}>(
        params,
        NOTIFICATION_EMAIL_ASSET_GET_PARAMS_SCHEMA
    );
    const orgId = requireOrganizationId(sender, p);
    const md = await EmailAssets.getAssetMetadata(orgId, p.id);
    if (!md) throw RpcError.NotFound('email_asset', p.id);
    return {...md, organizationId: orgId};
}

export async function emailAssetDelete(
    params: unknown,
    sender: Caller
): Promise<{deleted: boolean}> {
    const p = validateOrThrow<{organizationId?: string; id: number}>(
        params,
        NOTIFICATION_EMAIL_ASSET_DELETE_PARAMS_SCHEMA
    );
    const orgId = requireOrganizationId(sender, p);
    const deleted = await EmailAssets.deleteAsset(orgId, p.id);
    return {deleted};
}

export async function oauthStart(params: unknown, sender: Caller) {
    const p = validateOrThrow<{
        organizationId?: string;
        channelId: number;
        provider: 'oauth2_google' | 'oauth2_microsoft';
        tenant?: string;
    }>(params, NOTIFICATION_OAUTH_START_PARAMS_SCHEMA);
    const orgId = requireOrganizationId(sender, p);
    // Read channel config to harvest auth.clientId; clientId is public config.
    const row = await PostgresProvider.callMethod(
        'notifications.fn_channel_get',
        {p_organization_id: orgId, p_id: p.channelId}
    );
    const channel = row?.rows?.[0] as
        | {provider?: string; config?: Record<string, unknown>}
        | undefined;
    if (!channel) {
        throw RpcError.NotFound('channel', p.channelId);
    }
    if (channel.provider !== 'email_smtp') {
        throw RpcError.InvalidParams('OAuth.Start: channel must be email_smtp');
    }
    const auth = channel.config?.auth as Record<string, unknown> | undefined;
    const clientId = typeof auth?.clientId === 'string' ? auth.clientId : '';
    if (!clientId) {
        throw RpcError.InvalidParams(
            'OAuth.Start: channel config is missing auth.clientId — save it first'
        );
    }
    return startConsent({
        organizationId: orgId,
        endpointId: p.channelId,
        provider: p.provider,
        clientId,
        tenant: p.tenant
    });
}
