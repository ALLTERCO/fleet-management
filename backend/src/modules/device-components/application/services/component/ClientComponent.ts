// Client namespace — per-socket session controls. Currently exposes
// Client.SetSubscription, which narrows the live event feed for THIS socket
// only (no cross-tenant or cross-user effect).

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    buildFilterFromParams,
    ClientSubscriptionRegistry
} from '../../../../../platform/web/services/ws/webClientSubscriptionRegistry.service';
import {
    CLIENT_DESCRIBE,
    CLIENT_SET_SUBSCRIPTION_SCHEMA,
    type ClientSetSubscriptionParams
} from '../../../../../types/api/client';
import {identityAccess} from '../../../../identity-access/public/facade/identityAccess.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';
import type {ConnectionContext} from '../../../../../platform/web/services/ws/webConnectionContext.service';

@Injectable()
export default class ClientComponent extends Component<any> {
    constructor(private readonly subscriptions: ClientSubscriptionRegistry) {
        super('client', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return CLIENT_DESCRIBE;
    }

    // Authz: socket already passed CLOSE_AUTH_FAILED before reaching here.
    // Filter narrows this socket's own feed only — using ReadOnly so the
    // "Set" prefix doesn't trigger the viewer canWrite() block. No tenant
    // mutation happens here.
    @Component.NoAudit
    @Component.Expose('SetSubscription')
    @Component.CheckPermissions(identityAccess.canUseAuthenticatedRead)
    async setSubscription(
        params: unknown,
        _sender: unknown,
        ctx?: ConnectionContext
    ): Promise<{ok: true}> {
        if (!ctx) {
            // HTTP /rpc has no per-socket identity to attach a filter to.
            throw RpcError.InvalidRequest(
                'Client.SetSubscription requires a WebSocket session'
            );
        }
        const v = validateOrThrow<ClientSetSubscriptionParams>(
            params ?? {},
            CLIENT_SET_SUBSCRIPTION_SCHEMA
        );
        // Recheck after the validation await — socket may have closed.
        if (ctx.signal.aborted) {
            throw RpcError.InvalidRequest('socket closed during validation');
        }
        const isEmpty = !v.eventTypes?.length && !v.deviceIds?.length;
        if (isEmpty) {
            this.subscriptions.clearClientSubscription(ctx.socket);
        } else {
            this.subscriptions.setClientSubscription(
                ctx.socket,
                buildFilterFromParams(v)
            );
        }
        return {ok: true};
    }
}
