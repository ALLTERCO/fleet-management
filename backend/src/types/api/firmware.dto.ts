// Firmware.* RPC shapes. Each DTO class validates its params with
// class-validator and is, under the same name, its TypeScript type; Describe
// publishes dtoSchema(DtoClass). The frontend imports these with `import type`.

import {
    ArrayMaxSize,
    ArrayMinSize,
    Equals,
    IsArray,
    IsBoolean,
    IsIn,
    IsInt,
    IsString,
    Matches,
    Max,
    Min
} from 'class-validator';

import {
    Description,
    Field,
    IsIntOrNull,
    ListPageDto,
    NestedDto,
    OpenDto,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';
import {FIRMWARE_LIBRARY_ID_PATTERN} from './firmwareConstants';

// --- Reusable pieces -----------------------------------------------------

const AUTO_UPDATE_MODES = ['off', 'stable', 'beta'] as const;
export type FirmwareAutoUpdateMode = (typeof AUTO_UPDATE_MODES)[number];

const CHANNELS = ['stable', 'beta'] as const;
type FirmwareChannel = (typeof CHANNELS)[number];

const LIBRARY_CHANNELS = ['stable', 'beta', 'custom'] as const;
const CHECK_STATUSES = ['checked', 'offline', 'error'] as const;
const AUTO_UPDATE_STATUSES = [
    'queued',
    'no_update',
    'offline',
    'failed',
    'skipped'
] as const;

const FirmwareLibraryId = () =>
    Field(
        Matches(new RegExp(FIRMWARE_LIBRARY_ID_PATTERN)),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Firmware library item ID (UUID or safe filename stem)'),
        IsString()
    );

const NonEmptyString = () => Field(IsString(), StringMinLength(1));

const BoundedString = (max: number) =>
    Field(IsString(), StringMinLength(1), StringMaxLength(max));

// Same ids on the way in and out, but a result list is allowed to be empty.
const ShellyIdListResult = () =>
    Field(IsArray(), IsString({each: true}), StringMinLength(1, {each: true}));

const ShellyIdList = () => Field(ArrayMinSize(1), ShellyIdListResult());

const AutoUpdateMode = () => Field(IsString(), IsIn(AUTO_UPDATE_MODES));

const Channel = () => Field(IsString(), IsIn(CHANNELS));

const NonNegativeInt = () => Field(IsInt(), Min(0));

// --- Library -------------------------------------------------------------

// One stored binary, exactly as the upload route writes it
// (modules/firmware/controllers/firmwareUpload.controller.ts).
export class FirmwareLibraryItemDto {
    /** UUID assigned at upload time — primary key */
    @FirmwareLibraryId() id!: string;
    /** Human-readable label shown in the UI; defaults to the filename stem */
    @IsString() name!: string;
    /** Original filename as uploaded by the user, pre-sanitization */
    @IsString() originalFileName!: string;
    /** On-disk filename inside `uploads/firmware-library/` */
    @IsString() storedFileName!: string;
    /** Unix milliseconds when the item was stored */
    @IsInt() uploadedAt!: number;
    /** Username from the uploading session ('unknown' if unavailable) */
    @IsString() uploadedBy!: string;
    @NonNegativeInt() fileSize!: number;
    /** SHA-256 hex digest of the stored file */
    @IsString() checksum!: string;
    @Optional() @IsString() app?: string;
    @Optional() @IsString() model?: string;
    @Optional() @IsString() ver?: string;
    /** Shelly-assigned firmware build id (path-like: "…/abc123") */
    @Optional() @IsString() fwId?: string;
    /** `custom` for out-of-band builds */
    @Optional()
    @IsString()
    @IsIn(LIBRARY_CHANNELS)
    channel?: (typeof LIBRARY_CHANNELS)[number];
    /** Free-form tags, comma-split on upload, capped at 20 entries */
    @IsArray() @IsString({each: true}) tags!: string[];
}

export class FirmwareListLibraryParamsDto {}

export class FirmwareListLibraryResponseDto extends ListPageDto {
    @IsArray()
    @NestedDto(() => FirmwareLibraryItemDto, {each: true})
    items!: FirmwareLibraryItemDto[];
}

export class FirmwareCreateLibraryDownloadUrlParamsDto {
    @FirmwareLibraryId() id!: string;
}

@OpenDto()
export class FirmwareCreateLibraryDownloadUrlResponseDto {
    /** Relative path under `/media/firmware-file/{token}`. 1-hour TTL. */
    @IsString() url!: string;
}

const LibraryText = () => Field(Optional(), IsString(), StringMaxLength(120));

const LIBRARY_ENTRY_CHANNELS = ['stable', 'beta', 'custom', ''] as const;

export class FirmwareUpdateLibraryEntryParamsDto {
    @FirmwareLibraryId() id!: string;
    @LibraryText() name?: string;
    @LibraryText() app?: string;
    @LibraryText() model?: string;
    @LibraryText() ver?: string;
    @LibraryText() fwId?: string;
    /** A channel to set, '' to clear, omit to leave */
    @Optional()
    @IsString()
    @IsIn(LIBRARY_ENTRY_CHANNELS)
    channel?: (typeof LIBRARY_ENTRY_CHANNELS)[number];
    /** Comma-separated tags; backend splits + trims + caps at 20 */
    @Optional() @IsString() @StringMaxLength(500) tags?: string;
}

@OpenDto()
export class FirmwareUpdateLibraryEntryResponseDto {
    @Equals(true) @IsBoolean() success!: true;
    @NestedDto(() => FirmwareLibraryItemDto) item!: FirmwareLibraryItemDto;
}

export class FirmwareDeleteLibraryEntryParamsDto {
    @FirmwareLibraryId() id!: string;
}

@OpenDto()
export class FirmwareDeleteLibraryEntryResponseDto {
    @Equals(true) @IsBoolean() success!: true;
}

// --- Manual update locks -------------------------------------------------

export class FirmwareRegisterManualUpdateParamsDto {
    @ShellyIdList() shellyIDs!: string[];
    @Optional() @IsInt() @Min(60000) @Max(30 * 60 * 1000) ttlMs?: number;
    @Optional() @BoundedString(120) ownerToken?: string;
}

export class FirmwareRegisterManualUpdateResponseDto {
    @ShellyIdListResult() locked!: string[];
}

export class FirmwareUnregisterManualUpdateParamsDto {
    @ShellyIdList() shellyIDs!: string[];
    @Optional() @BoundedString(120) ownerToken?: string;
}

export class FirmwareUnregisterManualUpdateResponseDto {
    @ShellyIdListResult() released!: string[];
}

// --- Update jobs ---------------------------------------------------------

export class FirmwareStartUpdateJobParamsDto {
    @ShellyIdList() shellyIDs!: string[];
    @Optional() @Channel() channel?: FirmwareChannel;
    // Any url the device accepts. The device performs the fetch (not FM).
    // FM-hosted firmware is checksum-verified and must name a trusted host.
    @Optional() @BoundedString(4096) url?: string;
    @Optional() @BoundedString(256) targetBuildIdHint?: string;
    @Optional() @BoundedString(160) idempotencyKey?: string;
    /** Off by default so a stale image can't silently downgrade. */
    @Optional() @IsBoolean() allowDowngrade?: boolean;
}

export class FirmwareStartUpdateJobResponseDto {
    @NonEmptyString() jobId!: string;
}

// One version offer as reported by Shelly.CheckForUpdate (stable/beta blocks).
export class FirmwareVersionOfferDto {
    @NonEmptyString() version!: string;
    @Optional() @IsString() build_id?: string;
}

export class FirmwareCheckForUpdateResultDto {
    @NonEmptyString() shellyID!: string;
    // checked = device answered; offline = not connected; error = call failed.
    @IsString()
    @IsIn(CHECK_STATUSES)
    status!: (typeof CHECK_STATUSES)[number];
    @Optional()
    @NestedDto(() => FirmwareVersionOfferDto)
    stable?: FirmwareVersionOfferDto;
    @Optional()
    @NestedDto(() => FirmwareVersionOfferDto)
    beta?: FirmwareVersionOfferDto;
    @Optional() @IsString() error?: string;
}

export class FirmwareCheckForUpdateBulkParamsDto {
    // Capped: the check fans out server-side. The frontend chunks below
    // this, so one call stays well under the WS timeout.
    @ShellyIdList() @ArrayMaxSize(500) shellyIDs!: string[];
}

export class FirmwareCheckForUpdateBulkResponseDto {
    @IsArray()
    @NestedDto(() => FirmwareCheckForUpdateResultDto, {each: true})
    items!: FirmwareCheckForUpdateResultDto[];
}

// --- Auto-update settings ------------------------------------------------

export class FirmwareSetAutoUpdateParamsDto {
    @NonEmptyString() shellyID!: string;
    @IsBoolean() enabled!: boolean;
}

export class FirmwareSetAutoUpdateBulkParamsDto {
    @ShellyIdList() shellyIDs!: string[];
    @IsBoolean() enabled!: boolean;
}

export class FirmwareSetAutoUpdateModeParamsDto {
    @NonEmptyString() shellyID!: string;
    @AutoUpdateMode() mode!: FirmwareAutoUpdateMode;
}

export class FirmwareSetAutoUpdateModeBulkParamsDto {
    @ShellyIdList() shellyIDs!: string[];
    @AutoUpdateMode() mode!: FirmwareAutoUpdateMode;
}

// Both bulk setters answer with the devices they changed and, when the caller
// lacks update rights on some ids, those refused ids.
export class FirmwareUpdatedIdsResponseDto {
    @ShellyIdListResult() updated!: string[];
    @Optional() @ShellyIdListResult() denied?: string[];
}

export class FirmwareSetAutoUpdateChannelParamsDto {
    @Channel() channel!: FirmwareChannel;
}

export class FirmwareGetAutoUpdateStatusParamsDto {
    @NonEmptyString() shellyID!: string;
}

export class FirmwareAutoUpdateStatusResponseDto {
    @IsBoolean() enabled!: boolean;
}

export class FirmwareGetAutoUpdateModeParamsDto {
    @NonEmptyString() shellyID!: string;
}

export class FirmwareAutoUpdateModeResponseDto {
    @AutoUpdateMode() mode!: FirmwareAutoUpdateMode;
}

export class FirmwareGetAutoUpdateChannelParamsDto {}

export class FirmwareAutoUpdateChannelResponseDto {
    @Channel() channel!: FirmwareChannel;
}

export class FirmwareGetAutoUpdateDevicesParamsDto {}

// GetAutoUpdateDevices lists bare shelly ids; GetAutoUpdateModes pairs each
// id with its mode. Both go through buildListResponse.
export class FirmwareAutoUpdateDevicesResponseDto extends ListPageDto {
    @ShellyIdListResult() items!: string[];
}

export class FirmwareGetAutoUpdateModesParamsDto {}

class FirmwareAutoUpdateModeEntryDto {
    @NonEmptyString() shellyID!: string;
    @AutoUpdateMode() mode!: FirmwareAutoUpdateMode;
}

export class FirmwareAutoUpdateModesResponseDto extends ListPageDto {
    @IsArray()
    @NestedDto(() => FirmwareAutoUpdateModeEntryDto, {each: true})
    items!: FirmwareAutoUpdateModeEntryDto[];
}

export class FirmwareGetLastAutoUpdateRunParamsDto {}

// null until the scheduler has run at least once.
export class FirmwareLastAutoUpdateRunResponseDto {
    @IsIntOrNull() timestamp!: number | null;
}

// --- Auto-update run -----------------------------------------------------

export class FirmwareTriggerAutoUpdateParamsDto {}

export class FirmwareAutoUpdateJobRefDto {
    @NonEmptyString() jobId!: string;
    @NonEmptyString() tenantId!: string;
    @Channel() channel!: FirmwareChannel;
    @ShellyIdList() shellyIDs!: string[];
}

export class FirmwareAutoUpdateResultDto {
    @NonEmptyString() shellyID!: string;
    @IsString()
    @IsIn(AUTO_UPDATE_STATUSES)
    status!: (typeof AUTO_UPDATE_STATUSES)[number];
    @Optional() @Channel() channel?: FirmwareChannel;
    @Optional() @NonEmptyString() jobId?: string;
    @Optional() @NonEmptyString() error?: string;
}

export class FirmwareTriggerAutoUpdateResponseDto {
    @NonNegativeInt() checked!: number;
    @NonNegativeInt() queued!: number;
    @NonNegativeInt() skipped!: number;
    @NonNegativeInt() failed!: number;
    @IsArray()
    @NestedDto(() => FirmwareAutoUpdateJobRefDto, {each: true})
    jobs!: FirmwareAutoUpdateJobRefDto[];
    @IsArray()
    @NestedDto(() => FirmwareAutoUpdateResultDto, {each: true})
    results!: FirmwareAutoUpdateResultDto[];
}
