// Public types of the devices module: the shapes other modules pass in.

import type {JsonSchema} from '../../../../types/api/_schema';

/** What other modules use of a connected device: the firmware RPC call and its reported info. */
export interface ConnectedDevice {
    readonly info: {readonly ver?: string; readonly fw_id?: string};
    sendRPC(
        method: string,
        params?: unknown,
        emitMessage?: boolean,
        signal?: AbortSignal
    ): Promise<any>;
}

/** The spec callers pass to the device RPC passthrough. */
export interface PassthroughSpec<P extends {shellyID: string}> {
    namespace: string;
    method: string;
    paramsSchema: JsonSchema;
    // Device payload from validated params. Defaults to params minus shellyID.
    payload?: (v: P) => Record<string, unknown>;
}

/** The catalog category a group_kind belongs to. */
export type GroupKindCategory =
    | 'general'
    | 'electrical'
    | 'building'
    | 'industrial'
    | 'property'
    | 'retail'
    | 'solar'
    | 'renewables'
    | 'energy_storage'
    | 'ev'
    | 'datacenter'
    | 'residential'
    | 'healthcare'
    | 'education'
    | 'hospitality'
    | 'water_utility'
    | 'telecom'
    | 'agriculture'
    | 'transportation'
    | 'smart_city'
    | 'logistics'
    | 'public_safety'
    | 'stadium_sports'
    | 'mining'
    | 'marine_offshore'
    | 'mass_transit'
    | 'entertainment'
    | 'film_media'
    | 'childcare'
    | 'beauty_wellness'
    | 'automotive'
    | 'convenience_service'
    | 'asset_mgmt'
    | 'sustainability';

/** An action event a BTHome (BLU) button device reports. */
export type BTHomeActionEvent =
    | 'single_push'
    | 'double_push'
    | 'triple_push'
    | 'long_push'
    | 'long_double_push'
    | 'long_triple_push'
    | 'rotate_left'
    | 'rotate_right'
    | 'hold_press'; // BLU Wall EU/US 4-button devices, fw 1.0.23+
