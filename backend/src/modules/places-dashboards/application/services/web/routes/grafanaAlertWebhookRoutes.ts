// Grafana alert webhook bridge. Bearer-authed, rate-limited, validated.

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {queryRows} from '@platform/database/PostgresProvider';
import {incrementCounter} from '@platform/observability/Observability';
import {getLogger} from '@platform/shared/services/logging/logger';
import express from 'express';

import {PLACES_METRIC} from '../../../types/placesDashboardsMetrics.types';
import {
    constantTimeEqual,
    createTokenBucketMap,
    parsePayload,
    toGrafanaAlertEvent
} from '../../../utils/placesDashboardsGrafanaAlertWebhook.util';
import {reportGrafanaAlert} from '../../ports/grafanaAlerts.slot';

import type {
    GrafanaAlert,
    RateLimiter
} from '../../../types/placesDashboardsGrafanaAlertWebhook.types';

interface WebhookRouterDeps {
    secret(): string;
    rateLimiter: RateLimiter;
    onAlert(orgId: string, alert: GrafanaAlert): void | Promise<void>;
    maxBodyBytes: number;
    // Input validation, not a tenant gate: drop URL orgIds that are not real orgs
    orgExists?(orgId: string): Promise<boolean>;
}

export function extractBearerSecret(req: express.Request): string {
    const auth = req.get('authorization');
    if (!auth) return '';
    const match = /^Bearer\s+(.+)$/i.exec(auth);
    return match?.[1] ?? '';
}

export function secretMatches(req: express.Request, secret: string): boolean {
    const presented = extractBearerSecret(req);
    if (!presented) return false;
    return constantTimeEqual(presented, secret);
}

/** Builds the Grafana alert webhook router: with given deps, or with the app's defaults. */
interface GrafanaAlertWebhookRouterBuilder {
    buildGrafanaAlertWebhookRouter(deps: WebhookRouterDeps): express.Router;
    buildDefaultRouter(): express.Router;
}

/** The Grafana alert webhook routes; WebRoutes mounts the default router only when Grafana is configured. */
@Injectable()
export class GrafanaAlertWebhookRoutes
    implements GrafanaAlertWebhookRouterBuilder
{
    private readonly logger = getLogger('grafana-alert-webhook');

    public buildGrafanaAlertWebhookRouter(
        deps: WebhookRouterDeps
    ): express.Router {
        const router = express.Router();
        router.post(
            '/alert-webhook/:orgId',
            express.json({limit: deps.maxBodyBytes}),
            this.makeHandler(deps)
        );
        return router;
    }

    public buildDefaultRouter(): express.Router {
        return this.buildGrafanaAlertWebhookRouter({
            secret: () => tuning.grafana.proxySecret,
            rateLimiter: createTokenBucketMap(
                tuning.grafana.webhookRateCapacity,
                tuning.grafana.webhookRateRefillPerSec
            ),
            onAlert: (orgId, alert) =>
                reportGrafanaAlert(orgId, toGrafanaAlertEvent(alert)),
            maxBodyBytes: tuning.grafana.webhookMaxBytes,
            orgExists: async (orgId) => {
                const rows = await queryRows(
                    'SELECT 1 FROM organization.profile WHERE id = $1 LIMIT 1',
                    [orgId]
                );
                return rows.length > 0;
            }
        });
    }

    private makeHandler(deps: WebhookRouterDeps) {
        return (req: express.Request, res: express.Response): Promise<void> =>
            this.handleAlertPost(deps, req, res);
    }

    private async handleAlertPost(
        deps: WebhookRouterDeps,
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        const secret = deps.secret();
        if (!secret) {
            incrementCounter(PLACES_METRIC.grafanaAlertWebhookUnconfigured);
            res.status(503).json({error: 'Grafana webhook not configured'});
            return;
        }
        if (!secretMatches(req, secret)) {
            incrementCounter(PLACES_METRIC.grafanaAlertWebhookRejected);
            res.status(403).json({error: 'Invalid webhook secret'});
            return;
        }
        const orgId = req.params.orgId;
        if (typeof orgId !== 'string' || !orgId) {
            res.status(400).json({error: 'Missing orgId'});
            return;
        }
        if (deps.orgExists && !(await deps.orgExists(orgId))) {
            incrementCounter(PLACES_METRIC.grafanaAlertWebhookUnknownOrg);
            res.status(404).json({error: 'Unknown organization'});
            return;
        }
        if (!deps.rateLimiter.consume(Date.now(), orgId)) {
            incrementCounter(PLACES_METRIC.grafanaAlertWebhookRateLimited);
            res.status(429).json({error: 'Too many alert webhooks'});
            return;
        }
        const alerts = parsePayload(req.body);
        incrementCounter(
            PLACES_METRIC.grafanaAlertWebhookReceived,
            alerts.length
        );
        await this.ingestAlerts(deps, orgId, alerts);
        res.status(204).end();
    }

    // Every alert is handed on; one failing does not stop the rest.
    private async ingestAlerts(
        deps: WebhookRouterDeps,
        orgId: string,
        alerts: GrafanaAlert[]
    ): Promise<void> {
        const results = await Promise.allSettled(
            alerts.map((alert) => deps.onAlert(orgId, alert))
        );
        for (const r of results) {
            if (r.status === 'rejected') {
                incrementCounter(PLACES_METRIC.grafanaAlertWebhookErrors);
                this.logger.error('grafana alert ingest failed: %s', r.reason);
            }
        }
    }
}
