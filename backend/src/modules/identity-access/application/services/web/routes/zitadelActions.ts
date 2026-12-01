import {Injectable} from '@nestjs/common';
import express from 'express';

import {GrantRemovedHandler} from '../../zitadelActions/grantRemoved';
import {UserRemovedHandler} from '../../zitadelActions/userRemoved';

/** The Zitadel Action callbacks router that WebRoutes mounts. */
export interface ZitadelActionsRouterSource {
    readonly router: express.Router;
}

/** Zitadel Action callbacks; WebRoutes mounts the router under /api/zitadel/actions. */
@Injectable()
export class ZitadelActionsRoutes implements ZitadelActionsRouterSource {
    public readonly router: express.Router;

    public constructor(
        private readonly grantRemoved: GrantRemovedHandler,
        private readonly userRemoved: UserRemovedHandler
    ) {
        const router = express.Router();

        // Unconditional 200 — Zitadel target health-checks rely on this.
        router.get('/healthz', (_req, res) => {
            res.status(200).json({ok: true});
        });

        // Signed callbacks are persisted before acknowledgement. Do not put a shared
        // request-rate bucket in front of them: a bulk user cleanup must remain lossless.
        router.post('/user-removed', async (req, res) => {
            const outcome = await this.userRemoved.handleUserRemoved({
                headers: req.headers,
                rawBody: (req as unknown as {rawBody?: Buffer}).rawBody,
                ip: req.ip
            });
            res.status(outcome.status).json(outcome.body);
        });

        // Role change, removal, or account deactivate/lock: drops cached access at once.
        router.post('/grant-removed', async (req, res) => {
            const outcome = await this.grantRemoved.handleGrantRemoved({
                headers: req.headers,
                rawBody: (req as unknown as {rawBody?: Buffer}).rawBody,
                ip: req.ip
            });
            res.status(outcome.status).json(outcome.body);
        });

        this.router = router;
    }
}
