// The redis platform area's Nest module: what it provides and exports.
import {Module} from '@nestjs/common';

import {redisAdapterLog} from './services/ports/adapterLog.slot';
import {consentRecords} from './services/ports/consentRecords.slot';
import {consumerSetup} from './services/ports/consumerSetup.slot';
import {setIngestLanes} from './services/ports/ingestLanes.slot';
import {RedisModulePortsSlot} from './services/ports/redisModulePorts.slot';
import {setStreamHealth} from './services/ports/streamHealth.slot';
import {redisWaiting} from './services/ports/waiting.slot';
import {redisWriteCapacity} from './services/ports/writeCapacity.slot';
import {RedisAdapterLog} from './services/redisAdapterLog.service';
import {RedisConsentRecords} from './services/redisConsentRecords.service';
import {RedisConsumerSetup} from './services/redisConsumerSetup.service';
import {RedisIngestLanes} from './services/redisIngestLanes.service';
import {LeaderGate} from './services/redisLeaderGate.service';
import {RedisModulePorts} from './services/redisModulePorts.service';
import {NullCoordinationPorts} from './services/redisNullCoordination.service';
import {NullPortParts} from './services/redisNullParts.service';
import {NullUploadPorts} from './services/redisNullUploads.service';
import {NullPorts} from './services/redisPorts.null.service';
import {StreamConsumerLoop} from './services/redisStreamConsumerLoop.service';
import {
    StreamDrainer,
    streamDrainerParts
} from './services/redisStreamDrainer.service';
import {StreamHealthMonitor} from './services/redisStreamHealthMonitor.service';
import {RedisWaiting} from './services/redisWaiting.service';
import {RedisWriteCapacity} from './services/redisWriteCapacity.service';

/** Leader leases and the stream drainer for the modules that run background work. */
@Module({
    providers: [
        {provide: RedisWaiting, useFactory: redisWaiting},
        {provide: RedisWriteCapacity, useFactory: redisWriteCapacity},
        {provide: RedisConsumerSetup, useFactory: consumerSetup},
        {provide: RedisConsentRecords, useFactory: consentRecords},
        {provide: RedisAdapterLog, useFactory: redisAdapterLog},
        LeaderGate,
        StreamDrainer,
        ...streamDrainerParts(),
        StreamConsumerLoop,
        StreamHealthMonitor,
        // The metrics exporter reads the monitor through the slot; Nest builds it before any boot step.
        {
            provide: 'STREAM_HEALTH_SLOT',
            useFactory: (monitor: StreamHealthMonitor) => {
                setStreamHealth(monitor);
            },
            inject: [StreamHealthMonitor]
        },
        RedisIngestLanes,
        // Plain ingest functions read the lanes through the slot; Nest builds it before any boot step.
        {
            provide: 'INGEST_LANES_SLOT',
            useFactory: (lanes: RedisIngestLanes) => {
                setIngestLanes(lanes);
            },
            inject: [RedisIngestLanes]
        },
        RedisModulePorts,
        // Boot reads the module-owned Redis ports through the slot; Nest builds the registry before any boot step.
        {
            provide: 'REDIS_MODULE_PORTS_SLOT',
            useFactory: (ports: RedisModulePorts) => {
                RedisModulePortsSlot.setPorts(ports);
            },
            inject: [RedisModulePorts]
        },
        NullPortParts,
        NullUploadPorts,
        NullCoordinationPorts,
        NullPorts
    ],
    exports: [
        RedisWaiting,
        RedisWriteCapacity,
        LeaderGate,
        StreamDrainer,
        StreamConsumerLoop,
        StreamHealthMonitor,
        NullPortParts,
        NullPorts,
        RedisModulePorts
    ]
})
export class RedisModule {}
