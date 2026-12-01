// Names the RPC namespaces organization registers at their own place in the boot order.

import {
    BRANDING_RPC,
    JOB_RPC,
    ORGANIZATION_RPC
} from '../../modules/organization/organization.module';

/** The RPC namespaces organization registers at their own place in the boot order. */
export const ORGANIZATION_RPC_NAMESPACES = {
    branding: BRANDING_RPC.namespace,
    job: JOB_RPC.namespace,
    organization: ORGANIZATION_RPC.namespace
} as const;
