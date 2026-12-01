/** One channel offer in a Shelly.CheckForUpdate reply. */
export interface FirmwareOffer {
    version?: unknown;
    build_id?: unknown;
}

/** The reply fields firmware reads (Shelly.CheckForUpdate, Shelly.GetDeviceInfo). */
export interface FirmwareDeviceReply {
    stable?: FirmwareOffer | null;
    beta?: FirmwareOffer | null;
    ver?: unknown;
    fw_id?: unknown;
}

/** The members of a connected device that firmware reads. */
export interface FirmwareDevice {
    info?: {ver?: string; fw_id?: string; app?: string; model?: string};
    /** Sends one RPC to the device and returns its reply. */
    sendRPC(
        method: string,
        params: unknown
    ): Promise<FirmwareDeviceReply | null | undefined>;
}
