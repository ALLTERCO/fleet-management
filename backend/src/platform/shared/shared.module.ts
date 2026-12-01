import {Global, Module} from '@nestjs/common';

import {PlatformConfigModule} from '../config/config.module';
import {RedisModule} from '../redis/redis.module';
import {SecretCrypto} from './secretCrypto';
import {RequestContext} from './services/context/requestContext';
import {FaultGuard} from './services/faultGuard';
import {FireAndForget} from './services/fireAndForget';
import {BootPhase} from './services/lifecycle/bootPhase';
import {LoggerFactory} from './services/logging/loggerFactory';
import {setFaultGuard} from './services/ports/faultGuard.slot';
import {setFireAndForget} from './services/ports/fireAndForget.slot';
import {SvgSanitizeHost} from './svgSanitizeHost';
import {LeaderPollWorker} from './workers/leaderPollWorker';

/** Logger, config, the request context and the boot-complete phase for every Nest module. */
@Global()
@Module({
    // Re-exported so a module or test built on SharedModule alone still gets AppConfig.
    imports: [RedisModule, PlatformConfigModule],
    providers: [
        LoggerFactory,
        BootPhase,
        LeaderPollWorker,
        RequestContext,
        SecretCrypto,
        SvgSanitizeHost,
        FaultGuard,
        FireAndForget,
        {
            provide: 'FIRE_AND_FORGET_SLOT',
            useFactory: (boundary: FireAndForget) => {
                setFireAndForget(boundary);
            },
            inject: [FireAndForget]
        },
        // Plain function files read the guard through the slot; Nest builds it before any boot step.
        {
            provide: 'FAULT_GUARD_SLOT',
            useFactory: (guard: FaultGuard) => {
                setFaultGuard(guard);
            },
            inject: [FaultGuard]
        }
    ],
    exports: [
        LoggerFactory,
        PlatformConfigModule,
        BootPhase,
        LeaderPollWorker,
        RequestContext,
        SecretCrypto,
        SvgSanitizeHost,
        FaultGuard,
        FireAndForget
    ]
})
export class SharedModule {}
