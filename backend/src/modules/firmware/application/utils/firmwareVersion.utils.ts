import {DomainError} from '@platform/shared/errors/domainError';

import type {FirmwareOffer} from '../../public/types/firmware.types';
import type {FirmwareCompatibilityTarget} from '../types/firmware.types';

/** Counts url updates whose declared app or model does not match the device; the permission is the control, so it only warns. */
export const FIRMWARE_MODEL_MISMATCH_COUNTER = 'firmware_model_mismatch';

export function getBuildIdSuffix(fwId: unknown): string | undefined {
    if (typeof fwId !== 'string' || fwId.length === 0) return undefined;
    const trimmed = fwId.trim();
    const suffix = trimmed.split('/').pop()?.trim();
    return suffix || trimmed;
}

/** Numeric components of a Shelly version like "1.4.0" → [1,4,0]. */
export function parseFirmwareVersion(version: unknown): number[] | null {
    if (typeof version !== 'string') return null;
    const core = version.trim().split(/[-+]/)[0];
    const parts = core.split('.').map((p) => Number.parseInt(p, 10));
    if (parts.length === 0 || parts.some((n) => !Number.isFinite(n))) {
        return null;
    }
    return parts;
}

/** True when target is strictly newer, false when older or equal, null when either side is unparseable. */
export function isFirmwareTargetNewer(
    current: unknown,
    target: unknown
): boolean | null {
    const a = parseFirmwareVersion(current);
    const b = parseFirmwareVersion(target);
    if (!a || !b) return null;
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i += 1) {
        const ai = a[i] ?? 0;
        const bi = b[i] ?? 0;
        if (bi > ai) return true;
        if (bi < ai) return false;
    }
    return false;
}

/** True when the device already runs the target; an unknown target counts as not applied, so the update still runs. */
export function isFirmwareAlreadyApplied(
    current: {ver?: string; fwId?: string},
    target: {targetVersion?: string; targetBuildId?: string}
): boolean {
    const targetBuild = getBuildIdSuffix(target.targetBuildId);
    const currentBuild = getBuildIdSuffix(current.fwId);
    if (targetBuild && currentBuild && targetBuild === currentBuild) {
        return true;
    }
    return Boolean(
        target.targetVersion &&
            current.ver &&
            target.targetVersion === current.ver
    );
}

/** True when a build id matches the known-vulnerable blocklist. */
export function isBuildBlocked(
    buildId: string | undefined,
    blocklist: readonly string[]
): boolean {
    if (!buildId || blocklist.length === 0) return false;
    const suffix = getBuildIdSuffix(buildId);
    return blocklist.some(
        (entry) =>
            entry === buildId ||
            (suffix !== undefined && getBuildIdSuffix(entry) === suffix)
    );
}

/** Reject a known-vulnerable target build before it reaches the device. */
export function assertBuildNotBlocked(
    buildId: string | undefined,
    blocklist: readonly string[]
): void {
    if (isBuildBlocked(buildId, blocklist)) {
        throw DomainError.invalidParams(
            `Firmware build is blocked as known-vulnerable: ${buildId}`
        );
    }
}

/** The reason the image's declared app or model conflicts with the device, else null; advisory, the caller warns and proceeds. */
export function checkFirmwareCompatibility(
    deviceInfo: {app?: string; model?: string},
    target: FirmwareCompatibilityTarget,
    shellyID: string
): string | null {
    if (
        target.app &&
        deviceInfo.app &&
        target.app.toLowerCase() !== deviceInfo.app.toLowerCase()
    ) {
        return `Firmware app ${target.app} does not match device ${shellyID} (${deviceInfo.app})`;
    }
    if (
        target.model &&
        deviceInfo.model &&
        target.model.toLowerCase() !== deviceInfo.model.toLowerCase()
    ) {
        return `Firmware model ${target.model} does not match device ${shellyID} (${deviceInfo.model})`;
    }
    return null;
}

export function firmwareVersionOffer(
    offer: FirmwareOffer | null | undefined
): {version: string; build_id?: string} | undefined {
    if (!offer || typeof offer.version !== 'string') return undefined;
    return typeof offer.build_id === 'string'
        ? {version: offer.version, build_id: offer.build_id}
        : {version: offer.version};
}
