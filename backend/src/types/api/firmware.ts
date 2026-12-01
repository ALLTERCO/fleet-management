// Firmware.* Describe surface. The shapes live in firmware.dto.ts.

import {DescribeBuilder, type DescribeOutput} from './_describe';
import {dtoSchema} from './_dtoClass';
import {SUCCESS_RESPONSE_SCHEMA} from './_shared';
import {
    FirmwareAutoUpdateChannelResponseDto,
    FirmwareAutoUpdateDevicesResponseDto,
    FirmwareAutoUpdateModeResponseDto,
    FirmwareAutoUpdateModesResponseDto,
    FirmwareAutoUpdateStatusResponseDto,
    FirmwareCheckForUpdateBulkParamsDto,
    FirmwareCheckForUpdateBulkResponseDto,
    FirmwareCreateLibraryDownloadUrlParamsDto,
    FirmwareCreateLibraryDownloadUrlResponseDto,
    FirmwareDeleteLibraryEntryParamsDto,
    FirmwareDeleteLibraryEntryResponseDto,
    FirmwareGetAutoUpdateChannelParamsDto,
    FirmwareGetAutoUpdateDevicesParamsDto,
    FirmwareGetAutoUpdateModeParamsDto,
    FirmwareGetAutoUpdateModesParamsDto,
    FirmwareGetAutoUpdateStatusParamsDto,
    FirmwareGetLastAutoUpdateRunParamsDto,
    FirmwareLastAutoUpdateRunResponseDto,
    FirmwareListLibraryParamsDto,
    FirmwareListLibraryResponseDto,
    FirmwareRegisterManualUpdateParamsDto,
    FirmwareRegisterManualUpdateResponseDto,
    FirmwareSetAutoUpdateBulkParamsDto,
    FirmwareSetAutoUpdateChannelParamsDto,
    FirmwareSetAutoUpdateModeBulkParamsDto,
    FirmwareSetAutoUpdateModeParamsDto,
    FirmwareSetAutoUpdateParamsDto,
    FirmwareStartUpdateJobParamsDto,
    FirmwareStartUpdateJobResponseDto,
    FirmwareTriggerAutoUpdateParamsDto,
    FirmwareTriggerAutoUpdateResponseDto,
    FirmwareUnregisterManualUpdateParamsDto,
    FirmwareUnregisterManualUpdateResponseDto,
    FirmwareUpdatedIdsResponseDto,
    FirmwareUpdateLibraryEntryParamsDto,
    FirmwareUpdateLibraryEntryResponseDto
} from './firmware.dto';
import {UPLOAD_TICKET_RESPONSE_SCHEMA} from './upload';

