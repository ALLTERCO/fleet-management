// rpc-core's Nest providers: the registry the feature modules read and write,
// the global permission guard, audit interceptor and validation pipe, the
// pipeline Commander builds Nest controllers' handlers with, and discovery of
// the RPC controllers.
import {Module} from '@nestjs/common';
import {
    APP_GUARD,
    APP_INTERCEPTOR,
    APP_PIPE,
    DiscoveryModule
} from '@nestjs/core';

import {ComponentEvents} from './component/componentEvents';
import {Commander} from './services/Commander';
import {setCommander} from './services/ports/commander.slot';
import {setComponentEvents} from './services/ports/componentEvents.slot';
import {setContractPaths} from './services/ports/contractPaths.slot';
import {setOutcomeCounter} from './services/ports/outcomeCounter.slot';
import {Registry} from './services/Registry';
import {RpcCoreDiscovery} from './services/rpcCoreDiscovery.service';
import {RpcCoreHostFactory} from './services/rpcCoreHostFactory.service';
import {RpcCorePermissionEvaluator} from './services/rpcCorePermissionEvaluator.service';
import {RpcCoreRecordInterceptor} from './services/rpcCoreRecordInterceptor.service';
import {OutcomeCounter} from './services/rpcOutcomeCounter';
import {RpcPermissionGuard} from './services/rpcPermissionGuard';
import {RpcPipeline} from './services/rpcPipeline';
import {RpcValidationPipe} from './services/rpcValidationPipe';
import {ContractPaths} from './types/controlPlaneContract';

/**
 * The registry alone: the feature modules whose classes take it import this
 * small module, so a test of one of them does not boot the guard and pipe,
 * which ask the app's ports.
 */
@Module({
    providers: [Registry],
    exports: [Registry]
})
export class RegistryModule {}

/** The ports it asks come from the app's global ports module. */
@Module({
    imports: [RegistryModule, DiscoveryModule],
    providers: [
        RpcPipeline,
        RpcCorePermissionEvaluator,
        RpcCoreHostFactory,
        RpcCoreDiscovery,
        OutcomeCounter,
        {
            provide: 'OUTCOME_COUNTER_SLOT',
            useFactory: (counter: OutcomeCounter) => {
                setOutcomeCounter(counter);
            },
            inject: [OutcomeCounter]
        },
        ContractPaths,
        {
            provide: 'CONTRACT_PATHS_SLOT',
            useFactory: (paths: ContractPaths) => {
                setContractPaths(paths);
            },
            inject: [ContractPaths]
        },
        ComponentEvents,
        {
            provide: 'COMPONENT_EVENTS_SLOT',
            useFactory: (events: ComponentEvents) => {
                setComponentEvents(events);
            },
            inject: [ComponentEvents]
        },
        Commander,
        // Plain function files read Commander through the slot; Nest builds it before any boot step.
        {
            provide: 'COMMANDER_SLOT',
            useFactory: (commander: Commander) => {
                setCommander(commander);
            },
            inject: [Commander]
        },
        {provide: APP_GUARD, useClass: RpcPermissionGuard},
        {provide: APP_INTERCEPTOR, useClass: RpcCoreRecordInterceptor},
        {provide: APP_PIPE, useClass: RpcValidationPipe}
    ],
    exports: [
        RpcPipeline,
        RpcCoreDiscovery,
        Commander,
        ComponentEvents,
        RegistryModule
    ]
})
export class RpcCoreModule {}
