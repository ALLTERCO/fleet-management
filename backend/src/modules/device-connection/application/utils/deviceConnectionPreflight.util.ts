import {fwAtLeast, parseFwId, SLOT_REGISTRY} from './certificate/slotMap';

import type {
    CertificatePreflightResult,
    CertificatePreflightSkip,
    CertificatePreflightWarning,
    CertificateSlot
} from '@contracts/certificate';
import type {
    CertMeta,
    PreflightDeviceLookup
} from '../types/deviceConnectionPreflight.types';

export function preflight(
    deviceIds: string[],
    slot: CertificateSlot,
    cert: CertMeta,
    lookup: PreflightDeviceLookup
): CertificatePreflightResult {
    const compatible: string[] = [];
    const skipped: CertificatePreflightSkip[] = [];
    const warnings: CertificatePreflightWarning[] = [];

    if (cert.slot_compat && !cert.slot_compat.includes(slot)) {
        for (const id of deviceIds) {
            skipped.push({shellyId: id, reason: 'slot-not-in-cert-compat'});
        }
        return {compatible, skipped, warnings};
    }
    if (cert.key_algo === 'ecdsa-p521') {
        for (const id of deviceIds) {
            skipped.push({shellyId: id, reason: 'unsupported-key-algo'});
        }
        return {compatible, skipped, warnings};
    }

    const cfg = SLOT_REGISTRY[slot];
    for (const id of deviceIds) {
        const probe = lookup(id);
        if (!probe?.online) {
            skipped.push({shellyId: id, reason: 'offline'});
            continue;
        }
        if (cfg.minFirmware) {
            const fw = parseFwId(probe.fwId);
            if (!fwAtLeast(fw, cfg.minFirmware)) {
                skipped.push({shellyId: id, reason: 'firmware-too-old'});
                continue;
            }
        }
        compatible.push(id);
    }

    return {compatible, skipped, warnings};
}
