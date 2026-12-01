import {Injectable} from '@nestjs/common';

import {ReconnectLimiter} from '../../../WaitingRoom/ReconnectLimiter';

import type {IpReconnectLimits} from '../../../../types/web/ws/handlers/deviceConnectionIpReconnectLimiterFactory.types';

/** What DeviceConnectionShellyIngressLimitsService builds its per-IP reconnect limiter with. */
interface IpReconnectLimiterBuilding {
    create(wanted: IpReconnectLimits): ReconnectLimiter;
}

/** Builds the ingress gate's per-IP reconnect limiter whenever its config changes. */
@Injectable()
export class IpReconnectLimiterFactory implements IpReconnectLimiterBuilding {
    public create(wanted: IpReconnectLimits): ReconnectLimiter {
        return new ReconnectLimiter({
            maxKeys: wanted.keyMax,
            windowMs: wanted.windowMs,
            maxPerWindow: wanted.maxPerWindow,
            blockMs: wanted.blockMs
        });
    }
}
