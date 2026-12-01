export type EnergySyncDeviceSnapshot = {status?: Record<string, unknown>};

export type EnergySyncDeviceLookup = (
    shellyID: string
) => EnergySyncDeviceSnapshot | undefined;
