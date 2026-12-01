// devices' event and org-binding calls for other modules (TARGET 6.1): every method forwards
// to today's EventDistributor function; nothing is kept here and nothing runs at construction.

import {Injectable} from '@nestjs/common';

import * as EventDistributor from '../../application/services/EventDistributor';

/** The device events and org bindings other modules emit or listen to. */
@Injectable()
export class DevicesEventsFacade {
    /** Forwards to EventDistributor.addEventListener. */
    public addEventListener(
        ...args: Parameters<typeof EventDistributor.addEventListener>
    ) {
        return EventDistributor.addEventListener(...args);
    }

    /** Forwards to EventDistributor.bindDevicesToOrganization. */
    public bindDevicesToOrganization(
        ...args: Parameters<typeof EventDistributor.bindDevicesToOrganization>
    ) {
        return EventDistributor.bindDevicesToOrganization(...args);
    }

    /** Forwards to EventDistributor.emitCertificateCreated. */
    public emitCertificateCreated(
        ...args: Parameters<typeof EventDistributor.emitCertificateCreated>
    ) {
        return EventDistributor.emitCertificateCreated(...args);
    }

    /** Forwards to EventDistributor.emitCertificateDeleted. */
    public emitCertificateDeleted(
        ...args: Parameters<typeof EventDistributor.emitCertificateDeleted>
    ) {
        return EventDistributor.emitCertificateDeleted(...args);
    }

    /** Forwards to EventDistributor.emitCertificateUpdated. */
    public emitCertificateUpdated(
        ...args: Parameters<typeof EventDistributor.emitCertificateUpdated>
    ) {
        return EventDistributor.emitCertificateUpdated(...args);
    }

    /** Forwards to EventDistributor.emitCredentialChanged. */
    public emitCredentialChanged(
        ...args: Parameters<typeof EventDistributor.emitCredentialChanged>
    ) {
        return EventDistributor.emitCredentialChanged(...args);
    }

    /** Forwards to EventDistributor.emitDashboardCreated. */
    public emitDashboardCreated(
        ...args: Parameters<typeof EventDistributor.emitDashboardCreated>
    ) {
        return EventDistributor.emitDashboardCreated(...args);
    }

    /** Forwards to EventDistributor.emitDashboardDeleted. */
    public emitDashboardDeleted(
        ...args: Parameters<typeof EventDistributor.emitDashboardDeleted>
    ) {
        return EventDistributor.emitDashboardDeleted(...args);
    }

    /** Forwards to EventDistributor.emitDashboardItemsChanged. */
    public emitDashboardItemsChanged(
        ...args: Parameters<typeof EventDistributor.emitDashboardItemsChanged>
    ) {
        return EventDistributor.emitDashboardItemsChanged(...args);
    }

    /** Forwards to EventDistributor.emitDashboardOrderChanged. */
    public emitDashboardOrderChanged(
        ...args: Parameters<typeof EventDistributor.emitDashboardOrderChanged>
    ) {
        return EventDistributor.emitDashboardOrderChanged(...args);
    }

    /** Forwards to EventDistributor.emitDashboardSettingsChanged. */
    public emitDashboardSettingsChanged(
        ...args: Parameters<
            typeof EventDistributor.emitDashboardSettingsChanged
        >
    ) {
        return EventDistributor.emitDashboardSettingsChanged(...args);
    }

    /** Forwards to EventDistributor.emitDashboardUpdated. */
    public emitDashboardUpdated(
        ...args: Parameters<typeof EventDistributor.emitDashboardUpdated>
    ) {
        return EventDistributor.emitDashboardUpdated(...args);
    }

    /** Forwards to EventDistributor.emitDeviceCreated. */
    public emitDeviceCreated(
        ...args: Parameters<typeof EventDistributor.emitDeviceCreated>
    ) {
        return EventDistributor.emitDeviceCreated(...args);
    }

    /** Forwards to EventDistributor.emitDeviceDeleted. */
    public emitDeviceDeleted(
        ...args: Parameters<typeof EventDistributor.emitDeviceDeleted>
    ) {
        return EventDistributor.emitDeviceDeleted(...args);
    }

    /** Forwards to EventDistributor.emitDeviceRelationshipChanged. */
    public emitDeviceRelationshipChanged(
        ...args: Parameters<
            typeof EventDistributor.emitDeviceRelationshipChanged
        >
    ) {
        return EventDistributor.emitDeviceRelationshipChanged(...args);
    }

    /** Forwards to EventDistributor.emitDeviceUpdated. */
    public emitDeviceUpdated(
        ...args: Parameters<typeof EventDistributor.emitDeviceUpdated>
    ) {
        return EventDistributor.emitDeviceUpdated(...args);
    }

    /** Forwards to EventDistributor.emitLocationAssignmentRemoved. */
    public emitLocationAssignmentRemoved(
        ...args: Parameters<
            typeof EventDistributor.emitLocationAssignmentRemoved
        >
    ) {
        return EventDistributor.emitLocationAssignmentRemoved(...args);
    }

