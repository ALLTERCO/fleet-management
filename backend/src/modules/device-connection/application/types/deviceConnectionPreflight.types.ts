export interface CertMeta {
    slot_compat: string[] | null;
    key_algo: string | null;
}

interface PreflightDeviceProbe {
    online: boolean;
    fwId: string | null | undefined;
}

export type PreflightDeviceLookup = (
    shellyId: string
) => PreflightDeviceProbe | null;
