import {loadConnectorRelationshipSummaries as loadConnectorRelationshipSummariesFromRepository} from '../../../adapters/repositories/deviceRelationships/relationshipConnectorRepository';
import {loadDashboardRelationshipSummaries} from '../../../adapters/repositories/deviceRelationships/relationshipDashboardRepository';
import {loadIncludedOperationJobFacts} from '../../../adapters/repositories/deviceRelationships/relationshipOperationRepository';
import {loadIncludedCertificateFacts} from '../../../adapters/repositories/deviceRelationships/relationshipSecurityRepository';
import {loadBluetoothRelationshipSummaries} from './bluetoothFacts';
import {relatedConnectorExternalIds} from './deviceLoadingCore';
import {loadLiveDeviceSidePartialSummaries} from './deviceSideRelationships';
import {
    certificateHealthSummary,
    certificateNeedsAttention,
    operationHealthSummary,
    operationNeedsAttention
} from './relationshipHealth';
import {requireOrganization} from './relationshipShared';
import {
    loadExtractionSummaries,
    loadMissingRequiredVirtualRoleSummaries,
    loadVirtualSourceHealthSummaries
} from './virtualBindingFacts';

import type {RelationshipSummaryDto} from '../../../../../types/api/device';
import type {
    OrganizationRelationshipLoadInput,
    RelationshipLoadInput
} from '../../types/deviceRelationships/relationshipTypes';

export async function loadDerivedRelationshipSummaries(
    input: RelationshipLoadInput
): Promise<RelationshipSummaryDto[]> {
    if (!input.organizationId) return [];
    return [
        ...(await loadBluetoothRelationshipSummaries(
            requireOrganization(input)
        )),
        ...(await loadDashboardRelationshipSummaries(
            requireOrganization(input)
        )),
        ...(await loadVirtualSourceHealthSummaries(requireOrganization(input))),
        ...(await loadMissingRequiredVirtualRoleSummaries(
            requireOrganization(input)
        )),
        ...(await loadOperationRelationshipSummaries(
            requireOrganization(input)
        )),
        ...(await loadCertificateRelationshipSummaries(
            requireOrganization(input)
        )),
        ...(await loadExtractionSummaries(requireOrganization(input))),
        ...(await loadConnectorRelationshipSummariesFromRepository({
            relationship: input,
            relatedExternalIds: () =>
                relatedConnectorExternalIds(requireOrganization(input))
        })),
        ...loadLiveDeviceSidePartialSummaries(input)
    ];
}

async function loadOperationRelationshipSummaries(
    input: OrganizationRelationshipLoadInput
): Promise<RelationshipSummaryDto[]> {
    const facts = await loadIncludedOperationJobFacts(input);
    return facts.filter(operationNeedsAttention).map(operationHealthSummary);
}

async function loadCertificateRelationshipSummaries(
    input: OrganizationRelationshipLoadInput
): Promise<RelationshipSummaryDto[]> {
    const facts = await loadIncludedCertificateFacts(input);
    return facts
        .filter(certificateNeedsAttention)
        .map(certificateHealthSummary);
}
