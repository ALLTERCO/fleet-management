export function severityFor(
    threshold: number
): 'critical' | 'warning' | 'info' {
    if (threshold <= 7) return 'critical';
    if (threshold <= 14) return 'warning';
    return 'info';
}

export function certAad(tenantId: string, fingerprint: string): string {
    return `certificates:tenant:${tenantId}:fp:${fingerprint}`;
}
