/**
 * Sensor namespace — cross-device read of discrete device_sensor events
 * (door/window/motion/flood/smoke/button/...). Numeric sensor history stays
 * on Energy.Query (see model/energy/queryHandler.ts) since it already shares
 * that method's bucket/scale/domain shape; this component owns only the
 * append-only events side, which does not fit that shape.
 */

import {Injectable} from '@nestjs/common';

import {resolveDeviceIds} from '../../../../../platform/database/PostgresProvider';
import Component from '../../../../../platform/rpc/component/Component';
import {
    SENSOR_DESCRIBE,
    type SensorEventsResponse,
    type SensorQueryResponse
} from '../../../../../types/api/sensor';
import {
    SensorEventsParamsSchemaDto,
    SensorQueryParamsSchemaDto
} from '../../../../../types/api/sensor.params.dto';
import {
    defaultScopeSource,
    defaultSensorRowReader
} from '../ports/energySensorReads.slot';
import {handleSensorEvents} from '../sensor/eventsHandler';
import {handleSensorQuery} from '../sensor/queryHandler';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class SensorComponent extends Component {
    constructor() {
        super('sensor', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return SENSOR_DESCRIBE;
    }

    @Component.Expose('Query', {params: SensorQueryParamsSchemaDto})
    @Component.NoPermissions
    async getQuery(
        v: SensorQueryParamsSchemaDto,
        sender: Caller
    ): Promise<SensorQueryResponse> {
        const sensorRepo = defaultSensorRowReader;
        // Scope/permission resolution is shared with Energy.* via resolveScope,
        // which reads the default device lookups; the numeric read uses sensorRepo.
        return handleSensorQuery(v, sender, defaultScopeSource, sensorRepo);
    }

    @Component.Expose('Events', {params: SensorEventsParamsSchemaDto})
    @Component.NoPermissions
    async getEvents(
        v: SensorEventsParamsSchemaDto,
        sender: Caller
    ): Promise<SensorEventsResponse> {
        const repo = defaultSensorRowReader;
        return handleSensorEvents(v, sender, repo, resolveDeviceIds);
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }
}
