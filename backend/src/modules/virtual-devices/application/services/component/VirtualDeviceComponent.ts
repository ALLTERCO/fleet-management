import {Injectable} from '@nestjs/common';

import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import Component from '../../../../../platform/rpc/component/Component';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    BLUETOOTH_CANDIDATE_LIST_PARAMS_SCHEMA,
    BLUETOOTH_DEVICE_LIST_PARAMS_SCHEMA,
    BLUETOOTH_UPDATE_PARAMS_SCHEMA,
    type BluetoothDeviceCandidateDto,
    type BluetoothDeviceCandidateListParams,
    type BluetoothDeviceDto,
    type BluetoothDeviceListParams,
    type BluetoothUpdateParams,
    VIRTUAL_DEVICE_BINDING_LIST_SOURCES_PARAMS_SCHEMA,
    VIRTUAL_DEVICE_COMMAND_INVOKE_PARAMS_SCHEMA,
    VIRTUAL_DEVICE_CREATE_PARAMS_SCHEMA,
    VIRTUAL_DEVICE_DESCRIBE,
    VIRTUAL_DEVICE_DRAFT_PREVIEW_PARAMS_SCHEMA,
    VIRTUAL_DEVICE_EXTRACTION_CREATE_PARAMS_SCHEMA,
    VIRTUAL_DEVICE_HISTORY_READ_ROLE_PARAMS_SCHEMA,
    VIRTUAL_DEVICE_LIST_PARAMS_SCHEMA,
    VIRTUAL_DEVICE_MANIFEST_APPLY_PARAMS_SCHEMA,
    VIRTUAL_DEVICE_MANIFEST_EXPORT_PARAMS_SCHEMA,
    VIRTUAL_DEVICE_MANIFEST_PLAN_PARAMS_SCHEMA,
    VIRTUAL_DEVICE_MANIFEST_VALIDATE_PARAMS_SCHEMA,
    VIRTUAL_DEVICE_PROFILE_LIST_PARAMS_SCHEMA,
    VIRTUAL_DEVICE_PROFILE_MATCH_SOURCES_PARAMS_SCHEMA,
    VIRTUAL_DEVICE_PROFILE_SUGGEST_PARAMS_SCHEMA,
    VIRTUAL_DEVICE_UPDATE_PARAMS_SCHEMA,
    type VirtualDeviceBindingListSourcesParams,
    type VirtualDeviceCommandInvokeParams,
    type VirtualDeviceCreateParams,
    type VirtualDeviceDraftPreviewParams,
    type VirtualDeviceExtractionCreateParams,
    type VirtualDeviceHistoryReadRoleParams,
    type VirtualDeviceListParams,
    type VirtualDeviceManifestExportParams,
    type VirtualDeviceManifestParams,
    type VirtualDeviceManifestPlanDto,
    type VirtualDeviceProfileListParams,
    type VirtualDeviceProfileMatchSourcesParams,
    type VirtualDeviceProfileSuggestParams,
    type VirtualDeviceUpdateParams
} from '../../../../../types/api/virtualdevice';
import {
    BluetoothDeleteParamsSchemaDto,
    BluetoothDeviceGetParamsSchemaDto,
    BluetoothKeyClearParamsSchemaDto,
    BluetoothKeySetRefParamsSchemaDto,
    BluetoothPromoteFromGatewayParamsSchemaDto,
    BluetoothTransportListParamsSchemaDto,
    BluetoothTransportSetPrimaryParamsSchemaDto,
    VirtualDeviceBindingListParamsSchemaDto,
    VirtualDeviceBindingRetireParamsSchemaDto,
    VirtualDeviceDeleteParamsSchemaDto,
    VirtualDeviceExtractionPreviewParamsSchemaDto,
    VirtualDeviceExtractionReplacementPreviewParamsSchemaDto,
    VirtualDeviceGetParamsSchemaDto,
    VirtualDeviceHistoryBackfillParamsSchemaDto,
    VirtualDeviceHistoryReadProvenanceParamsSchemaDto,
    VirtualDeviceProfileCreateParamsSchemaDto,
    VirtualDeviceProfileUpdateParamsSchemaDto,
    VirtualDeviceReplacementReportParamsSchemaDto
} from '../../../../../types/api/virtualdevice.params.dto';
import {
    VirtualDeviceBindingCreateParamsSchemaDto,
    VirtualDeviceBindingReplaceParamsSchemaDto,
    VirtualDeviceBindingValidateDraftParamsSchemaDto,
    VirtualDeviceProfileValidateParamsSchemaDto
} from '../../../../../types/api/virtualdevice.params2.dto';
import {DevicesEventsFacade} from '../../../../devices/public/facade/devices.events.facade';
import {IdentityAccessFacade} from '../../../../identity-access/public/facade/identityAccess.facade';
import {
    createVirtualDeviceBinding,
    listVirtualDeviceBindingSources,
    listVirtualDeviceBindings,
    previewVirtualDeviceDraft,
    replaceVirtualDeviceBinding,
    retireVirtualDeviceBinding,
    validateVirtualDeviceBindingDraft
} from '../../../adapters/repositories/virtualDevice/bindingRepository';
import {
    clearBluetoothKeyRef as clearBluetoothKeyRefRepository,
    deleteBluetoothDevice,
    getBluetoothDevice,
    listBluetoothCandidates,
    listBluetoothDevices,
    listBluetoothTransports,
    promoteBluetoothFromGateway,
    setBluetoothKeyRef as setBluetoothKeyRefRepository,
    setPrimaryBluetoothTransport as setPrimaryBluetoothTransportRepository,
    updateBluetoothDecoration
} from '../../../adapters/repositories/virtualDevice/bluetoothRepository';
import {
    createExtractedDevice,
    previewExtractedDevice,
    previewExtractionReplacement
} from '../../../adapters/repositories/virtualDevice/extractionRepository';
import {
    readVirtualDeviceRoleHistory,
    readVirtualDeviceRoleProvenance
} from '../../../adapters/repositories/virtualDevice/historyRepository';
import {
    VirtualDeviceManifestRepository,
    validateVirtualDeviceManifest
} from '../../../adapters/repositories/virtualDevice/manifestRepository';
import {
    createPerOrgProfile,
    listVirtualDeviceProfiles,
    updatePerOrgProfile,
    validateProfileRoles
} from '../../../adapters/repositories/virtualDevice/profileRepository';
import {assertNodeRedServiceMayCall} from '../ports/nodeRedGuard.slot';
import {issueVisualAssetUploadTicket} from '../ports/visualAssets.slot';
import {runVirtualDeviceMutation} from '../virtualDevice/accessInvalidation';
import {applyProfileVisualDefaults} from '../virtualDevice/applyProfileVisualDefaults';
import {unpairBluetoothFromGateways} from '../virtualDevice/bluetoothGatewayUnpair';
import {VirtualDeviceCommandRouter} from '../virtualDevice/commandRouter';
import {backfillVirtualDeviceHistory} from '../virtualDevice/historyBackfill';
import {matchVirtualDeviceProfileSources} from '../virtualDevice/profileMatchSources';
import {suggestVirtualDeviceProfileForDevice} from '../virtualDevice/profileSuggestForDevice';
import {readVirtualDeviceReplacementReport} from '../virtualDevice/replacementReport';
import {
    createVirtualDevice,
    deleteVirtualDevice,
    getVirtualDevice,
    listVirtualDevices,
    updateVirtualDevice
} from '../virtualDevice/repository';
import {
    filterReadableDeviceIds,
    filterReadableVirtualDeviceIds,
    redactUnreadableBluetoothGateways,
    redactUnreadableTransportGateways,
    requireDeviceReads,
    requireVirtualDeviceSourceReads,
    requireVirtualSourceReads
} from '../virtualDevice/sourceAccessPolicy';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

