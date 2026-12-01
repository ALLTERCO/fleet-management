import {Injectable} from '@nestjs/common';
import {incrementCounter} from '@platform/observability/services/counters';
import {getLogger} from '@platform/shared/services/logging/logger';
import createMdns from 'multicast-dns';

import {
    composeFinalHits,
    parseGen,
    txtMap
} from '../../utils/deviceConnectionScanLan.util';
import {CrossReference} from './crossReference';
import {deviceHostFromInput} from './deviceHostGuard';
import {fetchDeviceInfoOrUnavailable} from './probeHost';

import type {
    MdnsRecord,
    ScanLanHit
} from '../../types/deviceConnectionScanLan.types';
import type {
    CrossReferenceResult,
    RawHit
} from '../../types/discovery/deviceConnectionCrossReference.types';
import type {DeviceHostTarget} from '../../types/discovery/deviceConnectionDeviceHostGuard.types';

const MDNS_HOST_REJECTED_COUNTER = 'discovery_mdns_host_rejected';

interface ScanLanResult {
    hits: ScanLanHit[];
    scannedAt: string;
    durationMs: number;
    warnings: string[];
}

const SHELLY_SERVICE = '_shelly._tcp.local';
const HTTP_SERVICE = '_http._tcp.local';

// Soft-fail wrapper around probeHost: null on error so one slow host doesn't sink the scan.
async function fetchInfoForUnclassified(
    target: DeviceHostTarget,
    timeoutMs: number
): Promise<{id: string; gen: number; model: string; mac: string} | null> {
    try {
        const info = await fetchDeviceInfoOrUnavailable(target, timeoutMs);
        if (!info.id || !info.gen) return null;
        return {
            id: info.id,
            gen: info.gen,
            model: info.model ?? '',
            mac: info.mac ?? ''
        };
    } catch {
        return null;
    }
}

interface ScanLanInput {
    orgId: string;
    timeoutMs?: number;
}

/** What ScanLan offers its takers. */
interface ScanLanContract extends Pick<ScanLan, 'vetMdnsHost' | 'scanLan'> {}

@Injectable()
export class ScanLan implements ScanLanContract {
    private readonly logger = getLogger('discovery-scan');

    public constructor(private readonly crossReference: CrossReference) {}

    // mDNS IP is attacker-controllable: must pass the SSRF guard, null on rejection
    async vetMdnsHost(ip: string): Promise<DeviceHostTarget | null> {
        try {
            return await deviceHostFromInput(ip);
        } catch (err) {
            incrementCounter(MDNS_HOST_REJECTED_COUNTER);
            this.logger.warn('mDNS host %s rejected by SSRF guard', ip, {err});
            return null;
        }
    }

    async scanLan(input: ScanLanInput): Promise<ScanLanResult> {
        const {orgId, timeoutMs = 5_000} = input;
        const start = Date.now();
        const budget = Math.min(Math.max(timeoutMs, 500), 15_000);
        const warnings: string[] = [];
        const rawByShellyId = new Map<string, RawHit>();

        const mdns = createMdns();
        try {
            mdns.on(
                'response',
                (response: {
                    answers?: MdnsRecord[];
                    additionals?: MdnsRecord[];
                }) => {
                    const all = [
                        ...(response.answers ?? []),
                        ...(response.additionals ?? [])
                    ];
                    const isShelly = all.some(
                        (r) =>
                            (r.type === 'PTR' &&
                                typeof r.data === 'string' &&
                                r.data.includes(SHELLY_SERVICE)) ||
                            (typeof r.name === 'string' &&
                                r.name.includes(SHELLY_SERVICE))
                    );
                    if (!isShelly) return;
                    const aRec = all.find((r) => r.type === 'A');
                    if (!aRec || typeof aRec.name !== 'string') return;
                    const shellyId = aRec.name.replace('.local', '');
                    const ip = String(aRec.data ?? '');
                    if (!ip) return;
                    const txt = txtMap(all);
                    const gen = parseGen(txt.gen);
                    if (gen === null) {
                        rawByShellyId.set(shellyId, {
                            shellyId,
                            ip,
                            model: txt.model ?? '',
                            gen: 2,
                            mac: txt.mac ?? ''
                        });
                        return;
                    }
                    rawByShellyId.set(shellyId, {
                        shellyId,
                        ip,
                        gen,
                        model: txt.model ?? '',
                        mac: txt.mac ?? ''
                    });
                }
            );

            mdns.query([
                {name: SHELLY_SERVICE, type: 'PTR'},
                {name: HTTP_SERVICE, type: 'PTR'}
            ]);

            await new Promise((resolve) => setTimeout(resolve, budget));
        } finally {
            mdns.removeAllListeners();
            mdns.destroy();
        }

        // Cap per-host enrich budget so a slow device can't blow the SLA.
        const enrichTimeout = Math.min(1_500, Math.max(500, budget / 3));
        const hits: RawHit[] = [];
        for (const raw of rawByShellyId.values()) {
            if (raw.model && raw.mac) {
                hits.push(raw);
                continue;
            }
            const target = await this.vetMdnsHost(raw.ip);
            if (!target) {
                warnings.push(`host rejected for ${raw.shellyId}`);
                continue;
            }
            const info = await fetchInfoForUnclassified(target, enrichTimeout);
            if (info) {
                hits.push({
                    shellyId: info.id,
                    ip: raw.ip,
                    gen: (info.gen as 1 | 2 | 3 | 4) ?? raw.gen,
                    model: info.model || raw.model,
                    mac: info.mac || raw.mac
                });
            } else {
                warnings.push(`enrichment failed for ${raw.shellyId}`);
                hits.push(raw);
            }
        }

        const refs = await this.crossReference.crossReference({hits, orgId});
        return {
            hits: composeFinalHits(hits, refs),
            scannedAt: new Date(start).toISOString(),
            durationMs: Date.now() - start,
            warnings
        };
    }
}
