// The observability platform area's Nest module: what it provides and exports.
import {Global, Module} from '@nestjs/common';

import {ObservabilityBrowserResources} from './services/observabilityBrowserResources.service';
import {ObservabilityBuildTimings} from './services/observabilityBuildTimings.service';
import {ObservabilityConnectionMemory} from './services/observabilityConnectionMemory.service';
import {ObservabilityControl} from './services/observabilityControl.service';
import {ObservabilityDbPoolMetrics} from './services/observabilityDbPoolMetrics.service';
import {ObservabilityDbStats} from './services/observabilityDbStats.service';
import {ObservabilityEmSyncPushMetrics} from './services/observabilityEmSyncPushMetrics.service';
import {ObservabilityEventLog} from './services/observabilityEventLog.service';
import {ObservabilityEventLoopWindow} from './services/observabilityEventLoopWindow.service';
import {ObservabilityLevel} from './services/observabilityLevel.service';
import {ObservabilityMetricStore} from './services/observabilityMetricStore.service';
import {ObservabilityRecorder} from './services/observabilityRecorder.service';
import {ObservabilitySamplers} from './services/observabilitySamplers.service';
import {ObservabilityTimings} from './services/observabilityTimings.service';
import {ObservabilityTopology} from './services/observabilityTopology.service';
import {ObservabilityTracing} from './services/observabilityTracing.service';
import {ObservabilityUnregisteredMetrics} from './services/observabilityUnregisteredMetrics.service';
import {observabilityBrowserResources} from './services/ports/browserResources.slot';
import {observabilityBuildTimings} from './services/ports/buildTimings.slot';
import {observabilityConnectionMemory} from './services/ports/connectionMemory.slot';
import {observabilityControl} from './services/ports/control.slot';
import {observabilityDbPoolMetrics} from './services/ports/dbPoolMetrics.slot';
import {observabilityDbStats} from './services/ports/dbStats.slot';
import {observabilityEmSyncPushMetrics} from './services/ports/emSyncPushMetrics.slot';
import {observabilityEventLog} from './services/ports/eventLog.slot';
import {observabilityEventLoopWindow} from './services/ports/eventLoopWindow.slot';
import {observabilityLevel} from './services/ports/level.slot';
import {observabilityMetricStore} from './services/ports/metricStore.slot';
import {observabilitySamplers} from './services/ports/samplers.slot';
import {observabilityTimings} from './services/ports/timings.slot';
import {observabilityTopology} from './services/ports/topology.slot';
import {observabilityTracing} from './services/ports/tracing.slot';
import {observabilityUnregisteredMetrics} from './services/ports/unregisteredMetrics.slot';

/** Home for the metric, timing and sampler providers; global because every module reports into it. The client usage sampler stays app's (a product word, 6.10). */
@Global()
@Module({
    providers: [
        {provide: ObservabilitySamplers, useFactory: observabilitySamplers},
        {provide: ObservabilityLevel, useFactory: observabilityLevel},
        {
            provide: ObservabilityMetricStore,
            useFactory: observabilityMetricStore
        },
        {
            provide: ObservabilityBrowserResources,
            useFactory: observabilityBrowserResources
        },
        {
            provide: ObservabilityConnectionMemory,
            useFactory: observabilityConnectionMemory
        },
        {provide: ObservabilityEventLog, useFactory: observabilityEventLog},
        {provide: ObservabilityTracing, useFactory: observabilityTracing},
        {
            provide: ObservabilityEventLoopWindow,
            useFactory: observabilityEventLoopWindow
        },
        {provide: ObservabilityTimings, useFactory: observabilityTimings},
        {
            provide: ObservabilityBuildTimings,
            useFactory: observabilityBuildTimings
        },
        {
            provide: ObservabilityUnregisteredMetrics,
            useFactory: observabilityUnregisteredMetrics
        },
        {provide: ObservabilityTopology, useFactory: observabilityTopology},
        ObservabilityRecorder,
        {provide: ObservabilityControl, useFactory: observabilityControl},
        {provide: ObservabilityDbStats, useFactory: observabilityDbStats},
        {
            provide: ObservabilityDbPoolMetrics,
            useFactory: observabilityDbPoolMetrics
        },
        {
            provide: ObservabilityEmSyncPushMetrics,
            useFactory: observabilityEmSyncPushMetrics
        }
    ],
    exports: [
        ObservabilitySamplers,
        ObservabilityLevel,
        ObservabilityMetricStore,
        ObservabilityBrowserResources,
        ObservabilityConnectionMemory,
        ObservabilityEventLog,
        ObservabilityTracing,
        ObservabilityEventLoopWindow,
        ObservabilityTimings,
        ObservabilityBuildTimings,
        ObservabilityUnregisteredMetrics,
        ObservabilityTopology,
        ObservabilityRecorder,
        ObservabilityControl,
        ObservabilityDbStats,
        ObservabilityDbPoolMetrics,
        ObservabilityEmSyncPushMetrics
    ]
})
export class ObservabilityModule {}
