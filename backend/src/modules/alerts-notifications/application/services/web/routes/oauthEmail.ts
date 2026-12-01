// HTTP callback for in-app email OAuth2 consent. Mounted at
// /api/oauth/callback/email. No auth middleware — the provider redirect
// arrives unauthenticated; CSRF/replay guards live on the state token.

import {Injectable} from '@nestjs/common';
import express from 'express';

import {tuning} from '../../../../../../platform/config';
import {getLogger} from '../../../../../../platform/shared/services/logging/logger';
import {httpRouteLimit} from '../../../../../../platform/web/services/webRateLimit.service';
import {EndpointSecretStore} from '../../delivery/endpointSecretStore';
import {OauthConsent} from '../../delivery/oauthConsent';

function htmlAttrEscape(s: string): string {
    return s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// External script (CSP-clean). Values via data-* attrs.
function landingHtml(status: 'ok' | 'error', detail: string): string {
    return `<!doctype html><meta charset="utf-8"><title>OAuth ${htmlAttrEscape(status)}</title>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding:2rem;"
      data-oauth-status="${htmlAttrEscape(status)}"
      data-oauth-detail="${htmlAttrEscape(detail)}">
<h3 id="h"></h3><p id="p"></p>
<script src="/oauth-email-callback.js"></script>`;
}

/** What the web routes take from the email OAuth callback route: the router to mount. */
export interface OauthEmailContract {
    readonly router: express.Router;
}

/** Email OAuth consent callback; WebRoutes mounts the router under /api/oauth. */
@Injectable()
export class OauthEmail implements OauthEmailContract {
    public readonly router: express.Router;
    private readonly logger = getLogger('oauth-email');

    public constructor(
        private readonly consent: OauthConsent,
        private readonly secrets: EndpointSecretStore
    ) {
        const router = express.Router();
        router.get(
            '/callback/email',
            httpRouteLimit({
                name: 'oauth-email-callback',
                // Callback is one hit per operator consent — reuse the
                // light-traffic general-purpose bucket.
                capacityPerMin: tuning.http.rateLimitApiSwitchPerMin
            }),
            (req, res) => this.callback(req, res)
        );
        this.router = router;
    }

    private async callback(
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        const code = typeof req.query.code === 'string' ? req.query.code : '';
        const state =
            typeof req.query.state === 'string' ? req.query.state : '';
        const providerError =
            typeof req.query.error === 'string' ? req.query.error : '';
        if (providerError) {
            res.status(400)
                .type('html')
                .send(landingHtml('error', `provider: ${providerError}`));
            return;
        }
        if (!code || !state) {
            res.status(400)
                .type('html')
                .send(landingHtml('error', 'missing code or state'));
            return;
        }
        try {
            const result = await this.consent.handleCallback({
                code,
                state,
                hooks: {
                    readClientSecret: (_org, endpointId) =>
                        this.secrets.readClientSecret(endpointId),
                    writeRefreshToken: (_org, endpointId, token) =>
                        this.secrets.writeRefreshToken(endpointId, token)
                }
            });
            this.logger.info(
                'oauth consent ok org=%s channel=%d provider=%s',
                result.organizationId,
                result.channelId,
                result.provider
            );
            res.type('html').send(landingHtml('ok', 'refresh token stored'));
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this.logger.warn('oauth callback failed: %s', msg);
            res.status(400).type('html').send(landingHtml('error', msg));
        }
    }
}
