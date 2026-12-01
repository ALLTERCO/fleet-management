// The config platform area's Nest module: what it provides and exports.
import {Global, Module} from '@nestjs/common';

import {AppConfig} from './services/configAppConfig.service';

/** The loaded configuration for every module; named apart from @nestjs/config's ConfigModule. */
@Global()
@Module({
    providers: [AppConfig],
    exports: [AppConfig]
})
export class PlatformConfigModule {}
