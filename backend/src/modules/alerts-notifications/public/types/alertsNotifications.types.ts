// Alert shapes the alerts-notifications module shares with other modules.

import type {
    AlertSeverity,
    StoredAlertRuleKind
} from '../../../../types/api/alert';

/** Who and what closes the open alerts of a deleted device. */
export interface DeletedDeviceAlertsInput {
    organizationId: string;
    deviceId: number;
    actorUserId: string | null;
    actorDisplayName: string | null;
    txId?: number;
}

/** One alert instance the closing transition resolved. */
export interface ResolvedAlertRow {
    id: number;
    organization_id: string;
    rule_id: number;
    rule_kind: StoredAlertRuleKind;
    state: string;
    severity: AlertSeverity;
}

/** An alert event another module reports; plain data, no device object. */
export type AlertSourceEvent =
    | {
          kind: 'firmware_operation_failed';
          organizationId: string;
          shellyID: string;
          errorMessage: string;
      }
    | {
          kind: 'backup_operation_failed';
          organizationId: string;
          shellyID: string;
          errorMessage: string;
      }
    | {
          kind: 'automation_run_failed';
          organizationId: string;
          automationId: number;
          automationName: string;
          errorMessage: string;
      }
    | {
          kind: 'grafana_alert';
          organizationId: string;
          /** 'firing' triggers; 'resolved' auto-clears. */
          status: 'firing' | 'resolved';
          /** Grafana series fingerprint — stable per alert, used to clear. */
          fingerprint: string;
          alertName: string;
          summary: string;
          labels: Record<string, string>;
          annotations: Record<string, string>;
      }
    | {
          kind: 'system_health';
          organizationId: string;
          /** 'firing' opens or updates; 'resolved' clears. */
          status: 'firing' | 'resolved';
          /** Stable check id, one open alert per check. */
          check: string;
          title: string;
          message: string;
          /** The counter or gauge the check read, with its value. */
          metric: string;
          value: number;
          /** What the admin should do, in plain words. */
          action: string;
      };
