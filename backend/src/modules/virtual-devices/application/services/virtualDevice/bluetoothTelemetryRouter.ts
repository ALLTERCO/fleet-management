import {createHash} from 'node:crypto';

import {Injectable} from '@nestjs/common';

import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {
    getBluetoothGatewayInventoryVersion,
    getDeviceOrg
} from '../../../../devices/application/services/EventDistributor';
import {
    BluetoothStatusRouteCache,
    bluetoothGatewayRouteCacheKey
} from './bluetoothStatusRouteCache';
import {BluetoothTelemetryArbiter} from './bluetoothTelemetryArbiter';

import type {
    BluetoothTelemetryArbiterPort,
    BluetoothTelemetrySourceClaim
} from '../../../../../platform/redis/ports';
import type {
    BluetoothEventTargetInput,
    BluetoothTelemetryRoutingInput,
    BluetoothGatewayIdentity as DevicesBluetoothGatewayIdentity,
    BluetoothTelemetryRoutingResult as DevicesBluetoothTelemetryRoutingResult,
    RoutedBluetoothTelemetry as DevicesRoutedBluetoothTelemetry,
    GatewayIdentityInput
} from '../../../../devices/public/types/devices.bluetoothTelemetry.types';
import type {
    BluetoothStatusRoute,
    BluetoothTelemetryTarget
} from '../../../public/types/virtualDevices.bluetooth.types';

export type {BluetoothTelemetryTarget} from '../../../public/types/virtualDevices.bluetooth.types';

export type BluetoothGatewayIdentity = DevicesBluetoothGatewayIdentity;

export type RoutedBluetoothTelemetry = DevicesRoutedBluetoothTelemetry;

export type BluetoothTelemetryRoutingResult =
    DevicesBluetoothTelemetryRoutingResult;

export interface BluetoothTelemetryRouterDeps {
    loadRoutes(
        sources: readonly BluetoothGatewayIdentity[]
    ): Promise<ReadonlyMap<number, ReadonlyMap<string, BluetoothStatusRoute>>>;
    arbiter?: BluetoothTelemetryArbiterPort;
}

/** What BluetoothTelemetryRouter offers its takers. */
export interface BluetoothTelemetryRouterContract
    extends Pick<BluetoothTelemetryRouter, 'routeBluetoothTelemetry'> {}

