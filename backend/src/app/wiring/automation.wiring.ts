// The automation classes the app boot resolves from the Nest context.

import {
    SCHEDULE_RPC,
    SCOPED_AUTOMATION_RPC,
    VARIABLES_RPC
} from '../../modules/automation/automation.module';

export {AutomationSourceContext} from '../../modules/automation/application/services/nodeRed/automationSourceContext';
export {EditorSession} from '../../modules/automation/application/services/nodeRed/editorSession';
export {NodeRedServiceDenylist} from '../../modules/automation/application/services/nodeRed/nodeRedServiceDenylist';
export {NodeRedProxyRoutes} from '../../modules/automation/application/services/web/routes/nodeRedProxy';

/** The RPC namespaces automation registers at their own place in the boot order. */
export const AUTOMATION_RPC_NAMESPACES = {
    schedule: SCHEDULE_RPC.namespace,
    scopedAutomation: SCOPED_AUTOMATION_RPC.namespace,
    variables: VARIABLES_RPC.namespace
} as const;
