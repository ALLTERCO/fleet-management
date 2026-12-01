// Behind isLoggedIn: the spec lists every RPC incl. admin methods; `servers` is rewritten to the request host.

import * as fs from 'node:fs';
import * as path from 'node:path';

import {IdentityAccessWebGuards} from '@modules/identity-access/public/guards/identityAccess.web.guards';
import {Injectable} from '@nestjs/common';
import {configRc, tuning} from '@platform/config';
import {getLogger} from '@platform/shared/services/logging/logger';
import {httpRouteLimit} from '@platform/web/services/webRateLimit.service';
import {sendFileByName} from '@platform/web/utils/webSendFileByName.util';
import express from 'express';

import {SCALAR_CSP} from '../../../utils/integrationsApiDocs.util';

const docsRateLimit = httpRouteLimit({
    name: 'api-docs',
    capacityPerMin: tuning.http.rateLimitApiDocsPerMin
});

const REPO_ROOT = path.resolve(__dirname, '../../../../../../../..');
export const LLMS_TXT_PATH = path.join(REPO_ROOT, 'docs/generated/llms.txt');

interface EmbeddedAppDoc {
    feature: 'grafana' | 'node-red';
    [extra: string]: unknown;
}

interface OpenApiSpec {
    servers?: Array<{url: string; description?: string}>;
    [extra: string]: unknown;
}

// llms.txt entrypoint is public, unlike the other docs routes: GitHub copy byte for byte, no instance data.
export function serveLlmsTxt(_req: express.Request, res: express.Response) {
    if (!fs.existsSync(LLMS_TXT_PATH)) {
        res.status(404).json({error: 'llms.txt not generated yet'});
        return;
    }
    res.setHeader('Cache-Control', 'public, max-age=60');
    sendFileByName(res, LLMS_TXT_PATH);
}

export const llmsTxtRouter = express.Router();
llmsTxtRouter.get('/', docsRateLimit, serveLlmsTxt);

/** The api docs router that WebRoutes mounts. */
interface ApiDocsRouterSource {
    readonly router: express.Router;
}

/** Logged-in API reference; WebRoutes mounts the router under /api/docs. */
@Injectable()
export class ApiDocsRoutes implements ApiDocsRouterSource {
    private static readonly HTML_PATH = path.join(
        REPO_ROOT,
        'docs/generated/api.html'
    );

    private static readonly SPEC_PATH = path.join(
        REPO_ROOT,
        'docs/generated/api.openapi.json'
    );

    private static readonly EMBEDDED_APPS_PATH = path.join(
        REPO_ROOT,
        'docs/generated/embedded-apps-api.json'
    );

    public readonly router: express.Router;
    private readonly logger = getLogger('web');
    // Reload only on file mtime change — spec is multi-MB, no point re-parsing.
    private specCache: {spec: OpenApiSpec; mtimeMs: number} | null = null;

    public constructor(private readonly guards: IdentityAccessWebGuards) {
        const router = express.Router();
        this.registerSpec(router);
        this.registerHtml(router);
        this.registerEmbeddedApps(router);
        this.router = router;
    }

    private loadSpec(): OpenApiSpec | null {
        let stat: fs.Stats;
        try {
            stat = fs.statSync(ApiDocsRoutes.SPEC_PATH);
        } catch {
            return null;
        }
        if (this.specCache && this.specCache.mtimeMs === stat.mtimeMs) {
            return this.specCache.spec;
        }
        try {
            const spec = JSON.parse(
                fs.readFileSync(ApiDocsRoutes.SPEC_PATH, 'utf8')
            ) as OpenApiSpec;
            this.specCache = {spec, mtimeMs: stat.mtimeMs};
            return spec;
        } catch (err) {
            this.logger.error('Failed to parse api.openapi.json', {err});
            return null;
        }
    }

    private registerSpec(router: express.Router): void {
        router.get(
            '/openapi.json',
            this.guards.isLoggedInOrRedirect,
            docsRateLimit,
            (req, res) => {
                const spec = this.loadSpec();
                if (!spec) {
                    res.status(404).json({error: 'API spec not generated yet'});
                    return;
                }
                res.setHeader('Cache-Control', 'no-cache');
                // Spread so the cached object isn't mutated per request.
                res.json({
                    ...spec,
                    servers: ApiDocsRoutes.buildServersForRequest(req)
                });
            }
        );
    }

    private registerHtml(router: express.Router): void {
        router.get(
            '/',
            this.guards.isLoggedInOrRedirect,
            docsRateLimit,
            (_req, res) => {
                if (!fs.existsSync(ApiDocsRoutes.HTML_PATH)) {
                    res.status(404).json({error: 'API docs not built yet'});
                    return;
                }
                res.setHeader('Cache-Control', 'public, max-age=60');
                res.setHeader('Content-Security-Policy', SCALAR_CSP);
                sendFileByName(res, ApiDocsRoutes.HTML_PATH);
            }
        );
    }

    // Node-RED / Grafana proxy APIs — only the add-ons this deployment serves.
    private registerEmbeddedApps(router: express.Router): void {
        router.get(
            '/embedded-apps',
            this.guards.isLoggedInOrRedirect,
            docsRateLimit,
            (_req, res) => {
                let apps: EmbeddedAppDoc[];
                try {
                    const parsed = JSON.parse(
                        fs.readFileSync(
                            ApiDocsRoutes.EMBEDDED_APPS_PATH,
                            'utf8'
                        )
                    );
                    apps = Array.isArray(parsed) ? parsed : [];
                } catch {
                    res.status(404).json({
                        error: 'Embedded-apps docs not built yet'
                    });
                    return;
                }
                const on = ApiDocsRoutes.enabledEmbeddedFeatures();
                res.json(apps.filter((a) => on.has(a.feature)));
            }
        );
    }

    // Document only add-on APIs the deployment serves: /grafana and /node-red mount under the same flags.
    private static enabledEmbeddedFeatures(): Set<string> {
        const on = new Set<string>();
        if (configRc.graphs?.grafana) on.add('grafana');
        if (tuning.nodeRed.enabled) on.add('node-red');
        return on;
    }

    private static buildServersForRequest(
        req: express.Request
    ): Array<{url: string; description: string}> {
        const host = req.get('host') ?? 'localhost';
        const wsScheme = req.secure ? 'wss' : 'ws';
        return [
            {
                url: `${wsScheme}://${host}/`,
                description: `This deployment (${host})`
            }
        ];
    }
}
