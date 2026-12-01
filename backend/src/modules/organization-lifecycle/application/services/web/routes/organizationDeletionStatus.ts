import {IdentityAccessWebGuards} from '@modules/identity-access/public/guards/identityAccess.web.guards';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import RpcError from '@platform/rpc/types/RpcError';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {httpRouteLimit} from '@platform/web/services/webRateLimit.service';
import {paramStr} from '@platform/web/utils/webParams.util';
import express from 'express';

import {
    getDeletionReceipt,
    recoverDeletionReceipts
} from '../../organizationLifecycleRequests';

type ReceiptResponse = express.Response<
    unknown,
    {
        deletionReceiptIdentity: NonNullable<
            Awaited<
                ReturnType<
                    IdentityAccessWebGuards['authenticateDeletionReceiptToken']
                >
            >
        >;
    }
>;

/** The deletion receipt router that WebRoutes mounts under /api/organization/deletion. */
interface OrganizationDeletionStatusContract {
    readonly router: express.Router;
}

/** The public deletion receipt routes, authenticated by a deletion receipt token. */
@Injectable()
export class OrganizationDeletionStatus
    implements OrganizationDeletionStatusContract
{
    public readonly router: express.Router;
    private readonly requireDeletionReceiptIdentity = (
        req: express.Request,
        res: ReceiptResponse,
        next: express.NextFunction
    ): Promise<void> => this.verifyReceiptIdentity(req, res, next);

    public constructor(private readonly guards: IdentityAccessWebGuards) {
        const router = express.Router();
        router.use(
            httpRouteLimit({
                name: 'organization-deletion-receipt',
                capacityPerMin: tuning.http.rateLimitReportsDownloadPerMin
            })
        );
        router.get(
            '/:operationId',
            this.requireDeletionReceiptIdentity,
            (req, res: ReceiptResponse, next) =>
                this.readReceipt(req, res, next)
        );
        router.post(
            '/receipts',
            this.requireDeletionReceiptIdentity,
            (req, res: ReceiptResponse, next) =>
                this.recoverReceipts(req, res, next)
        );
        this.router = router;
    }

    private async readReceipt(
        req: express.Request,
        res: ReceiptResponse,
        next: express.NextFunction
    ): Promise<void> {
        try {
            const request = await getDeletionReceipt({
                ...res.locals.deletionReceiptIdentity,
                operationId: paramStr(req.params.operationId)
            });
            res.set('Cache-Control', 'no-store').json({request});
        } catch (error) {
            next(error);
        }
    }

    private async recoverReceipts(
        req: express.Request,
        res: ReceiptResponse,
        next: express.NextFunction
    ): Promise<void> {
        try {
            const input = validateOrThrow<{
                idempotencyKey: string;
                limit?: number;
                cursor?: string;
            }>(req.body, {
                type: 'object',
                required: ['idempotencyKey'],
                additionalProperties: false,
                properties: {
                    idempotencyKey: {
                        type: 'string',
                        minLength: 8,
                        maxLength: 128,
                        pattern: '^[A-Za-z0-9_-]+$'
                    },
                    limit: {type: 'integer', minimum: 1, maximum: 100},
                    cursor: {type: 'string', format: 'uuid'}
                }
            });
            res.set('Cache-Control', 'no-store').json(
                await recoverDeletionReceipts({
                    ...input,
                    ...res.locals.deletionReceiptIdentity
                })
            );
        } catch (error) {
            next(error);
        }
    }

    private async verifyReceiptIdentity(
        req: express.Request,
        res: ReceiptResponse,
        next: express.NextFunction
    ): Promise<void> {
        try {
            const token = this.guards.selectHttpAuthToken(req);
            const verified = token
                ? await this.guards.authenticateDeletionReceiptToken(token)
                : undefined;
            if (!verified) throw RpcError.Unauthorized();
            res.locals.deletionReceiptIdentity = verified;
            next();
        } catch (error) {
            next(error);
        }
    }
}
