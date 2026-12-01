// The web guards as a Nest module, so a web module outside AppModule can inject them; app layer, like the guards.
import {Module} from '@nestjs/common';
import {WebModule} from '@platform/web/web.module';

import {DevicePermissions} from '../../modules/identity-access/application/services/web/devicePermissions';
import {IdentityAccessWebGuards} from '../../modules/identity-access/public/guards/identityAccess.web.guards';

/** The one instance of the web guards and the device permission check they wrap. */
@Module({
    imports: [WebModule],
    providers: [DevicePermissions, IdentityAccessWebGuards],
    exports: [DevicePermissions, IdentityAccessWebGuards]
})
export class IdentityAccessWebModule {}
