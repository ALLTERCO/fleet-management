import {AlertsNotificationsProviderReceiptsFacade} from '@modules/alerts-notifications/public/facade/alertsNotifications.providerReceipts.facade';
import {Injectable} from '@nestjs/common';
import {getLogger} from '@platform/shared/services/logging/logger';
import {httpRouteLimit} from '@platform/web/services/webRateLimit.service';
import express from 'express';

import {providerParam} from '../../../utils/integrationsProviderReceipts.util';

/** The provider receipts router that WebRoutes mounts. */
interface ProviderReceiptsRouterSource {
    readonly router: express.Router;
}

/** Delivery receipt callbacks from notification providers; WebRoutes mounts the router under /api/notifications. */
@Injectable()
export class ProviderReceiptsRoutes implements ProviderReceiptsRouterSource {
    public readonly router: express.Router;
    private readonly logger = getLogger('provider-receipts');

    public constructor(
        private readonly receipts: AlertsNotificationsProviderReceiptsFacade
    ) {
        const router = express.Router();
        this.registerReceipts(router);
        this.router = router;
    }

    private registerReceipts(router: express.Router): void {
        router.post(
            '/provider-receipts/:provider',
            httpRouteLimit({name: 'provider-receipts', capacityPerMin: 120}),
            async (req, res) => {
                try {
                    const provider = providerParam(req.params.provider);
                    const result =
                        await this.receipts.handleProviderReceiptCallback({
                            provider,
                            rawBody: (req as unknown as {rawBody?: Buffer})
                                .rawBody,
                            signatureHeader: req.header(
                                this.receipts.receiptSignatureHeaderName()
                            ),
                            payload: req.body
                        });
                    res.json(result);
                } catch (err) {
                    this.logger.warn(
                        'provider receipt rejected provider=%s: %s',
                        providerParam(req.params.provider),
                        err instanceof Error ? err.message : String(err)
                    );
                    res.status(400).json({
                        ok: false,
                        error: err instanceof Error ? err.message : String(err)
                    });
                }
            }
        );
    }
}
