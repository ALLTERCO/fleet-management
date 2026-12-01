import type {DeviceHealth} from '../../types/deviceIngress/deviceConnectionPostAcceptHealth.types';

export function assessDeviceHealth(
    status: Record<string, unknown> | undefined,
    entityCount: number
): DeviceHealth {
    const issues: string[] = [];
    if (entityCount === 0) issues.push('no components');
    if (!status || Object.keys(status).length === 0) issues.push('no status');
    for (const [key, value] of Object.entries(status ?? {})) {
        const errors = (value as {errors?: unknown} | null)?.errors;
        if (Array.isArray(errors) && errors.length > 0) {
            issues.push(`${key}: ${errors.join(',')}`);
        }
    }
    return {ok: issues.length === 0, issues};
}
