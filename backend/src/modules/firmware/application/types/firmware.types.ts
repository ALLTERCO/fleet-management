import type {FirmwareDevice} from '../../public/types/firmware.devices.types';
import type {FirmwareUploadOwner} from '../../public/types/firmware.uploads.types';

// The upload and download shapes other modules see live in public/types/ and are forwarded here.
export type {
    FirmwareDownloadRecord,
    FirmwareStoredFile,
    FirmwareUploadInput
} from '../../public/types/firmware.uploads.types';

export type AutoUpdateMode = 'off' | 'stable' | 'beta';

export interface FirmwareControllerConfig {
    enable: boolean;
    autoUpdateDevices?: string[];
    autoUpdateChannel?: 'stable' | 'beta';
    autoUpdateModes?: Record<string, AutoUpdateMode>;
    lastAutoUpdateRun?: number;
}

export interface ManualUpdateLock {
    expiresAt: number;
    ownerKey: string;
    ownerLabel: string;
}

export type FirmwareUpdateRequest =
    | {type: 'channel'; value: 'stable' | 'beta'; allowDowngrade?: boolean}
    | {
          type: 'url';
          value: string;
          targetBuildIdHint?: string;
          allowDowngrade?: boolean;
      };

export interface FirmwareVerificationInput {
    shellyID: string;
    previousVersion?: string;
    previousFwId?: string;
    targetBuildIdHint?: string;
}

export interface FirmwareVerificationResult {
    finalVersion?: string;
    finalFwId?: string;
    resultMessage?: string;
}

export interface FirmwareBuildCheckInput {
    shellyID: string;
    previousVersion?: string;
    finalVersion?: string;
    finalFwId?: string;
    allowDowngrade: boolean;
}

export interface FirmwareTargetInput {
    device: FirmwareDevice;
    shellyID: string;
    request: FirmwareUpdateRequest;
    previousVersion?: string;
}

export interface FirmwareUpdateTarget {
    targetBuildId?: string;
    targetVersion?: string;
    payload: {stage: 'stable' | 'beta'} | {url: string};
}

export interface FirmwareCompatibilityTarget {
    app?: string;
    model?: string;
}

export interface FirmwareUnitResult {
    finalVersion?: string;
    finalFwId?: string;
    result?: unknown;
}

export interface TrustedFirmwareOrigins {
    /** Exact origins (scheme, host, port). */
    origins: readonly string[];
    /** Hostnames trusted on any scheme and port. */
    hosts: readonly string[];
}

export type FirmwareUrlClass =
    | {kind: 'external'}
    | {
          kind: 'library';
          token: string;
          /** Server-built URL: the exact string to send to the device. */
          dispatchUrl: string;
          /** True when no trusted origin is configured (accepted, counted). */
          unconfigured: boolean;
      };

export type TemporaryFirmwareFile = {
    filePath: string;
    fileName: string;
    expiresAt: number;
    deleteOnExpire: boolean;
};

export interface TemporaryFirmwareArtifact {
    artifactId: string;
    storageFileName: string;
    fileName: string;
    contentType: string;
    sizeBytes: number;
    sha256: string;
    owner: FirmwareUploadOwner;
    expiresAt: number;
}
