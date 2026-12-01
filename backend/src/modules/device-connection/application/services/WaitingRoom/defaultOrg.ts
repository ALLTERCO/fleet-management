import {tuning} from '@platform/config/tuning';

import {normalizeIngressOrg} from '../../utils/deviceConnectionDefaultOrg.util';

export function gatelessDeviceOrg(): string | null {
    return normalizeIngressOrg(tuning.deviceIngress.defaultOrganizationId);
}

// True when the operator already sees this org; surfacing it again would duplicate
export function operatorOwnsGatelessOrg(
    operatorOrganizationId: string
): boolean {
    return gatelessDeviceOrg() === operatorOrganizationId;
}
