// Pre-flight: classify resolved devices into compatible / skipped / warnings.

import {
    fwAtLeast,
    parseFwId,
    SLOT_REGISTRY
} from '../../utils/certificate/slotMap';

import type {
    CertificatePreflightResult,
    CertificatePreflightSkip,
    CertificatePreflightWarning,
    CertificateSlot
} from '@contracts/certificate';
import type {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import type {PreflightDeviceLookup} from '../../types/deviceConnectionPreflight.types';

export const registryLookup =
    (devicesRegistry: DevicesRegistryFacade): PreflightDeviceLookup =>
    (id) => {
        const d = devicesRegistry.getDevice(id);
        if (!d) return null;
        return {online: d.online, fwId: d.info?.fw_id};
    };
