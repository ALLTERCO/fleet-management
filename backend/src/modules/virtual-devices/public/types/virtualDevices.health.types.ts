export type VirtualDevicePresence = 'online' | 'degraded' | 'offline';

export type VirtualDeviceRoleStatus =
    | 'ok'
    | 'unavailable'
    | 'missing_source'
    | 'missing_component'
    | 'source_offline'
    | 'read_only';

export interface VirtualDeviceRoleHealth {
    roleKey: string;
    required: boolean;
    sourceOnline: boolean;
    sourcePresent: boolean;
    componentPresent: boolean;
    writableAvailable: boolean;
    status: VirtualDeviceRoleStatus;
    reason?: string;
}

export interface DeviceHealth {
    status: VirtualDevicePresence;
    reasons: string[];
}
