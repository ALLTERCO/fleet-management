// Fills audit's function ports with the lower modules' code; app calls it
// once before boot.
import {
    setDeviceOrganization,
    setExportOwnership
} from '../../modules/audit/audit.module';
import * as deviceOrgIndex from '../../modules/devices/application/services/ports/deviceOrgIndex.slot';
import {AuditExportOwnershipAdapter} from '../adapters/auditExportOwnership.adapter';

/** Fills audit's ports; call once, before boot. */
export function wireAuditPorts(): void {
    setDeviceOrganization({
        getDeviceOrg: (shellyId) => deviceOrgIndex.getDeviceOrg(shellyId)
    });
    setExportOwnership(new AuditExportOwnershipAdapter());
}
