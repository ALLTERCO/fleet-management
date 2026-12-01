import {type MiddlewareConsumer, Module, type NestModule} from '@nestjs/common';
import {tuning} from '@platform/config';
import {httpRouteLimit} from '@platform/web/services/webRateLimit.service';
import {
    createUploadMulter,
    singleUpload
} from '@platform/web/utils/webUploadMiddleware.util';

import {FirmwareModule} from '../../../modules/firmware/firmware.module';
import {IdentityAccessWebGuards} from '../../../modules/identity-access/public/guards/identityAccess.web.guards';
import {PlacesDashboardsModule} from '../../../modules/places-dashboards/places-dashboards.module';
import {IdentityAccessWebModule} from '../identityAccessWeb.module';
import {FirmwareFileDownloadController} from './controllers/firmwareFileDownload.controller';
import {FirmwareUploadController} from './controllers/firmwareUpload.controller';

/** Firmware's two HTTP routes, in the web layer: they take the platform-admin guard from identity-access's web guards. */
@Module({
    imports: [FirmwareModule, PlacesDashboardsModule, IdentityAccessWebModule],
    controllers: [FirmwareFileDownloadController, FirmwareUploadController]
})
export class FirmwareWebModule implements NestModule {
    public constructor(private readonly guards: IdentityAccessWebGuards) {}

    // Express handlers in front of the two routes, run as before: same functions, errors through next().
    public configure(consumer: MiddlewareConsumer): void {
        // Unauthenticated on purpose: devices cannot present auth; the random token, this cap and no-store limit access.
        consumer
            .apply(
                httpRouteLimit({
                    name: 'firmware-file-download',
                    capacityPerMin: tuning.http.rateLimitFirmwareDownloadPerMin
                })
            )
            .forRoutes(FirmwareFileDownloadController);
        // Firmware library is instance-wide: provider support only.
        consumer
            .apply(
                this.guards.requiresPlatformAdmin,
                httpRouteLimit({
                    name: 'media-upload-firmware',
                    capacityPerMin: tuning.http.rateLimitFirmwareUploadPerMin
                }),
                singleUpload(createUploadMulter(64 * 1024 * 1024), 'firmware')
            )
            .forRoutes(FirmwareUploadController);
    }
}
