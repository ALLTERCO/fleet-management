export interface ShellyDeviceInfo {
    id: string;
    gen: number;
    model: string;
    ver: string;
    mac?: string;
    auth_en?: boolean;
    auth_domain?: string | null;
}