@Injectable()
export class BluetoothTelemetryRouter
    implements BluetoothTelemetryRouterContract
{
    public constructor(
        private readonly routeCache: BluetoothStatusRouteCache,
        private readonly arbiter: BluetoothTelemetryArbiter,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    private defaultDeps(): BluetoothTelemetryRouterDeps {
        return {
            loadRoutes: async (sources) => {
                const routes =
                    await this.routeCache.getBluetoothStatusRoutesForGateways(
                        sources.map((source) => ({
                            organizationId: source.organizationId,
                            gatewayExternalId: source.externalId,
                            inventoryVersion:
                                getBluetoothGatewayInventoryVersion(
                                    source.organizationId,
                                    source.externalId
                                )
                        }))
                    );
                return new Map(
                    sources.map((source) => [
                        source.deviceListId,
                        routes.get(
                            bluetoothGatewayRouteCacheKey(
                                source.organizationId,
                                source.externalId
                            )
                        ) ?? new Map<string, BluetoothStatusRoute>()
                    ])
                );
            }
        };
    }

    public async routeBluetoothTelemetry(
        input: BluetoothTelemetryRoutingInput & {
            deps?: Partial<BluetoothTelemetryRouterDeps>;
        }
    ): Promise<BluetoothTelemetryRoutingResult> {
        const deps = {...this.defaultDeps(), ...input.deps};
        const sources = new Map(
            input.sources.map((source) => [source.deviceListId, source])
        );
        const routesBySource = await loadGatewayRoutes(
            sources,
            input.targets,
            deps
        );
        const matched = matchTargets(input.targets, sources, routesBySource);
        this.observabilityRecorder.incrementCounter(
            'blu_telemetry_route_unmatched_total',
            Math.max(0, input.targets.length - matched.length)
        );
        const packets = groupPackets(matched);
        if (packets.length === 0) return routingResult(packets, []);
        const accepted = await this.arbiter.acceptBluetoothTelemetryClaims(
            packets.map((packet) => packet.claim),
            {port: deps.arbiter, dedupMs: input.dedupMs}
        );
        return routingResult(packets, accepted);
    }
}

// A NotifyEvent carries no packet id, so the event and the sensor value name
// it; ts (gateway time) only groups one event's sensors on one gateway.
export function bluetoothEventTarget(
    input: BluetoothEventTargetInput
): BluetoothTelemetryTarget {
    return {
        sourceDeviceListId: input.sourceDeviceListId,
        componentKey: input.componentKey,
        ts: String(input.event.ts ?? ''),
        payload: {
            value: input.value,
            event: input.event.name,
            event_idx: input.event.idx,
            channel: input.event.channel
        }
    };
}

export function gatewayIdentity(
    input: GatewayIdentityInput
): BluetoothGatewayIdentity | null {
    const organizationId =
        input.organizationId ?? getDeviceOrg(input.externalId);
    if (!organizationId) return null;
    return {
        deviceListId: input.deviceListId,
        externalId: input.externalId,
        organizationId
    };
}

async function loadGatewayRoutes(
    sources: ReadonlyMap<number, BluetoothGatewayIdentity>,
    targets: readonly BluetoothTelemetryTarget[],
    deps: BluetoothTelemetryRouterDeps
): Promise<ReadonlyMap<number, ReadonlyMap<string, BluetoothStatusRoute>>> {
    const required = new Set(
        targets.map((target) => target.sourceDeviceListId)
    );
    return deps.loadRoutes(
        [...required].flatMap((deviceListId) => {
            const source = sources.get(deviceListId);
            return source ? [source] : [];
        })
    );
}

interface MatchedTarget extends RoutedBluetoothTelemetry {
    key: string;
    target: BluetoothTelemetryTarget;
}

interface GatewayPacket {
    targets: MatchedTarget[];
    claim: BluetoothTelemetrySourceClaim;
}

// Set by the receiving gateway, so gateway copies of one packet differ in them.
const GATEWAY_LOCAL_FIELDS = new Set([
    'id',
    'rssi',
    'last_updated_ts',
    'last_update_ts'
]);

function matchTargets(
    targets: readonly BluetoothTelemetryTarget[],
    sources: ReadonlyMap<number, BluetoothGatewayIdentity>,
    routesBySource: ReadonlyMap<
        number,
        ReadonlyMap<string, BluetoothStatusRoute>
    >
): MatchedTarget[] {
    return targets.flatMap((target) => {
        const source = sources.get(target.sourceDeviceListId);
        const route = routesBySource
            .get(target.sourceDeviceListId)
            ?.get(target.componentKey);
        if (!source || !route) return [];
        return [
            {
                key: telemetryTargetKey(target),
                gatewayExternalId: source.externalId,
                route,
                target
            }
        ];
    });
}

// One gateway's samples of one BLU device at one status time are one packet.
function groupPackets(matched: readonly MatchedTarget[]): GatewayPacket[] {
    const groups = new Map<string, MatchedTarget[]>();
    for (const target of matched) {
        const key = `${target.route.deviceListId}\0${target.gatewayExternalId}\0${target.target.ts ?? ''}`;
        const group = groups.get(key);
        if (group) group.push(target);
        else groups.set(key, [target]);
    }
    // Primary copies go first so a tie inside one batch keeps the primary.
    return [...groups.values()]
        .map((targets) => ({targets, claim: packetClaim(targets)}))
        .sort((a, b) => Number(b.claim.primary) - Number(a.claim.primary));
}

function packetClaim(
    targets: readonly MatchedTarget[]
): BluetoothTelemetrySourceClaim {
    const {route, gatewayExternalId} = targets[0];
    return {
        organizationId: route.organizationId,
        bluetoothDeviceListId: route.deviceListId,
        gatewayExternalId,
        primary: route.primary,
        packetKey: packetKey(targets)
    };
}

// BTHome sets packet_id to filter duplicates, and each gateway sends only its
// changed fields, so the readings name a packet only when it has no id.
// shortcut: another gateway reusing a packet id within the window (256 packets
// in it, or a sensor reset onto the last id) is dropped as a copy; add the
// readings back if devices that fast or that reset-prone appear.
function packetKey(targets: readonly MatchedTarget[]): string {
    const packetId = targets
        .map((target) => target.target.payload?.packet_id)
        .find((value) => typeof value === 'number');
    if (packetId !== undefined) return `id:${packetId}`;
    const readings = targets
        .flatMap((target) => componentReadings(target))
        .sort()
        .join('\n');
    return `h:${createHash('sha1').update(readings).digest('base64url')}`;
}

function componentReadings(target: MatchedTarget): string[] {
    const component = target.route.components.find(
        (entry) => entry.componentKey === target.target.componentKey
    );
    const name = component
        ? `${component.kind}:${component.objectId ?? ''}:${component.index ?? ''}`
        : target.target.componentKey;
    const fields = Object.entries(target.target.payload ?? {}).filter(
        ([field]) => !GATEWAY_LOCAL_FIELDS.has(field)
    );
    if (fields.length === 0) return [name];
    return fields.map(
        ([field, value]) => `${name}.${field}=${JSON.stringify(value)}`
    );
}

function routingResult(
    packets: readonly GatewayPacket[],
    acceptedPackets: readonly boolean[]
): BluetoothTelemetryRoutingResult {
    const accepted = new Map<string, RoutedBluetoothTelemetry>();
    const suppressed = new Map<string, RoutedBluetoothTelemetry>();
    packets.forEach((packet, index) => {
        const into = acceptedPackets[index] ? accepted : suppressed;
        for (const target of packet.targets) {
            into.set(target.key, {
                gatewayExternalId: target.gatewayExternalId,
                route: target.route
            });
        }
    });
    return {accepted, suppressed};
}

export function telemetryTargetKey(target: BluetoothTelemetryTarget): string {
    return `${target.sourceDeviceListId}\0${target.componentKey}\0${target.ts ?? ''}`;
}