export const FIRMWARE_DESCRIBE: DescribeOutput = new DescribeBuilder(
    'firmware',
    {
        kind: 'fleet-manager',
        description:
            'Manage the firmware library and orchestrate device update jobs and auto-update.'
    }
)
    .registerMethod('RegisterManualUpdate', {
        safety: {operation: 'create'},
        params: dtoSchema(FirmwareRegisterManualUpdateParamsDto),
        response: dtoSchema(FirmwareRegisterManualUpdateResponseDto),
        permission: {note: 'per-device execute or admin'},
        description: 'Register a manual update for one or more devices.'
    })
    .registerMethod('UnregisterManualUpdate', {
        safety: {operation: 'delete'},
        params: dtoSchema(FirmwareUnregisterManualUpdateParamsDto),
        response: dtoSchema(FirmwareUnregisterManualUpdateResponseDto),
        permission: {note: 'per-device execute or admin'},
        description: 'Cancel a previously registered manual update.'
    })
    .registerMethod('StartUpdateJob', {
        safety: {operation: 'execute'},
        params: dtoSchema(FirmwareStartUpdateJobParamsDto),
        response: dtoSchema(FirmwareStartUpdateJobResponseDto),
        permission: {note: 'per-device execute or admin'},
        description:
            'Start a backend-owned firmware update job for one or more devices.'
    })
    .registerMethod('CheckForUpdateBulk', {
        safety: {operation: 'read'},
        params: dtoSchema(FirmwareCheckForUpdateBulkParamsDto),
        response: dtoSchema(FirmwareCheckForUpdateBulkResponseDto),
        permission: {note: 'per-device execute; inaccessible devices skipped'},
        description:
            'Check for firmware updates on many devices in one call. Fans out ' +
            'server-side and returns a per-device result (checked/offline/error).'
    })
    .registerMethod('GetAutoUpdateDevices', {
        params: dtoSchema(FirmwareGetAutoUpdateDevicesParamsDto),
        response: dtoSchema(FirmwareAutoUpdateDevicesResponseDto),
        permission: {component: 'devices', operation: 'read'},
        description: 'List devices with auto-update configured.'
    })
    .registerMethod('GetAutoUpdateModes', {
        params: dtoSchema(FirmwareGetAutoUpdateModesParamsDto),
        response: dtoSchema(FirmwareAutoUpdateModesResponseDto),
        permission: {component: 'devices', operation: 'read'},
        description: 'Return the supported auto-update modes.'
    })
    .registerMethod('SetAutoUpdate', {
        params: dtoSchema(FirmwareSetAutoUpdateParamsDto),
        response: SUCCESS_RESPONSE_SCHEMA,
        permission: {component: 'devices', operation: 'update'},
        description: 'Enable or disable auto-update for a single device.'
    })
    .registerMethod('SetAutoUpdateBulk', {
        params: dtoSchema(FirmwareSetAutoUpdateBulkParamsDto),
        response: dtoSchema(FirmwareUpdatedIdsResponseDto),
        permission: {component: 'devices', operation: 'update'},
        description: 'Bulk enable/disable auto-update.'
    })
    .registerMethod('GetAutoUpdateStatus', {
        params: dtoSchema(FirmwareGetAutoUpdateStatusParamsDto),
        response: dtoSchema(FirmwareAutoUpdateStatusResponseDto),
        permission: {component: 'devices', operation: 'read'},
        description: 'Return the current auto-update status for a device.'
    })
    .registerMethod('GetAutoUpdateMode', {
        params: dtoSchema(FirmwareGetAutoUpdateModeParamsDto),
        response: dtoSchema(FirmwareAutoUpdateModeResponseDto),
        permission: {component: 'devices', operation: 'read'},
        description: 'Return the auto-update mode for a device.'
    })
    .registerMethod('SetAutoUpdateMode', {
        params: dtoSchema(FirmwareSetAutoUpdateModeParamsDto),
        response: SUCCESS_RESPONSE_SCHEMA,
        permission: {component: 'devices', operation: 'update'},
        description: 'Set the auto-update mode for a single device.'
    })
    .registerMethod('SetAutoUpdateModeBulk', {
        params: dtoSchema(FirmwareSetAutoUpdateModeBulkParamsDto),
        response: dtoSchema(FirmwareUpdatedIdsResponseDto),
        permission: {component: 'devices', operation: 'update'},
        description: 'Bulk set the auto-update mode for a list of devices.'
    })
    .registerMethod('GetAutoUpdateChannel', {
        safety: {operation: 'read'},
        params: dtoSchema(FirmwareGetAutoUpdateChannelParamsDto),
        response: dtoSchema(FirmwareAutoUpdateChannelResponseDto),
        permission: {note: 'provider-support-only'},
        description: 'Return the global default firmware channel (stable/beta).'
    })
    .registerMethod('SetAutoUpdateChannel', {
        safety: {operation: 'update'},
        params: dtoSchema(FirmwareSetAutoUpdateChannelParamsDto),
        response: SUCCESS_RESPONSE_SCHEMA,
        permission: {note: 'provider-support-only'},
        description:
            'Set the global default firmware channel (stable/beta) for legacy enables.'
    })
    .registerMethod('GetLastAutoUpdateRun', {
        params: dtoSchema(FirmwareGetLastAutoUpdateRunParamsDto),
        response: dtoSchema(FirmwareLastAutoUpdateRunResponseDto),
        permission: {component: 'devices', operation: 'read'},
        description: 'Return metadata for the most recent scheduler run.'
    })
    .registerMethod('TriggerAutoUpdate', {
        safety: {operation: 'execute'},
        params: dtoSchema(FirmwareTriggerAutoUpdateParamsDto),
        response: dtoSchema(FirmwareTriggerAutoUpdateResponseDto),
        permission: {note: 'provider-support-only'},
        description:
            'Check auto-update candidates and enqueue durable firmware update jobs.'
    })
    .registerMethod('ListLibrary', {
        params: dtoSchema(FirmwareListLibraryParamsDto),
        response: dtoSchema(FirmwareListLibraryResponseDto),
        permission: {component: 'devices', operation: 'update'},
        description:
            'List firmware library entries (uploaded binaries + metadata).'
    })
    .registerMethod('CreateUploadTicket', {
        safety: {operation: 'create'},
        params: dtoSchema(FirmwareListLibraryParamsDto),
        response: UPLOAD_TICKET_RESPONSE_SCHEMA,
        permission: {note: 'provider-support-only'},
        description:
            'Mint a short-lived ticket for POST /media/uploadFirmwareFile.'
    })
    .registerMethod('CreateLibraryDownloadUrl', {
        params: dtoSchema(FirmwareCreateLibraryDownloadUrlParamsDto),
        response: dtoSchema(FirmwareCreateLibraryDownloadUrlResponseDto),
        permission: {component: 'devices', operation: 'update'},
        description: 'Mint a 1-hour download URL for a library entry.'
    })
    .registerMethod('UpdateLibraryEntry', {
        safety: {operation: 'update'},
        params: dtoSchema(FirmwareUpdateLibraryEntryParamsDto),
        response: dtoSchema(FirmwareUpdateLibraryEntryResponseDto),
        permission: {note: 'provider-support-only'},
        description: 'Patch metadata on a library entry.'
    })
    .registerMethod('DeleteLibraryEntry', {
        safety: {operation: 'delete'},
        params: dtoSchema(FirmwareDeleteLibraryEntryParamsDto),
        response: dtoSchema(FirmwareDeleteLibraryEntryResponseDto),
        permission: {note: 'provider-support-only'},
        description: 'Delete a library entry by id.'
    })
    .build();
