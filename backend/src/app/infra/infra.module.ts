import {Module, type OnModuleInit} from '@nestjs/common';

import {DeviceConnectionModule} from '../../modules/device-connection/device-connection.module';
import {DeviceInfra} from './device.infra';
import {PostgresInfra} from './postgres.infra';
import {RedisInfra} from './redis.infra';

/** Postgres, Redis and devices as providers; devices seeds device-connection's retired set. No close hook: app's shutdown path closes them once, in its order. */
@Module({
    imports: [DeviceConnectionModule],
    providers: [PostgresInfra, RedisInfra, DeviceInfra],
    exports: [PostgresInfra, RedisInfra, DeviceInfra]
})
export class InfraModule implements OnModuleInit {
    public constructor(
        private readonly postgres: PostgresInfra,
        private readonly redis: RedisInfra
    ) {}

    // In the module hook, not the providers', so Redis connects after Postgres.
    public async onModuleInit(): Promise<void> {
        await this.postgres.connect();
        this.redis.connect();
    }
}
