import type {DeviceIngressMetricLabels} from '../types/deviceIngress/deviceConnectionMetrics.types';

export function identityDeviceKey(
    identityId: string,
    reportedExternalId: string
): string {
    return `${identityId}\u0000${reportedExternalId}`;
}

export function labelKey(labels: DeviceIngressMetricLabels): string {
    return `${labels.securityModel} ${labels.transport} ${labels.riskLevel}`;
}

export function addIndex(
    index: Map<string, Set<string>>,
    key: string,
    connectionId: string
): void {
    const set = index.get(key) ?? new Set<string>();
    set.add(connectionId);
    index.set(key, set);
}

export function deleteIndex(
    index: Map<string, Set<string>>,
    key: string,
    connectionId: string
): void {
    const set = index.get(key);
    if (!set) return;
    set.delete(connectionId);
    if (set.size === 0) index.delete(key);
}
