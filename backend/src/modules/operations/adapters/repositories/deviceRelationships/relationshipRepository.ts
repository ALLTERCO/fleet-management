import {Injectable} from '@nestjs/common';

import {DevicesReadsFacade} from '../../../../devices/public/facade/devices.reads.facade';
import {VirtualDevicesReadsFacade} from '../../../../virtual-devices/public/facade/virtualDevices.reads.facade';
import {loadIncludedAlertRuleFacts} from '../../../application/services/deviceRelationships/alertFacts';
import {loadIncludedBluetoothTransportFacts} from '../../../application/services/deviceRelationships/bluetoothFacts';
import {
    loadIncludedAssignmentGrantFacts,
    loadIncludedCostCenterFacts,
    loadIncludedEnergyClassificationFacts,
    loadIncludedVisualAssetFacts
} from '../../../application/services/deviceRelationships/centerScopedFacts';
import {
    loadIncludedComponentFacts,
    loadIncludedControlFacts,
    loadIncludedEntityFacts
} from '../../../application/services/deviceRelationships/componentFacts';
import {loadDerivedRelationshipSummaries} from '../../../application/services/deviceRelationships/derivedSummaries';
import {relatedConnectorExternalIds} from '../../../application/services/deviceRelationships/deviceLoadingCore';
import {
    loadDeviceSideSummaries,
    loadDeviceSubresourceFacts,
    loadExternalConnectionFacts,
    loadLiveDeviceSidePartialSummaries
} from '../../../application/services/deviceRelationships/deviceSideRelationships';
import {loadIncludedHistoryEventFacts} from '../../../application/services/deviceRelationships/historyEventFacts';
import {
    loadCenterDevice,
    loadDeviceKindMetadata,
    loadRelatedDevices
} from '../../../application/services/deviceRelationships/includedRelatedDevices';
import {loadIncludedMembershipGraphFacts} from '../../../application/services/deviceRelationships/membershipFacts';
import {NodeRedRelationships} from '../../../application/services/deviceRelationships/nodeRedRelationships';
import {loadIncludedNotificationRoutingFacts} from '../../../application/services/deviceRelationships/notificationRoutingFacts';
import {requireOrganization} from '../../../application/services/deviceRelationships/relationshipShared';
import {loadIncludedServesFacts} from '../../../application/services/deviceRelationships/servesFacts';
import {
    loadIncludedExtractionOriginFacts,
    loadIncludedProfileReferenceFacts,
    loadIncludedVirtualBindingFacts,
    loadIncludedVirtualRoleFacts
} from '../../../application/services/deviceRelationships/virtualBindingFacts';
import {loadIncludedConnectorPointFacts as loadIncludedConnectorPointFactsFromRepository} from './relationshipConnectorRepository';
import {loadIncludedDashboardItemFacts} from './relationshipDashboardRepository';
import {
    loadIncludedOperationJobFacts,
    loadIncludedOperationUnitFacts
} from './relationshipOperationRepository';
import {
    loadIncludedCertificateFacts,
    loadIncludedCredentialStateFacts
} from './relationshipSecurityRepository';

import type {
    RelationshipLoadInput,
    RelationshipLoadRequest
} from '../../../application/types/deviceRelationships/relationshipTypes';
import type {
    RelationshipDeviceFact,
    RelationshipGraphFacts
} from '../../../application/utils/deviceRelationships/types';

@Injectable()
export class RelationshipRepository {
    public constructor(
        private readonly nodeRed: NodeRedRelationships,
        private readonly virtualDevicesReads: VirtualDevicesReadsFacade,
        private readonly devicesReads: DevicesReadsFacade
    ) {}