    /** Forwards to EventDistributor.emitLocationAssignmentSet. */
    public emitLocationAssignmentSet(
        ...args: Parameters<typeof EventDistributor.emitLocationAssignmentSet>
    ) {
        return EventDistributor.emitLocationAssignmentSet(...args);
    }

    /** Forwards to EventDistributor.emitLocationAssignmentsSet. */
    public emitLocationAssignmentsSet(
        ...args: Parameters<typeof EventDistributor.emitLocationAssignmentsSet>
    ) {
        return EventDistributor.emitLocationAssignmentsSet(...args);
    }

    /** Forwards to EventDistributor.emitLocationCreated. */
    public emitLocationCreated(
        ...args: Parameters<typeof EventDistributor.emitLocationCreated>
    ) {
        return EventDistributor.emitLocationCreated(...args);
    }

    /** Forwards to EventDistributor.emitLocationDeleted. */
    public emitLocationDeleted(
        ...args: Parameters<typeof EventDistributor.emitLocationDeleted>
    ) {
        return EventDistributor.emitLocationDeleted(...args);
    }

    /** Forwards to EventDistributor.emitLocationUpdated. */
    public emitLocationUpdated(
        ...args: Parameters<typeof EventDistributor.emitLocationUpdated>
    ) {
        return EventDistributor.emitLocationUpdated(...args);
    }

    /** Forwards to EventDistributor.emitOrganizationProfileUpdated. */
    public emitOrganizationProfileUpdated(
        ...args: Parameters<
            typeof EventDistributor.emitOrganizationProfileUpdated
        >
    ) {
        return EventDistributor.emitOrganizationProfileUpdated(...args);
    }

    /** Forwards to EventDistributor.emitReportAnomaly. */
    public emitReportAnomaly(
        ...args: Parameters<typeof EventDistributor.emitReportAnomaly>
    ) {
        return EventDistributor.emitReportAnomaly(...args);
    }

    /** Forwards to EventDistributor.emitVariablesChanged. */
    public emitVariablesChanged(
        ...args: Parameters<typeof EventDistributor.emitVariablesChanged>
    ) {
        return EventDistributor.emitVariablesChanged(...args);
    }

    /** Forwards to EventDistributor.getBluetoothGatewayInventoryVersion. */
    public getBluetoothGatewayInventoryVersion(
        ...args: Parameters<
            typeof EventDistributor.getBluetoothGatewayInventoryVersion
        >
    ) {
        return EventDistributor.getBluetoothGatewayInventoryVersion(...args);
    }

    /** Forwards to EventDistributor.getDeviceOrg. */
    public getDeviceOrg(
        ...args: Parameters<typeof EventDistributor.getDeviceOrg>
    ) {
        return EventDistributor.getDeviceOrg(...args);
    }

    /** Forwards to EventDistributor.invalidateGroupMembership. */
    public invalidateGroupMembership(
        ...args: Parameters<typeof EventDistributor.invalidateGroupMembership>
    ) {
        return EventDistributor.invalidateGroupMembership(...args);
    }

    /** Forwards to EventDistributor.invalidateOrganizationAccess. */
    public invalidateOrganizationAccess(
        ...args: Parameters<
            typeof EventDistributor.invalidateOrganizationAccess
        >
    ) {
        return EventDistributor.invalidateOrganizationAccess(...args);
    }

    /** Forwards to EventDistributor.processAndNotifyAll. */
    public processAndNotifyAll(
        ...args: Parameters<typeof EventDistributor.processAndNotifyAll>
    ) {
        return EventDistributor.processAndNotifyAll(...args);
    }

    /** Forwards to EventDistributor.publishDeviceOrgBinding. */
    public publishDeviceOrgBinding(
        ...args: Parameters<typeof EventDistributor.publishDeviceOrgBinding>
    ) {
        return EventDistributor.publishDeviceOrgBinding(...args);
    }

    /** Forwards to EventDistributor.publishDeviceSessionClose. */
    public publishDeviceSessionClose(
        ...args: Parameters<typeof EventDistributor.publishDeviceSessionClose>
    ) {
        return EventDistributor.publishDeviceSessionClose(...args);
    }

    /** Forwards to EventDistributor.removeEventListener. */
    public removeEventListener(
        ...args: Parameters<typeof EventDistributor.removeEventListener>
    ) {
        return EventDistributor.removeEventListener(...args);
    }

    /** Forwards to EventDistributor.setDeviceOrg. */
    public setDeviceOrg(
        ...args: Parameters<typeof EventDistributor.setDeviceOrg>
    ) {
        return EventDistributor.setDeviceOrg(...args);
    }

    /** Forwards to EventDistributor.unbindDeviceFromOrganization. */
    public unbindDeviceFromOrganization(
        ...args: Parameters<
            typeof EventDistributor.unbindDeviceFromOrganization
        >
    ) {
        return EventDistributor.unbindDeviceFromOrganization(...args);
    }
}
