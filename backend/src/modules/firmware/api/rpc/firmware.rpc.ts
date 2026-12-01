import {FIRMWARE_DESCRIBE} from '@contracts/firmware';
import {
    type FirmwareAutoUpdateChannelResponseDto,
    type FirmwareAutoUpdateModeResponseDto,
    type FirmwareAutoUpdateStatusResponseDto,
    FirmwareCheckForUpdateBulkParamsDto,
    type FirmwareCheckForUpdateBulkResponseDto,
    FirmwareCreateLibraryDownloadUrlParamsDto,
    type FirmwareCreateLibraryDownloadUrlResponseDto,
    FirmwareDeleteLibraryEntryParamsDto,
    type FirmwareDeleteLibraryEntryResponseDto,
    FirmwareGetAutoUpdateChannelParamsDto,
    FirmwareGetAutoUpdateDevicesParamsDto,
    FirmwareGetAutoUpdateModeParamsDto,
    FirmwareGetAutoUpdateModesParamsDto,
    FirmwareGetAutoUpdateStatusParamsDto,
    FirmwareGetLastAutoUpdateRunParamsDto,
    type FirmwareLastAutoUpdateRunResponseDto,
    FirmwareListLibraryParamsDto,
    type FirmwareListLibraryResponseDto,
    FirmwareRegisterManualUpdateParamsDto,
    type FirmwareRegisterManualUpdateResponseDto,
    FirmwareSetAutoUpdateBulkParamsDto,
    FirmwareSetAutoUpdateChannelParamsDto,
    FirmwareSetAutoUpdateModeBulkParamsDto,
    FirmwareSetAutoUpdateModeParamsDto,
    FirmwareSetAutoUpdateParamsDto,
    FirmwareStartUpdateJobParamsDto,
    type FirmwareStartUpdateJobResponseDto,
    FirmwareTriggerAutoUpdateParamsDto,
    type FirmwareTriggerAutoUpdateResponseDto,
    FirmwareUnregisterManualUpdateParamsDto,
    type FirmwareUnregisterManualUpdateResponseDto,
    type FirmwareUpdatedIdsResponseDto,
    FirmwareUpdateLibraryEntryParamsDto,
    type FirmwareUpdateLibraryEntryResponseDto
} from '@contracts/firmware.dto';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';

import {FirmwareAutoUpdateService} from '../../application/services/firmwareAutoUpdate.service';
import {FirmwareAutoUpdateRunService} from '../../application/services/firmwareAutoUpdateRun.service';
import {FirmwareCheckService} from '../../application/services/firmwareCheck.service';
import {FirmwareLibraryService} from '../../application/services/firmwareLibrary.service';
import {FirmwareLockService} from '../../application/services/firmwareLock.service';
import {FirmwareUpdateJobService} from '../../application/services/firmwareUpdateJob.service';
import {FIRMWARE_RPC} from '../dto/firmwareRpc.dto';
import {FIRMWARE_PERMISSION} from '../permissions/firmwareRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';
import type {
    buildListResponse,
    ListResponse
} from '@platform/rpc/utils/listResponse';
import type {AutoUpdateMode} from '../../application/types/firmware.types';

/** Firmware.* RPC methods: validate the call, hand it to a service. */
@RpcController({name: FIRMWARE_RPC.namespace, viewerVisible: true})
export class FirmwareRpc {
    public constructor(
        private readonly library: FirmwareLibraryService,
        private readonly autoUpdate: FirmwareAutoUpdateService,
        private readonly autoUpdateRun: FirmwareAutoUpdateRunService,
        private readonly locks: FirmwareLockService,
        private readonly checks: FirmwareCheckService,
        private readonly updateJobs: FirmwareUpdateJobService
    ) {}

    @NoRecord()
    @RpcMethod(FIRMWARE_RPC.method.Describe)
    @RequirePermission(FIRMWARE_PERMISSION.open)
    public describe(): DescribeOutput {
        return FIRMWARE_DESCRIBE;
    }

