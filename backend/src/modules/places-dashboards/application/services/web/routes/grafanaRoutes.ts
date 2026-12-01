import {Injectable} from '@nestjs/common';
import {configRc, tuning} from '@platform/config';
import {buildSender} from '@platform/web/utils/webSenderFromRequest.util';
import express from 'express';

import {canUseTenantAdmin} from '../../../../../identity-access/application/services/authz/evaluator/policies';
import {GrafanaProxyHandler} from './grafanaProxyHandler';

import type {Caller} from '@platform/rpc/Caller';
import type {user_t} from '@platform/rpc/types';
import type {
    GrafanaProxyUser,
    GrafanaRole
} from '../../../types/placesDashboardsGrafanaProxyHandler.types';

// Grafana's built-in role from the caller's Fleet rights, never a login role.
export function mapGrafanaRole(sender: Caller): GrafanaRole {
    if (canUseTenantAdmin(sender)) return 'Admin';
    return sender.canWrite() ? 'Editor' : 'Viewer';
}

/** The Grafana proxy router that WebRoutes mounts. */
interface GrafanaRouterSource {
    readonly router: express.Router;
}

/** The signed-in Grafana proxy; WebRoutes mounts the router under /grafana. */
@Injectable()
export class GrafanaRoutes implements GrafanaRouterSource {
    public readonly router: express.Router;
    private readonly grafanaUrl = configRc.graphs?.grafana?.endpoint;

    public constructor(private readonly proxyHandler: GrafanaProxyHandler) {
        const router = express.Router();
        // router.use matches the bare `/grafana/` root; Express 5 `/*splat` misses it.
        router.use(async (req, res) => {
            await this.proxyHandler.proxyGrafanaRequest(
                req,
                res,
                this.resolveUpstream(req.url),
                {
                    timeoutMs: tuning.grafana.proxyTimeoutMs,
                    maxBytes: tuning.grafana.proxyMaxBytes,
                    proxySecret: tuning.grafana.proxySecret || undefined,
                    user: GrafanaRoutes.toProxyUser(req.user)
                }
            );
        });
        this.router = router;
    }

    private resolveUpstream(reqUrl: string): string {
        const ms = '/grafana';
        if (!reqUrl.startsWith(ms)) return `${this.grafanaUrl}${reqUrl}`;
        return `${this.grafanaUrl}${reqUrl.slice(ms.length)}`;
    }

    private static toProxyUser(
        user: user_t | undefined
    ): GrafanaProxyUser | undefined {
        if (!user?.username) return undefined;
        return {
            username: user.username,
            organizationId: user.organizationId,
            role: mapGrafanaRole(buildSender(user))
        };
    }
}
