/**
 * Evaluator registry. The engine walks every rule and delegates to the
 * evaluator that claims its kind. Adding a new rule_kind is a one-line
 * registration here plus a new file — no `switch` statement to keep in
 * sync.
 */

import {Injectable} from '@nestjs/common';

import {credentialExpiringEvaluator} from '../../../utils/alert/evaluators/credentialExpiring';
import {deviceOfflineEvaluator} from '../../../utils/alert/evaluators/deviceOffline';
import {energyConsumptionThresholdEvaluator} from '../../../utils/alert/evaluators/energyConsumptionThreshold';
import {heartbeatEvaluator} from '../../../utils/alert/evaluators/heartbeat';
import {rateOfChangeEvaluator} from '../../../utils/alert/evaluators/rateOfChange';
import {stuckSensorEvaluator} from '../../../utils/alert/evaluators/stuckSensor';
import {AnomalyBand} from './anomalyBand';
import {approachingNewPeakEvaluator} from './approachingNewPeak';
import {automationRunFailedEvaluator} from './automationRunFailed';
import {backupOperationFailedEvaluator} from './backupOperationFailed';
import {batteryBelowEvaluator} from './batteryBelow';
import {ChangeEvent} from './changeEvent';
import {componentStateEvaluator} from './componentState';
import {componentThresholdEvaluator} from './componentThreshold';
import {compositeEvaluator} from './composite';
import {deviceBackOnlineEvaluator} from './deviceBackOnline';
import {deviceEventEvaluator} from './deviceEvent';
import {firmwareOperationFailedEvaluator} from './firmwareOperationFailed';
import {floodAlarmEvaluator} from './floodAlarm';
import {grafanaAlertEvaluator} from './grafanaAlert';
import {motionDetectedEvaluator} from './motionDetected';
import {recordIncompleteEvaluator} from './recordIncomplete';
import {smokeAlarmEvaluator} from './smokeAlarm';
import {systemHealthEvaluator} from './systemHealth';

import type {AlertRuleKind} from '../../../../../../types/api/alert';
import type {Evaluator} from '../../../utils/alert/types';

/** What the alert engine, the rule preview and the synthetic alert builder take from the registry. */
export interface EvaluatorsContract
    extends Pick<Evaluators, 'getEvaluator' | 'registeredKinds'> {}

/** The evaluator of each rule kind; the two stateful evaluators come from Nest. */
@Injectable()
export class Evaluators implements EvaluatorsContract {
    private readonly evaluators: Partial<Record<AlertRuleKind, Evaluator>>;

    public constructor(anomalyBand: AnomalyBand, changeEvent: ChangeEvent) {
        this.evaluators = {
            device_offline: deviceOfflineEvaluator,
            device_back_online: deviceBackOnlineEvaluator,
            battery_below: batteryBelowEvaluator,
            smoke_alarm: smokeAlarmEvaluator,
            flood_alarm: floodAlarmEvaluator,
            motion_detected: motionDetectedEvaluator,
            component_threshold: componentThresholdEvaluator,
            component_state: componentStateEvaluator,
            firmware_operation_failed: firmwareOperationFailedEvaluator,
            backup_operation_failed: backupOperationFailedEvaluator,
            automation_run_failed: automationRunFailedEvaluator,
            grafana_alert: grafanaAlertEvaluator,
            heartbeat: heartbeatEvaluator,
            energy_consumption_threshold: energyConsumptionThresholdEvaluator,
            record_incomplete: recordIncompleteEvaluator,
            approaching_new_peak: approachingNewPeakEvaluator,
            rate_of_change: rateOfChangeEvaluator,
            stuck_sensor: stuckSensorEvaluator,
            composite: compositeEvaluator,
            anomaly_band: anomalyBand,
            change_event: changeEvent,
            device_event: deviceEventEvaluator,
            credential_expiring: credentialExpiringEvaluator,
            system_health: systemHealthEvaluator
        };
    }

    public getEvaluator(kind: AlertRuleKind): Evaluator | undefined {
        return this.evaluators[kind];
    }

    public registeredKinds(): AlertRuleKind[] {
        return Object.keys(this.evaluators) as AlertRuleKind[];
    }
}
