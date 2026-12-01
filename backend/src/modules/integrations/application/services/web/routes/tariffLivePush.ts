import {Injectable} from '@nestjs/common';
import {getLogger} from '@platform/shared/services/logging/logger';
import {httpRouteLimit} from '@platform/web/services/webRateLimit.service.js';
import {paramStr} from '@platform/web/utils/webParams.util.js';
import express from 'express';

import {hashIngressToken} from '../../../../../device-connection/application/services/deviceIngress/tokenHash.js';
import {LiveTariffRepository} from '../../../../../energy/adapters/repositories/liveTariffRepository.js';

/** The tariff live push router that WebRoutes mounts. */
interface TariffLivePushRouterSource {
    readonly router: express.Router;
}

/** Unauthenticated live tariff price push; WebRoutes mounts the router under /api. */
@Injectable()
export class TariffLivePushRoutes implements TariffLivePushRouterSource {
    public readonly router: express.Router;
    private readonly logger = getLogger('web');

    public constructor(
        private readonly liveTariffRepository: LiveTariffRepository
    ) {
        const router = express.Router();
        this.registerLivePush(router);
        this.router = router;
    }

    private registerLivePush(router: express.Router): void {
        // Unauthenticated: `:token` is the plaintext from Tariff.SetLiveSource; only its hash is stored.
        router.post(
            '/tariff/live/:token',
            httpRouteLimit({name: 'tariff-live-push', capacityPerMin: 120}),
            async (req, res) => {
                try {
                    const token = paramStr(req.params.token);
                    const hash = hashIngressToken(token);
                    const liveRepo = this.liveTariffRepository;
                    const tariffId = await liveRepo.tariffIdByPushToken(hash);
                    if (tariffId === null) {
                        res.status(404).json({error: 'token not found'});
                        return;
                    }

                    const price = (req.body as Record<string, unknown>)?.price;
                    if (typeof price !== 'number' || !Number.isFinite(price)) {
                        res.status(400).json({
                            error: 'price must be a finite number'
                        });
                        return;
                    }

                    const accepted = await liveRepo.appendPushedPrice({
                        tariffId,
                        tokenHash: hash,
                        tsSeconds: Math.floor(Date.now() / 1000),
                        price
                    });
                    if (!accepted) {
                        res.status(404).json({error: 'token not found'});
                        return;
                    }
                    res.json({price});
                } catch (err) {
                    this.logger.error('tariff live push failed', {err});
                    res.status(500).json({error: 'internal error'});
                }
            }
        );
    }
}
