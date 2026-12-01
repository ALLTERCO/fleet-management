// Post-accept health check (status, a component, no errors); flags only, never fails admit

export interface DeviceHealth {
    ok: boolean;
    issues: string[];
}