    @RpcMethod(FIRMWARE_RPC.method.RegisterManualUpdate, {
        params: FirmwareRegisterManualUpdateParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.executeEveryListedDevice)
    public registerManualUpdate(
        params: FirmwareRegisterManualUpdateParamsDto,
        sender: Caller
    ): FirmwareRegisterManualUpdateResponseDto {
        return this.locks.registerManualUpdate(
            sender,
            params.shellyIDs,
            params.ownerToken,
            params.ttlMs
        );
    }

    @RpcMethod(FIRMWARE_RPC.method.UnregisterManualUpdate, {
        params: FirmwareUnregisterManualUpdateParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.executeEveryListedDevice)
    public unregisterManualUpdate(
        params: FirmwareUnregisterManualUpdateParamsDto,
        sender: Caller
    ): FirmwareUnregisterManualUpdateResponseDto {
        return this.locks.unregisterManualUpdate(
            sender,
            params.shellyIDs,
            params.ownerToken
        );
    }

    @RpcMethod(FIRMWARE_RPC.method.StartUpdateJob, {
        params: FirmwareStartUpdateJobParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.executeEveryListedDevice)
    public async startUpdateJob(
        params: FirmwareStartUpdateJobParamsDto,
        sender: Caller
    ): Promise<FirmwareStartUpdateJobResponseDto> {
        return await this.updateJobs.startUpdateJob(sender, params);
    }

    // A non-mutating bulk check: it skips devices the caller cannot execute and reports each outcome instead of failing the batch.
    @RpcMethod(FIRMWARE_RPC.method.CheckForUpdateBulk, {
        params: FirmwareCheckForUpdateBulkParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.executeDevices)
    public async checkForUpdateBulk(
        params: FirmwareCheckForUpdateBulkParamsDto,
        sender: Caller
    ): Promise<FirmwareCheckForUpdateBulkResponseDto> {
        return await this.checks.checkForUpdateBulk(sender, params.shellyIDs);
    }

    @RpcMethod(FIRMWARE_RPC.method.GetAutoUpdateDevices, {
        params: FirmwareGetAutoUpdateDevicesParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.readDevices)
    public async getAutoUpdateDevices(
        _params: FirmwareGetAutoUpdateDevicesParamsDto,
        sender: Caller
    ): Promise<ReturnType<typeof buildListResponse<string>>> {
        return await this.autoUpdate.enabledDevices(sender);
    }

    @RpcMethod(FIRMWARE_RPC.method.GetAutoUpdateModes, {
        params: FirmwareGetAutoUpdateModesParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.readDevices)
    public async getAutoUpdateModesList(
        _params: FirmwareGetAutoUpdateModesParamsDto,
        sender: Caller
    ): Promise<ListResponse<{shellyID: string; mode: AutoUpdateMode}>> {
        return await this.autoUpdate.modeList(sender);
    }

    @RpcMethod(FIRMWARE_RPC.method.SetAutoUpdate, {
        params: FirmwareSetAutoUpdateParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.deviceUpdate)
    public setAutoUpdate(params: FirmwareSetAutoUpdateParamsDto): {
        success: boolean;
    } {
        return this.autoUpdate.setEnabled(params.shellyID, params.enabled);
    }

    // Bulk writes ask the single-device update question once per id.
    @RpcMethod(FIRMWARE_RPC.method.SetAutoUpdateBulk, {
        params: FirmwareSetAutoUpdateBulkParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.updateDevices)
    public async setAutoUpdateBulk(
        params: FirmwareSetAutoUpdateBulkParamsDto,
        sender: Caller
    ): Promise<FirmwareUpdatedIdsResponseDto> {
        return await this.autoUpdate.setEnabledBulk(
            sender,
            params.shellyIDs,
            params.enabled
        );
    }

    @RpcMethod(FIRMWARE_RPC.method.GetAutoUpdateStatus, {
        params: FirmwareGetAutoUpdateStatusParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.deviceRead)
    public getAutoUpdateStatus(
        params: FirmwareGetAutoUpdateStatusParamsDto
    ): FirmwareAutoUpdateStatusResponseDto {
        return {
            enabled: this.autoUpdate.modeForDevice(params.shellyID) !== 'off'
        };
    }

    @RpcMethod(FIRMWARE_RPC.method.GetAutoUpdateMode, {
        params: FirmwareGetAutoUpdateModeParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.deviceRead)
    public getAutoUpdateMode(
        params: FirmwareGetAutoUpdateModeParamsDto
    ): FirmwareAutoUpdateModeResponseDto {
        return {mode: this.autoUpdate.modeForDevice(params.shellyID)};
    }

    @RpcMethod(FIRMWARE_RPC.method.SetAutoUpdateMode, {
        params: FirmwareSetAutoUpdateModeParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.deviceUpdate)
    public setAutoUpdateMode(params: FirmwareSetAutoUpdateModeParamsDto): {
        success: boolean;
    } {
        return this.autoUpdate.setMode(params.shellyID, params.mode);
    }

    // Bulk writes ask the single-device update question once per id.
    @RpcMethod(FIRMWARE_RPC.method.SetAutoUpdateModeBulk, {
        params: FirmwareSetAutoUpdateModeBulkParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.updateDevices)
    public async setAutoUpdateModeBulk(
        params: FirmwareSetAutoUpdateModeBulkParamsDto,
        sender: Caller
    ): Promise<FirmwareUpdatedIdsResponseDto> {
        return await this.autoUpdate.setModeBulk(
            sender,
            params.shellyIDs,
            params.mode
        );
    }

    // Instance state, not per-tenant: global provider support only.
    @RpcMethod(FIRMWARE_RPC.method.GetAutoUpdateChannel, {
        params: FirmwareGetAutoUpdateChannelParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.crossOrganizations)
    public getAutoUpdateChannel(
        _params: FirmwareGetAutoUpdateChannelParamsDto
    ): FirmwareAutoUpdateChannelResponseDto {
        return {channel: this.autoUpdate.defaultChannel()};
    }

    @RpcMethod(FIRMWARE_RPC.method.SetAutoUpdateChannel, {
        params: FirmwareSetAutoUpdateChannelParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.crossOrganizations)
    public setAutoUpdateChannel(
        params: FirmwareSetAutoUpdateChannelParamsDto
    ): {success: boolean} {
        return this.autoUpdate.setDefaultChannel(params.channel);
    }

    @RpcMethod(FIRMWARE_RPC.method.GetLastAutoUpdateRun, {
        params: FirmwareGetLastAutoUpdateRunParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.readDevices)
    public getLastAutoUpdateRun(
        _params: FirmwareGetLastAutoUpdateRunParamsDto
    ): FirmwareLastAutoUpdateRunResponseDto {
        return this.autoUpdate.lastRun();
    }

    // Enqueues jobs for every eligible device, an instance-wide effect: global provider support only.
    @RpcMethod(FIRMWARE_RPC.method.TriggerAutoUpdate, {
        params: FirmwareTriggerAutoUpdateParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.crossOrganizations)
    public async triggerAutoUpdate(
        _params: FirmwareTriggerAutoUpdateParamsDto
    ): Promise<FirmwareTriggerAutoUpdateResponseDto> {
        return await this.autoUpdateRun.run();
    }

    // Library images are shared: update authority may list and use them; upload, edit and delete stay provider support.
    @RpcMethod(FIRMWARE_RPC.method.ListLibrary, {
        params: FirmwareListLibraryParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.updateDevices)
    public async listLibrary(
        _params: FirmwareListLibraryParamsDto,
        sender: Caller
    ): Promise<FirmwareListLibraryResponseDto> {
        return await this.library.list(sender);
    }

    // Same DTO as ListLibrary until the owner decides (issues-open.md).
    @NoRecord()
    @RpcMethod(FIRMWARE_RPC.method.CreateUploadTicket, {
        params: FirmwareListLibraryParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.crossOrganizations)
    public async createUploadTicket(
        _params: FirmwareListLibraryParamsDto,
        sender: Caller
    ): Promise<{uploadTicket: string; expiresAt: string}> {
        return await this.library.createUploadTicket(sender);
    }

    @RpcMethod(FIRMWARE_RPC.method.CreateLibraryDownloadUrl, {
        params: FirmwareCreateLibraryDownloadUrlParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.updateDevices)
    public async createLibraryDownloadUrl(
        params: FirmwareCreateLibraryDownloadUrlParamsDto
    ): Promise<FirmwareCreateLibraryDownloadUrlResponseDto> {
        return await this.library.createDownloadUrl(params.id);
    }

    @RpcMethod(FIRMWARE_RPC.method.UpdateLibraryEntry, {
        params: FirmwareUpdateLibraryEntryParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.crossOrganizations)
    public async updateLibraryEntry(
        params: FirmwareUpdateLibraryEntryParamsDto
    ): Promise<FirmwareUpdateLibraryEntryResponseDto> {
        return await this.library.updateEntry(params);
    }

    @RpcMethod(FIRMWARE_RPC.method.DeleteLibraryEntry, {
        params: FirmwareDeleteLibraryEntryParamsDto
    })
    @RequirePermission(FIRMWARE_PERMISSION.crossOrganizations)
    public async deleteLibraryEntry(
        params: FirmwareDeleteLibraryEntryParamsDto
    ): Promise<FirmwareDeleteLibraryEntryResponseDto> {
        return await this.library.deleteEntry(params.id);
    }
}