const VIRTUAL_DEVICE_INVENTORY_SOURCE = 'virtual';
const BLUETOOTH_DEVICE_INVENTORY_SOURCE = 'bluetooth';

@Injectable()
export default class VirtualDeviceComponent extends Component {
    constructor(
        private readonly manifestRepository: VirtualDeviceManifestRepository,
        private readonly identityAccess: IdentityAccessFacade,
        private readonly commandRouter: VirtualDeviceCommandRouter,
        private readonly devicesEvents: DevicesEventsFacade
    ) {
        super('virtualdevice', {
            set_config_methods: false,
            auto_apply_config: false,
            viewer_visible: true
        });
    }

    // Permission checks: Component runs each one with the component as `this`.
    private static canAttemptManifestApply(
        this: VirtualDeviceComponent,
        sender: Caller
    ): boolean {
        return sender.canWrite();
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    protected override getComponentName() {
        return 'devices' as const;
    }

    protected override extractItemId(
        params?: Record<string, unknown>
    ): string | number | undefined {
        return typeof params?.externalId === 'string'
            ? params.externalId
            : super.extractItemId(params);
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return VIRTUAL_DEVICE_DESCRIBE;
    }

    @Component.Expose('Create')
    @Component.CrudPermission('devices', 'create')
    async create(params: unknown, sender: Caller): Promise<unknown> {
        const p = validateOrThrow<VirtualDeviceCreateParams>(
            params,
            VIRTUAL_DEVICE_CREATE_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender, p);
        const withDefaults = await applyProfileVisualDefaults(
            organizationId,
            p
        );
        await requireVirtualSourceReads(
            sender,
            (withDefaults.bindings ?? []).map(
                (binding) => binding.source.deviceExternalId
            )
        );
        const device = await runVirtualDeviceMutation(organizationId, () =>
            createVirtualDevice({
                ...withDefaults,
                organizationId,
                actorId:
                    sender.getUser()?.username ?? sender.getUserId() ?? null
            })
        );
        this.devicesEvents.emitDeviceCreated({
            externalId: device.externalId,
            source: VIRTUAL_DEVICE_INVENTORY_SOURCE,
            orgId: organizationId
        });
        return device;
    }

    @Component.Expose('Get', {params: VirtualDeviceGetParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.externalId)
    async get(
        p: VirtualDeviceGetParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        const row = await getVirtualDevice(organizationId, p.externalId);
        if (!row) throw RpcError.NotFound('virtual_device', p.externalId);
        await requireVirtualDeviceSourceReads(organizationId, sender, [
            p.externalId
        ]);
        return row;
    }

    @Component.Expose('List')
    @Component.CrudPermission('devices', 'read')
    async list(params: unknown, sender: Caller): Promise<unknown> {
        const p = validateOrThrow<VirtualDeviceListParams>(
            params,
            VIRTUAL_DEVICE_LIST_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender, p);
        return listReadableVirtualDevicePage(organizationId, p, sender);
    }

    @Component.Expose('Update')
    @Component.CrudPermission('devices', 'update', (p) => p?.externalId)
    async update(params: unknown, sender: Caller): Promise<unknown> {
        const p = validateOrThrow<VirtualDeviceUpdateParams>(
            params,
            VIRTUAL_DEVICE_UPDATE_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender);
        const device = await runVirtualDeviceMutation(organizationId, () =>
            updateVirtualDevice(organizationId, p)
        );
        this.devicesEvents.emitDeviceUpdated({
            externalId: device.externalId,
            source: VIRTUAL_DEVICE_INVENTORY_SOURCE,
            orgId: organizationId
        });
        return device;
    }

    @Component.Expose('Delete', {params: VirtualDeviceDeleteParamsSchemaDto})
    @Component.CrudPermission('devices', 'delete', (p) => p?.externalId)
    async delete(
        p: VirtualDeviceDeleteParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        const result = await runVirtualDeviceMutation(organizationId, () =>
            deleteVirtualDevice(organizationId, p)
        );
        this.devicesEvents.emitDeviceDeleted({
            externalId: p.externalId,
            source: VIRTUAL_DEVICE_INVENTORY_SOURCE,
            orgId: organizationId
        });
        return result;
    }

    @Component.Expose('Extraction.Preview', {
        params: VirtualDeviceExtractionPreviewParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.hostExternalId)
    async previewExtraction(
        p: VirtualDeviceExtractionPreviewParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender, p);
        return previewExtractedDevice(organizationId, p);
    }

    @Component.Expose('Extraction.Create')
    @Component.CrudPermission('devices', 'create')
    async createExtraction(params: unknown, sender: Caller): Promise<unknown> {
        const p = validateOrThrow<VirtualDeviceExtractionCreateParams>(
            params,
            VIRTUAL_DEVICE_EXTRACTION_CREATE_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender, p);
        await requireVirtualSourceReads(sender, [p.hostExternalId]);
        const withDefaults = await applyProfileVisualDefaults(
            organizationId,
            p
        );
        const device = await runVirtualDeviceMutation(organizationId, () =>
            createExtractedDevice(
                organizationId,
                withDefaults,
                sender.getUser()?.username ?? sender.getUserId() ?? null
            )
        );
        this.devicesEvents.emitDeviceCreated({
            externalId: device.externalId,
            source: VIRTUAL_DEVICE_INVENTORY_SOURCE,
            orgId: organizationId
        });
        return device;
    }

    @Component.Expose('Extraction.ReplacementPreview', {
        params: VirtualDeviceExtractionReplacementPreviewParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.externalId)
    async previewExtractionReplacement(
        p: VirtualDeviceExtractionReplacementPreviewParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        await requireDeviceReads(sender, [p.externalId, p.newHostExternalId]);
        return previewExtractionReplacement(organizationId, p, (sourceIds) =>
            requireDeviceReads(sender, sourceIds)
        );
    }

    @Component.Expose('Profile.List')
    @Component.CrudPermission('devices', 'read')
    async listProfiles(params: unknown, sender: Caller): Promise<unknown> {
        const p = validateOrThrow<VirtualDeviceProfileListParams>(
            params ?? {},
            VIRTUAL_DEVICE_PROFILE_LIST_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender, p);
        return listVirtualDeviceProfiles(organizationId, p);
    }

    @Component.Expose('Profile.Create', {
        params: VirtualDeviceProfileCreateParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'create')
    async createProfile(
        p: VirtualDeviceProfileCreateParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        // RPC callers always target their own org; null is seeder-only.
        const organizationId = requireOrganizationId(sender, {
            organizationId: p.organizationId ?? undefined
        });
        return createPerOrgProfile({...p, organizationId});
    }

    @Component.Expose('Profile.Update', {
        params: VirtualDeviceProfileUpdateParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update')
    async updateProfile(
        p: VirtualDeviceProfileUpdateParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender, {
            organizationId: p.organizationId ?? undefined
        });
        return updatePerOrgProfile(organizationId, p);
    }

    @Component.Expose('Profile.Validate', {
        params: VirtualDeviceProfileValidateParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read')
    validateProfile(p: VirtualDeviceProfileValidateParamsSchemaDto): unknown {
        return validateProfileRoles(p.roles);
    }

    @Component.Expose('Profile.MatchSources')
    @Component.CrudPermission('devices', 'read')
    async matchProfileSources(
        params: unknown,
        sender: Caller
    ): Promise<unknown> {
        const p = validateOrThrow<VirtualDeviceProfileMatchSourcesParams>(
            params ?? {},
            VIRTUAL_DEVICE_PROFILE_MATCH_SOURCES_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender, p);
        return matchVirtualDeviceProfileSources(organizationId, p, {
            queryRows: PostgresProvider.queryRows,
            filterAccessible: this.identityAccess.canCrossOrganizationBoundary(
                sender
            )
                ? undefined
                : (externalIds) =>
                      sender.filterAccessibleDevices([...externalIds])
        });
    }

    @Component.Expose('Profile.SuggestFromDevice')
    @Component.CrudPermission('devices', 'read', (p) => p?.deviceExternalId)
    async suggestProfileForDevice(
        params: unknown,
        sender: Caller
    ): Promise<unknown> {
        const p = validateOrThrow<VirtualDeviceProfileSuggestParams>(
            params,
            VIRTUAL_DEVICE_PROFILE_SUGGEST_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender, p);
        return suggestVirtualDeviceProfileForDevice(organizationId, p);
    }

    @Component.Expose('Binding.List', {
        params: VirtualDeviceBindingListParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.externalId)
    async listBindings(
        p: VirtualDeviceBindingListParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        await requireVirtualDeviceSourceReads(
            organizationId,
            sender,
            [p.externalId],
            true
        );
        return listVirtualDeviceBindings(organizationId, p);
    }

    @Component.Expose('Binding.ListSources')
    @Component.CrudPermission('devices', 'read')
    async listBindingSources(
        params: unknown,
        sender: Caller
    ): Promise<unknown> {
        const p = validateOrThrow<VirtualDeviceBindingListSourcesParams>(
            params ?? {},
            VIRTUAL_DEVICE_BINDING_LIST_SOURCES_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender, p);
        const page = await listVirtualDeviceBindingSources(organizationId, {
            ...p,
            limit: 0,
            offset: 0
        });
        const accessible = await sender.filterAccessibleDevices(
            page.items.map((item) => item.deviceExternalId)
        );
        const allItems = page.items.filter((item) =>
            accessible.has(item.deviceExternalId)
        );
        const limit = p.limit ?? 200;
        const offset = p.offset ?? 0;
        const items =
            limit === 0
                ? allItems.slice(offset)
                : allItems.slice(offset, offset + limit);
        return {
            items,
            total: allItems.length,
            limit,
            offset,
            has_more: limit !== 0 && offset + items.length < allItems.length
        };
    }

    @Component.Expose('Binding.ValidateDraft', {
        params: VirtualDeviceBindingValidateDraftParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.externalId)
    async validateBindingDraft(
        p: VirtualDeviceBindingValidateDraftParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        await requireVirtualSourceReads(
            sender,
            p.bindings.map((binding) => binding.source.deviceExternalId)
        );
        return validateVirtualDeviceBindingDraft(organizationId, p);
    }

    @Component.Expose('Draft.Preview')
    @Component.CrudPermission('devices', 'read')
    async previewDraft(params: unknown, sender: Caller): Promise<unknown> {
        const p = validateOrThrow<VirtualDeviceDraftPreviewParams>(
            params,
            VIRTUAL_DEVICE_DRAFT_PREVIEW_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender, p.device);
        await requireVirtualSourceReads(
            sender,
            p.bindings.map((binding) => binding.source.deviceExternalId)
        );
        return previewVirtualDeviceDraft(organizationId, p);
    }

    @Component.Expose('Binding.Create', {
        params: VirtualDeviceBindingCreateParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.externalId)
    async createBinding(
        p: VirtualDeviceBindingCreateParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        await requireVirtualSourceReads(sender, [p.source.deviceExternalId]);
        const binding = await runVirtualDeviceMutation(organizationId, () =>
            createVirtualDeviceBinding(
                organizationId,
                p,
                sender.getUser()?.username ?? sender.getUserId() ?? null
            )
        );
        this.devicesEvents.emitDeviceRelationshipChanged({
            externalId: p.externalId,
            orgId: organizationId,
            reason: 'VirtualDevice.Binding.Create'
        });
        return binding;
    }

    @Component.Expose('Binding.Replace', {
        params: VirtualDeviceBindingReplaceParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.externalId)
    async replaceBinding(
        p: VirtualDeviceBindingReplaceParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        await requireVirtualSourceReads(sender, [p.source.deviceExternalId]);
        await requireVirtualDeviceSourceReads(organizationId, sender, [
            p.externalId
        ]);
        const binding = await runVirtualDeviceMutation(organizationId, () =>
            replaceVirtualDeviceBinding(
                organizationId,
                p,
                sender.getUser()?.username ?? sender.getUserId() ?? null
            )
        );
        this.devicesEvents.emitDeviceRelationshipChanged({
            externalId: p.externalId,
            orgId: organizationId,
            reason: 'VirtualDevice.Binding.Replace'
        });
        return binding;
    }

    @Component.Expose('Binding.Retire', {
        params: VirtualDeviceBindingRetireParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.externalId)
    async retireBinding(
        p: VirtualDeviceBindingRetireParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        await requireVirtualDeviceSourceReads(organizationId, sender, [
            p.externalId
        ]);
        const binding = await runVirtualDeviceMutation(organizationId, () =>
            retireVirtualDeviceBinding(
                organizationId,
                p,
                sender.getUser()?.username ?? sender.getUserId() ?? null
            )
        );
        this.devicesEvents.emitDeviceRelationshipChanged({
            externalId: p.externalId,
            orgId: organizationId,
            reason: 'VirtualDevice.Binding.Retire'
        });
        return binding;
    }

    @Component.NoAudit
    @Component.Expose('Command.Invoke')
    @Component.CrudPermission('devices', 'execute', (p) => p?.externalId)
    async invokeCommand(params: unknown, sender: Caller): Promise<unknown> {
        const p = validateOrThrow<VirtualDeviceCommandInvokeParams>(
            params,
            VIRTUAL_DEVICE_COMMAND_INVOKE_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender);
        return this.commandRouter.invokeVirtualDeviceRoleCommand(
            organizationId,
            p,
            {
                actorId:
                    sender.getUser()?.username ?? sender.getUserId() ?? null,
                organizationId,
                ipAddress: sender.getSourceIp(),
                authorizeSource: (deviceExternalId) =>
                    this.identityAccess
                        .requireComponentPermissionAsync(
                            sender,
                            'devices',
                            'execute',
                            deviceExternalId
                        )
                        .then(() => undefined),
                authorizeDeviceCall: (call) =>
                    assertNodeRedServiceMayCall(sender, call)
            }
        );
    }

    @Component.Expose('History.ReadRole')
    @Component.CrudPermission('devices', 'read', (p) => p?.externalId)
    async readRoleHistory(params: unknown, sender: Caller): Promise<unknown> {
        const p = validateOrThrow<VirtualDeviceHistoryReadRoleParams>(
            params,
            VIRTUAL_DEVICE_HISTORY_READ_ROLE_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender);
        await requireVirtualDeviceSourceReads(
            organizationId,
            sender,
            [p.externalId],
            {
                includeHistorical: true,
                roleKey: p.roleKey,
                window: {from: p.from, to: p.to}
            }
        );
        return readVirtualDeviceRoleHistory(organizationId, p);
    }

    @Component.Expose('History.ReadProvenance', {
        params: VirtualDeviceHistoryReadProvenanceParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.externalId)
    async readRoleProvenance(
        p: VirtualDeviceHistoryReadProvenanceParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        await requireVirtualDeviceSourceReads(
            organizationId,
            sender,
            [p.externalId],
            {
                includeHistorical: true,
                roleKey: p.roleKey,
                window: {from: p.from, to: p.to}
            }
        );
        return readVirtualDeviceRoleProvenance(organizationId, p);
    }

    @Component.Expose('History.Backfill', {
        params: VirtualDeviceHistoryBackfillParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.externalId)
    async backfillHistory(
        p: VirtualDeviceHistoryBackfillParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        await requireVirtualDeviceSourceReads(
            organizationId,
            sender,
            [p.externalId],
            {
                includeHistorical: true,
                roleKey: p.roleKey,
                window: {from: p.from, to: p.to}
            }
        );
        return backfillVirtualDeviceHistory(organizationId, p);
    }

    @Component.Expose('Binding.ReplacementReport', {
        params: VirtualDeviceReplacementReportParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.externalId)
    async readReplacementReport(
        p: VirtualDeviceReplacementReportParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        await requireVirtualDeviceSourceReads(
            organizationId,
            sender,
            [p.externalId],
            true
        );
        return readVirtualDeviceReplacementReport(organizationId, p);
    }

    @Component.Expose('Manifest.Validate')
    @Component.CrudPermission('devices', 'read')
    validateManifest(params: unknown): unknown {
        const p = validateOrThrow<VirtualDeviceManifestParams>(
            params,
            VIRTUAL_DEVICE_MANIFEST_VALIDATE_PARAMS_SCHEMA
        );
        return validateVirtualDeviceManifest(p.manifest);
    }

    @Component.Expose('Manifest.Export')
    @Component.CrudPermission('devices', 'read')
    async exportManifest(params: unknown, sender: Caller): Promise<unknown> {
        const p = validateOrThrow<VirtualDeviceManifestExportParams>(
            params ?? {},
            VIRTUAL_DEVICE_MANIFEST_EXPORT_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender, p);
        const candidates =
            p.externalIds ??
            (
                await listVirtualDevices(organizationId, {
                    limit: 0,
                    offset: 0
                })
            ).items.map((item) => item.externalId);
        const readable = await filterReadableVirtualDeviceIds(
            organizationId,
            sender,
            candidates
        );
        return this.manifestRepository.exportVirtualDeviceManifest(
            organizationId,
            candidates.filter((externalId) => readable.has(externalId))
        );
    }

    @Component.Expose('Manifest.Plan')
    @Component.CrudPermission('devices', 'read')
    async planManifest(params: unknown, sender: Caller): Promise<unknown> {
        const p = validateOrThrow<VirtualDeviceManifestParams>(
            params,
            VIRTUAL_DEVICE_MANIFEST_PLAN_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender);
        await this.#authorizeManifestDevices(sender, p);
        return this.manifestRepository.planVirtualDeviceManifest(
            organizationId,
            p.manifest
        );
    }

    @Component.Expose('Manifest.Apply')
    @Component.CheckPermissions(VirtualDeviceComponent.canAttemptManifestApply)
    async applyManifest(params: unknown, sender: Caller): Promise<unknown> {
        const p = validateOrThrow<VirtualDeviceManifestParams>(
            params,
            VIRTUAL_DEVICE_MANIFEST_APPLY_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender);
        await this.#authorizeManifestApply(sender, p, organizationId);
        return runVirtualDeviceMutation(organizationId, () =>
            this.manifestRepository.applyVirtualDeviceManifest(
                organizationId,
                p.manifest,
                sender.getUser()?.username ?? sender.getUserId() ?? null
            )
        );
    }

    @Component.Expose('Bluetooth.Candidate.List')
    @Component.CrudPermission('devices', 'read')
    async listBluetoothCandidateDevices(
        params: unknown,
        sender: Caller
    ): Promise<unknown> {
        const p = validateOrThrow<BluetoothDeviceCandidateListParams>(
            params ?? {},
            BLUETOOTH_CANDIDATE_LIST_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender, p);
        return listReadableBluetoothCandidatePage(organizationId, p, sender);
    }

    @Component.Expose('Bluetooth.PromoteFromGateway', {
        params: BluetoothPromoteFromGatewayParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'create')
    async promoteBluetoothDevice(
        p: BluetoothPromoteFromGatewayParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender, p);
        await requireDeviceReads(sender, [p.gatewayExternalId]);
        const device = await runVirtualDeviceMutation(organizationId, () =>
            promoteBluetoothFromGateway(
                organizationId,
                p,
                sender.getUser()?.username ?? sender.getUserId() ?? null
            )
        );
        this.devicesEvents.emitDeviceCreated({
            externalId: device.externalId,
            source: BLUETOOTH_DEVICE_INVENTORY_SOURCE,
            orgId: organizationId
        });
        return redactBluetoothDevice(sender, device);
    }

    @Component.Expose('Bluetooth.List')
    @Component.CrudPermission('devices', 'read')
    async listBluetooth(params: unknown, sender: Caller): Promise<unknown> {
        const p = validateOrThrow<BluetoothDeviceListParams>(
            params ?? {},
            BLUETOOTH_DEVICE_LIST_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender, p);
        return listReadableBluetoothDevicePage(organizationId, p, sender);
    }

    @Component.Expose('Bluetooth.Get', {
        params: BluetoothDeviceGetParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.externalId)
    async getBluetooth(
        p: BluetoothDeviceGetParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        const row = await getBluetoothDevice(organizationId, p.externalId);
        if (!row) throw RpcError.NotFound('bluetooth_device', p.externalId);
        return redactBluetoothDevice(sender, row);
    }

    @Component.Expose('Bluetooth.Delete', {
        params: BluetoothDeleteParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'delete', (p) => p?.externalId)
    async deleteBluetooth(
        p: BluetoothDeleteParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        if (p.unpairFromGateway !== false) {
            await unpairBluetoothFromGateways(organizationId, p, (gatewayIds) =>
                this.identityAccess.assertDeviceUpdateAccess(sender, gatewayIds)
            );
        }
        const result = await runVirtualDeviceMutation(organizationId, () =>
            deleteBluetoothDevice(organizationId, p)
        );
        this.devicesEvents.emitDeviceDeleted({
            externalId: p.externalId,
            source: BLUETOOTH_DEVICE_INVENTORY_SOURCE,
            orgId: organizationId
        });
        return result;
    }

    @Component.NoAudit
    @Component.Expose('Image.CreateUploadTicket', {
        params: VirtualDeviceGetParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.externalId)
    async createVirtualImageUploadTicket(
        p: VirtualDeviceGetParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        const device = await getVirtualDevice(organizationId, p.externalId);
        if (!device) throw RpcError.NotFound('virtual_device', p.externalId);
        return issueVisualAssetUploadTicket(sender, {
            resourceKind: 'virtual-device',
            resourceId: p.externalId
        });
    }

    @Component.Expose('Bluetooth.Transport.List', {
        params: BluetoothTransportListParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.externalId)
    async listBluetoothTransport(
        p: BluetoothTransportListParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        const {items} = await listBluetoothTransports(
            organizationId,
            p.externalId
        );
        return {items: await redactUnreadableTransportGateways(sender, items)};
    }

    @Component.Expose('Bluetooth.Transport.SetPrimary', {
        params: BluetoothTransportSetPrimaryParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.externalId)
    async setPrimaryBluetoothTransport(
        p: BluetoothTransportSetPrimaryParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        const outcome = await setPrimaryBluetoothTransportRepository(
            organizationId,
            p
        );
        const primaryGateway =
            outcome.items.find((transport) => transport.primary)
                ?.shellyDeviceExternalId ?? undefined;
        // Cached routes on both gateways still name the old primary.
        this.devicesEvents.emitDeviceUpdated({
            externalId: p.externalId,
            source: BLUETOOTH_DEVICE_INVENTORY_SOURCE,
            orgId: organizationId,
            gatewayExternalId: primaryGateway,
            staleRouteGatewayExternalIds:
                outcome.previousPrimaryGatewayExternalIds.filter(
                    (gateway) => gateway !== primaryGateway
                )
        });
        return {
            items: await redactUnreadableTransportGateways(
                sender,
                outcome.items
            )
        };
    }

    @Component.Expose('Bluetooth.Key.SetRef', {
        params: BluetoothKeySetRefParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.externalId)
    async setBluetoothKeyRef(
        p: BluetoothKeySetRefParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        return redactBluetoothDevice(
            sender,
            await setBluetoothKeyRefRepository(
                organizationId,
                p,
                sender.getUser()?.username ?? sender.getUserId() ?? null
            )
        );
    }

    @Component.Expose('Bluetooth.Key.Clear', {
        params: BluetoothKeyClearParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.externalId)
    async clearBluetoothKeyRef(
        p: BluetoothKeyClearParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        const result = await clearBluetoothKeyRefRepository(
            organizationId,
            p,
            sender.getUser()?.username ?? sender.getUserId() ?? null
        );
        this.devicesEvents.emitDeviceRelationshipChanged({
            externalId: p.externalId,
            orgId: organizationId,
            reason: 'Bluetooth.Key.Clear'
        });
        return redactBluetoothDevice(sender, result);
    }

    @Component.Expose('Bluetooth.Update')
    @Component.CrudPermission('devices', 'update', (p) => p?.externalId)
    async updateBluetoothDecoration(
        params: unknown,
        sender: Caller
    ): Promise<unknown> {
        const p = validateOrThrow<BluetoothUpdateParams>(
            params,
            BLUETOOTH_UPDATE_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender);
        const device = await updateBluetoothDecoration(organizationId, p);
        this.devicesEvents.emitDeviceUpdated({
            externalId: device.externalId,
            source: BLUETOOTH_DEVICE_INVENTORY_SOURCE,
            orgId: organizationId
        });
        return redactBluetoothDevice(sender, device);
    }

    @Component.NoAudit
    @Component.Expose('Bluetooth.Image.CreateUploadTicket', {
        params: BluetoothDeviceGetParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.externalId)
    async createBluetoothImageUploadTicket(
        p: BluetoothDeviceGetParamsSchemaDto,
        sender: Caller
    ): Promise<unknown> {
        const organizationId = requireOrganizationId(sender);
        const device = await getBluetoothDevice(organizationId, p.externalId);
        if (!device) throw RpcError.NotFound('bluetooth_device', p.externalId);
        return issueVisualAssetUploadTicket(sender, {
            resourceKind: 'bluetooth-device',
            resourceId: p.externalId
        });
    }

    async #authorizeManifestDevices(
        sender: Caller,
        params: VirtualDeviceManifestParams
    ): Promise<void> {
        for (const externalId of manifestDeviceIds(params)) {
            await this.identityAccess.requireComponentPermissionAsync(
                sender,
                'devices',
                'read',
                externalId
            );
        }
    }

    async #authorizeManifestApply(
        sender: Caller,
        params: VirtualDeviceManifestParams,
        organizationId: string
    ): Promise<void> {
        await this.#authorizeManifestSourceReads(sender, params);
        const plan = await this.manifestRepository.planVirtualDeviceManifest(
            organizationId,
            params.manifest
        );
        if (!plan.valid) return;
        await this.#authorizeManifestPlanChanges(sender, plan);
    }

    async #authorizeManifestSourceReads(
        sender: Caller,
        params: VirtualDeviceManifestParams
    ): Promise<void> {
        for (const externalId of manifestSourceDeviceIds(params)) {
            await this.identityAccess.requireComponentPermissionAsync(
                sender,
                'devices',
                'read',
                externalId
            );
        }
    }

    async #authorizeManifestPlanChanges(
        sender: Caller,
        plan: VirtualDeviceManifestPlanDto
    ): Promise<void> {
        for (const change of plan.changes) {
            if (change.resourceType === 'profile') {
                if (change.action === 'create') {
                    await this.identityAccess.requireComponentPermissionAsync(
                        sender,
                        'devices',
                        'create'
                    );
                }
                continue;
            }
            if (change.resourceType === 'device') {
                await this.identityAccess.requireComponentPermissionAsync(
                    sender,
                    'devices',
                    change.action === 'create' ? 'create' : 'update',
                    change.ref
                );
                continue;
            }
            await this.identityAccess.requireComponentPermissionAsync(
                sender,
                'devices',
                'update',
                manifestBindingTargetId(change.ref)
            );
        }
    }
}

function manifestDeviceIds(params: VirtualDeviceManifestParams): string[] {
    const ids = new Set<string>();
    for (const device of params.manifest.spec.devices ?? []) {
        ids.add(device.externalId);
    }
    for (const binding of params.manifest.spec.bindings ?? []) {
        ids.add(binding.externalId);
        ids.add(binding.source.deviceExternalId);
    }
    return [...ids].sort();
}

function manifestSourceDeviceIds(
    params: VirtualDeviceManifestParams
): string[] {
    const remap = params.manifest.spec.remap?.sources ?? {};
    const ids = new Set<string>();
    for (const binding of params.manifest.spec.bindings ?? []) {
        ids.add(
            remap[binding.source.deviceExternalId] ??
                binding.source.deviceExternalId
        );
    }
    return [...ids].sort();
}

function manifestBindingTargetId(ref: string): string {
    return ref.split(':', 1)[0] ?? ref;
}

const AUTH_LIST_SCAN_BATCH = 250;

async function listReadableBluetoothCandidatePage(
    organizationId: string,
    params: BluetoothDeviceCandidateListParams,
    sender: Caller
): Promise<{
    items: BluetoothDeviceCandidateDto[];
    total: number;
    limit: number;
    offset: number;
    has_more: boolean;
}> {
    // Candidate discovery is already evaluated as one ordered set in the
    // repository. Authorize its owning gateways before applying the public
    // page so denied rows cannot create short or misleading pages.
    const raw = await listBluetoothCandidates(organizationId, {
        ...params,
        limit: 0,
        offset: 0
    });
    const readableGateways = await filterReadableDeviceIds(
        sender,
        raw.items.map((item) => item.gatewayExternalId)
    );
    const readable = raw.items.filter((item) =>
        readableGateways.has(item.gatewayExternalId)
    );
    return paginateAuthorizedItems(readable, params);
}

async function listReadableBluetoothDevicePage(
    organizationId: string,
    params: BluetoothDeviceListParams,
    sender: Caller
): Promise<{
    items: BluetoothDeviceDto[];
    total: number;
    limit: number;
    offset: number;
    has_more: boolean;
}> {
    const limit = params.limit ?? 200;
    const offset = params.offset ?? 0;
    const items: BluetoothDeviceDto[] = [];
    let total = 0;
    let scanOffset = 0;
    let hasRawMore = true;
    while (hasRawMore) {
        const batch = await listBluetoothDevices(organizationId, {
            ...params,
            limit: AUTH_LIST_SCAN_BATCH,
            offset: scanOffset
        });
        const readable = await filterReadableDeviceIds(
            sender,
            batch.items.map((item) => item.externalId)
        );
        for (const item of batch.items) {
            if (!readable.has(item.externalId)) continue;
            if (total >= offset && (limit === 0 || items.length < limit)) {
                items.push(item);
            }
            total += 1;
        }
        scanOffset += batch.items.length;
        hasRawMore = batch.has_more && batch.items.length > 0;
    }
    return {
        items: await redactUnreadableBluetoothGateways(sender, items),
        total,
        limit,
        offset,
        has_more: offset + items.length < total
    };
}

async function redactBluetoothDevice(
    sender: Caller,
    device: BluetoothDeviceDto
): Promise<BluetoothDeviceDto> {
    const [redacted] = await redactUnreadableBluetoothGateways(sender, [
        device
    ]);
    return redacted;
}

function paginateAuthorizedItems<T>(
    items: readonly T[],
    params: {limit?: number; offset?: number}
): {
    items: T[];
    total: number;
    limit: number;
    offset: number;
    has_more: boolean;
} {
    const limit = params.limit ?? 200;
    const offset = params.offset ?? 0;
    const page =
        limit === 0 ? items.slice(offset) : items.slice(offset, offset + limit);
    return {
        items: page,
        total: items.length,
        limit,
        offset,
        has_more: limit !== 0 && offset + page.length < items.length
    };
}

async function listReadableVirtualDevicePage(
    organizationId: string,
    params: VirtualDeviceListParams,
    sender: Caller
): Promise<unknown> {
    const limit = params.limit ?? 200;
    const offset = params.offset ?? 0;
    const items: Awaited<ReturnType<typeof listVirtualDevices>>['items'] = [];
    let total = 0;
    let scanOffset = 0;
    let hasRawMore = true;
    while (hasRawMore) {
        const batch = await listVirtualDevices(organizationId, {
            ...params,
            limit: AUTH_LIST_SCAN_BATCH,
            offset: scanOffset
        });
        const readable = await filterReadableVirtualDeviceIds(
            organizationId,
            sender,
            batch.items.map((item) => item.externalId)
        );
        for (const item of batch.items) {
            if (!readable.has(item.externalId)) continue;
            if (total >= offset && (limit === 0 || items.length < limit)) {
                items.push(item);
            }
            total += 1;
        }
        scanOffset += batch.items.length;
        hasRawMore = batch.has_more && batch.items.length > 0;
    }
    return {
        items,
        total,
        limit,
        offset,
        has_more: limit !== 0 && offset + items.length < total
    };
}
