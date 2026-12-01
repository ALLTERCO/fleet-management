import {Injectable} from '@nestjs/common';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {getLogger} from '@platform/shared/services/logging/logger';
import createMdns from 'multicast-dns';

import {CONN_METRIC} from '../types/deviceConnectionMetrics.types';
import {DeviceIdentityRuntime} from './deviceIdentityRuntime';
import {IngressTrace} from './deviceIngress/ingressTrace';
import {connectionDevices} from './ports/devices.slot';
import {HttpTransport} from './transport/HttpTransport';

/** What Mdns offers its takers. */
interface MdnsContract extends Pick<Mdns, 'start' | 'stop' | 'started'> {}

@Injectable()
export class Mdns implements MdnsContract {
    private readonly logger = getLogger('local-scanner');

    private mdns: ReturnType<typeof createMdns> | undefined;

    constructor(
        private readonly identityRuntime: DeviceIdentityRuntime,
        private readonly ingressTrace: IngressTrace,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        this.observabilityRecorder.registerModule('mdns', {
            stats: () => ({
                running: this.mdns !== undefined ? 1 : 0
            }),
            topology: {
                role: 'source',
                cluster: 'ingest',
                zone: 'device_admission',
                downstreams: ['devices'],
                label: 'mDNS',
                description: 'Local-network device discovery',
                route: '/monitoring/services'
            }
        });
    }

    start() {
        if (this.mdns) {
            this.logger.warn('mdns already started, not starting again');
            return;
        }

        this.mdns = createMdns();
        this.logger.debug('created mdns object');
        this.mdns.on('response', async (response) => {
            const answers = response.answers ?? [];
            const additional = response.additionals ?? [];
            const allRecords = [...answers, ...additional];
            if (allRecords.length === 0) return;

            // Only _shelly._tcp responses: the official mDNS service type for all Shelly devices
            const hasShellyService =
                allRecords.some(
                    (r) =>
                        r.type === 'PTR' &&
                        typeof r.data === 'string' &&
                        r.data.includes('_shelly._tcp')
                ) ||
                allRecords.some(
                    (r) =>
                        typeof r.name === 'string' &&
                        r.name.includes('_shelly._tcp')
                );
            if (!hasShellyService) return;

            const nameRec = allRecords.find(
                (r): r is (typeof allRecords)[number] & {data: string} =>
                    r.type === 'A'
            );
            if (!nameRec) return;

            const shellyId = nameRec.name
                .replace(/\.local$/i, '')
                .toLowerCase();
            // Skip if already known
            if (
                connectionDevices.getDevice(shellyId) ||
                connectionDevices.getDevice(shellyId.toLowerCase())
            ) {
                return;
            }
            await this.registerDiscovered(shellyId, nameRec.data);
        });
    }

    private async registerDiscovered(shellyId: string, ip: string) {
        let ownershipLease = null;
        try {
            // mDNS is a separate door — the LAN discovery is this device's birth.
            this.ingressTrace.ingressConnect(shellyId);
            ownershipLease =
                await this.identityRuntime.claimDeviceRuntimeOwnership(
                    shellyId
                );
            if (!ownershipLease) {
                this.ingressTrace.ingressDropped(
                    shellyId,
                    'mdns_owned_by_peer'
                );
                return;
            }
            const transport = new HttpTransport(ip);
            const shellyDevice =
                await connectionDevices.createDeviceFromHttp(transport);
            this.identityRuntime.bindDeviceRuntimeOwnership(
                shellyDevice,
                ownershipLease
            );
            if (!connectionDevices.registerDevice(shellyDevice)) {
                await this.identityRuntime.releaseDeviceRuntimeOwnership(
                    ownershipLease
                );
                return;
            }
            this.observabilityRecorder.incrementCounter(
                CONN_METRIC.mdnsDiscovered
            );
            this.ingressTrace.ingressRegistered(
                shellyId,
                `mdns ${shellyDevice.shellyID}`
            );
        } catch (err) {
            if (ownershipLease) {
                await this.identityRuntime.releaseDeviceRuntimeOwnership(
                    ownershipLease
                );
            }
            this.ingressTrace.ingressDropped(shellyId, 'mdns_fetch_failed');
            this.logger.warn('Failed to register mDNS device at %s', ip, {
                err
            });
        }
    }

    stop() {
        if (this.mdns === undefined) {
            this.logger.warn('mdns not started, nothing to stop');
            return;
        }
        this.mdns.removeAllListeners();
        this.mdns.destroy();
        this.mdns = undefined;
    }

    started() {
        return this.mdns !== undefined;
    }
}
