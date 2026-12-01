// devices' scope, report event and sensor reads for the reports module (TARGET 6.1): every method
// forwards to today's internal function; nothing is kept here.

import {Injectable} from '@nestjs/common';

import * as DeviceCollector from '../../application/services/DeviceCollector';
import * as EventDistributor from '../../application/services/EventDistributor';
import * as ScopeResolver from '../../application/services/scopeResolver';
import * as SensorEventsHandler from '../../application/services/sensor/eventsHandler';
import * as SensorQueryHandler from '../../application/services/sensor/queryHandler';
import * as NotDeletedSql from '../../application/utils/device/notDeletedSql';

/** What the reports module takes from devices: scope to device ids, report events, sensor reads and the not-deleted filter. */
@Injectable()
export class DevicesReportReadFacade {
    /** Forwards to DeviceCollector.getDevice. */
    public getDevice(...args: Parameters<typeof DeviceCollector.getDevice>) {
        return DeviceCollector.getDevice(...args);
    }

    /** Forwards to DeviceCollector.getAll. */
    public getAllDevices(...args: Parameters<typeof DeviceCollector.getAll>) {
        return DeviceCollector.getAll(...args);
    }

    /** Forwards to resolveScopeShellyIDs. */
    public resolveScopeShellyIDs(
        ...args: Parameters<typeof ScopeResolver.resolveScopeShellyIDs>
    ) {
        return ScopeResolver.resolveScopeShellyIDs(...args);
    }

    /** Forwards to resolveLocationShellyIDs. */
    public resolveLocationShellyIDs(
        ...args: Parameters<typeof ScopeResolver.resolveLocationShellyIDs>
    ) {
        return ScopeResolver.resolveLocationShellyIDs(...args);
    }

    /** Forwards to emitReportAnomaly. */
    public emitReportAnomaly(
        ...args: Parameters<typeof EventDistributor.emitReportAnomaly>
    ) {
        return EventDistributor.emitReportAnomaly(...args);
    }

    /** Forwards to emitReportProgress. */
    public emitReportProgress(
        ...args: Parameters<typeof EventDistributor.emitReportProgress>
    ) {
        return EventDistributor.emitReportProgress(...args);
    }

    /** Forwards to emitReportReady. */
    public emitReportReady(
        ...args: Parameters<typeof EventDistributor.emitReportReady>
    ) {
        return EventDistributor.emitReportReady(...args);
    }

    /** Forwards to notDeletedSql. */
    public notDeletedSql(
        ...args: Parameters<typeof NotDeletedSql.notDeletedSql>
    ) {
        return NotDeletedSql.notDeletedSql(...args);
    }

    /** Forwards to handleSensorEvents. */
    public handleSensorEvents(
        ...args: Parameters<typeof SensorEventsHandler.handleSensorEvents>
    ) {
        return SensorEventsHandler.handleSensorEvents(...args);
    }

    /** Forwards to handleSensorQuery. */
    public handleSensorQuery(
        ...args: Parameters<typeof SensorQueryHandler.handleSensorQuery>
    ) {
        return SensorQueryHandler.handleSensorQuery(...args);
    }
}