    public async loadRelationshipFacts(
        input: RelationshipLoadRequest
    ): Promise<RelationshipGraphFacts | null> {
        const context = this.loadContext(input);
        const center = await loadCenterDevice(context);
        if (!center) return null;
        const related = await loadRelatedDevices(context);
        const devices = await loadDeviceKindMetadata(
            context,
            mergeDeviceFacts([center, ...related])
        );
        const notificationFacts =
            await loadIncludedNotificationRoutingFacts(context);
        const membershipFacts = await loadIncludedMembershipGraphFacts(context);
        const automationFacts = await this.nodeRed.loadNodeRedRelationshipFacts(
            {
                organizationId: context.organizationId,
                centerExternalId: context.centerExternalId,
                includes: context.includes,
                canReadAutomations: context.permissions.automationsManage
            }
        );
        return {
            centerExternalId: context.centerExternalId,
            devices,
            components: loadIncludedComponentFacts(context, devices),
            entities: loadIncludedEntityFacts(context, devices),
            memberships: membershipFacts.memberships,
            membershipHierarchies: membershipFacts.hierarchies,
            visualAssets: await loadIncludedVisualAssetFacts(context),
            costCenters: await loadIncludedCostCenterFacts(context),
            servesLinks: await loadIncludedServesFacts(context),
            profileReferences: await loadIncludedProfileReferenceFacts(context),
            extractionOrigins: await loadIncludedExtractionOriginFacts(context),
            virtualRoles: await loadIncludedVirtualRoleFacts(context),
            virtualBindings: await loadIncludedVirtualBindingFacts(context),
            bluetoothTransports:
                await loadIncludedBluetoothTransportFacts(context),
            alertRules: await loadIncludedAlertRuleFacts(context),
            alertDestinations: notificationFacts.alertDestinations,
            maintenanceWindows: notificationFacts.maintenanceWindows,
            routingPolicies: notificationFacts.routingPolicies,
            destinationGroups: notificationFacts.destinationGroups,
            notificationChannels: notificationFacts.notificationChannels,
            onCallSchedules: notificationFacts.onCallSchedules,
            dashboardItems: await loadIncludedDashboardItemFacts(context),
            automationFlows: automationFacts.flows,
            automationNodes: automationFacts.nodes,
            energyClassifications:
                await loadIncludedEnergyClassificationFacts(context),
            operationJobs: await loadIncludedOperationJobFacts(context),
            operationUnits: await loadIncludedOperationUnitFacts(context),
            controls: await loadIncludedControlFacts(context),
            credentialStates: await loadIncludedCredentialStateFacts(context),
            certificates: await loadIncludedCertificateFacts(context),
            assignmentGrants: await loadIncludedAssignmentGrantFacts(context),
            connectorPoints:
                await loadIncludedConnectorPointFactsFromRepository({
                    relationship: context,
                    virtualDevicesReads: context.virtualDevicesReads,
                    relatedExternalIds: () =>
                        relatedConnectorExternalIds(
                            requireOrganization(context)
                        )
                }),
            deviceSubresources: await loadDeviceSubresourceFacts(context),
            externalConnections: await loadExternalConnectionFacts(context),
            historyEvents: await loadIncludedHistoryEventFacts(context),
            summaries: [
                ...notificationFacts.summaries,
                ...(await loadDerivedRelationshipSummaries(context)),
                ...loadLiveDeviceSidePartialSummaries(context),
                ...loadDeviceSideSummaries(context)
            ]
        };
    }

    private loadContext(input: RelationshipLoadRequest): RelationshipLoadInput {
        return relationshipLoadContext(
            input,
            this.virtualDevicesReads,
            this.devicesReads
        );
    }
}

function relationshipLoadContext(
    input: RelationshipLoadRequest,
    virtualDevicesReads: VirtualDevicesReadsFacade,
    devicesReads: DevicesReadsFacade
): RelationshipLoadInput {
    return {
        ...input,
        cache: {},
        virtualDevicesReads,
        devicesReads
    };
}

function mergeDeviceFacts(
    facts: readonly RelationshipDeviceFact[]
): RelationshipDeviceFact[] {
    const byId = new Map<string, RelationshipDeviceFact>();
    for (const fact of facts) byId.set(fact.externalId, fact);
    return [...byId.values()];
}
