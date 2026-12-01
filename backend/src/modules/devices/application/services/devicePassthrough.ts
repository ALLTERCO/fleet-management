// The single device-RPC passthrough helper: validate → resolve device →
// wrap + send. One home for the thin "Shelly firmware RPC forwarded to the
// device" shape so every wrapper looks identical. Distinct from Commander
// (dispatch to components), the MessageHandler relay (raw client→device), and
// device.sendRPC (transport). Lives at model/ level so component imports
// resolve it before ./Component and avoid the base-class import cycle.

import {assertFirmwareMethodAllowed} from '../../../../platform/rpc/utils/firmwareMethodGuard';
import {validateOrThrow} from '../../../../platform/rpc/utils/validateOrThrow';
import {getDeviceOrThrow, wrapDeviceRpc} from './deviceAdminRpc';

import type {PassthroughSpec} from '../../public/types/devices.types';

function stripShellyID(v: Record<string, unknown>): Record<string, unknown> {
    const {shellyID: _omit, ...rest} = v;
    return rest;
}

export function passthroughRpc<P extends {shellyID: string}>(
    params: unknown,
    spec: PassthroughSpec<P>
): Promise<unknown> {
    const v = validateOrThrow<P>(params, spec.paramsSchema);
    const device = getDeviceOrThrow(v.shellyID);
    const fullMethod = `${spec.namespace}.${spec.method}`;
    const payload = spec.payload
        ? spec.payload(v)
        : stripShellyID(v as Record<string, unknown>);
    assertFirmwareMethodAllowed(fullMethod, payload);
    return wrapDeviceRpc(fullMethod, () => device.sendRPC(fullMethod, payload));
}
