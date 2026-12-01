// Energy settings are not devices, so no scope selector names them
export const NOT_A_DEVICE_ID = (): undefined => undefined;

// A save with an id changes that existing setting.
export function namesExistingSetting(params: unknown): boolean {
    return typeof params === 'object' && params !== null && 'id' in params;
}
