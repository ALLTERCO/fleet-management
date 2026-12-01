import type {Counted} from '../types/deviceConnectionCredential.types';

// Same AAD in both tables so the worker can copy the encrypted blob without re-encrypting
export function passwordAad(tenantId: string, deviceId: string): string {
    return `device_credentials:tenant:${tenantId}:device:${deviceId}`;
}

// Strip total_count so items keep their wire shape.
export function withoutTotalCount<T>(rows: Array<Counted<T>>): T[] {
    return rows.map(({total_count: _, ...item}) => item as T);
}
