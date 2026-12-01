import {Injectable} from '@nestjs/common';

import {IngressTrace} from '../../modules/device-connection/application/services/deviceIngress/ingressTrace';
import * as bluetoothRepository from '../../modules/virtual-devices/adapters/repositories/virtualDevice/bluetoothRepository';
import * as accessInvalidation from '../../modules/virtual-devices/application/services/virtualDevice/accessInvalidation';
import {BluReconcileConcurrency} from '../../modules/virtual-devices/application/services/virtualDevice/bluReconcileConcurrency';
import {tuning} from '../../platform/config/tuning';
import * as bluReconcileTimings from '../../platform/observability/services/bluReconcileTimings';

import type {DevicesBluetoothPromotion} from '../../modules/devices/public/ports/devices.bluetoothPromotion.port';
import type {
    BluetoothChildPromotionInput,
    BluetoothChildPromotionOutcome,
    BluetoothChildRemovalInput,
    BluetoothChildRemovalOutcome,
    BluetoothGatewayChildPromotion,
    BluetoothPromotionCandidateList
} from '../../modules/devices/public/types/devices.bluetoothPromotion.types';

/**
 * devices' Bluetooth promotion port over virtual-devices' Bluetooth repository,
 * mutation wrapper and reconcile capacity gate, and device-connection's ingress
 * trace. Owns the one gate; app wiring
 * builds the adapter once.
 */
@Injectable()
export class DevicesRuntimeBluetoothPromotionAdapter
    implements DevicesBluetoothPromotion
{
    public constructor(private readonly ingressTrace: IngressTrace) {}

    readonly #reconcileCapacity = new BluReconcileConcurrency(
        tuning.virtualDevice.bluReconcileConcurrency,
        tuning.virtualDevice.bluReconcileQueueMax,
        ({active, queued}) =>
            bluReconcileTimings.recordBluReconcileCapacity(active, queued),
        bluReconcileTimings.recordBluReconcileCapacityRejection
    );

    public listBluetoothPromotionCandidates(
        organizationId: string,
        gatewayExternalId: string
    ): Promise<BluetoothPromotionCandidateList> {
        return bluetoothRepository.listBluetoothCandidates(organizationId, {
            gatewayExternalId
        });
    }

    public promoteBluetoothChild(
        organizationId: string,
        input: BluetoothChildPromotionInput
    ): Promise<BluetoothChildPromotionOutcome> {
        return accessInvalidation.runVirtualDeviceMutation(
            organizationId,
            async () => {
                const outcome =
                    await bluetoothRepository.promoteBluetoothFromGatewayWithOutcome(
                        organizationId,
                        {
                            gatewayExternalId: input.gatewayExternalId,
                            componentKey: input.componentKey,
                            makePrimary: input.makePrimary
                        }
                    );
                return {
                    externalId: outcome.device.externalId,
                    created: outcome.created,
                    changed: outcome.changed,
                    staleRouteGatewayExternalIds:
                        outcome.staleRouteGatewayExternalIds
                };
            }
        );
    }

    public promoteBluetoothGatewayChildren(
        organizationId: string,
        gatewayExternalId: string,
        componentKeys: readonly string[]
    ): Promise<BluetoothGatewayChildPromotion[]> {
        return bluetoothRepository.promoteBluetoothGatewayChildrenWithOutcome(
            organizationId,
            gatewayExternalId,
            componentKeys
        );
    }

    public resolveBluetoothChildExternalId(
        organizationId: string,
        gatewayExternalId: string,
        componentKey: string
    ): Promise<string | null> {
        return bluetoothRepository.getBluetoothDeviceExternalIdBySource(
            organizationId,
            gatewayExternalId,
            componentKey
        );
    }

    public removeBluetoothChild(
        organizationId: string,
        input: BluetoothChildRemovalInput
    ): Promise<BluetoothChildRemovalOutcome> {
        return bluetoothRepository.deleteBluetoothDeviceWithOutcome(
            organizationId,
            {externalId: input.externalId, retention: input.retention}
        );
    }

    public runBluetoothReconcile(
        task: () => Promise<boolean>
    ): Promise<boolean> {
        return this.#reconcileCapacity.run(task);
    }

    public traceIngressStage(
        shellyID: string,
        stage: string,
        detail?: string
    ): void {
        this.ingressTrace.ingressStage(shellyID, stage, detail);
    }

    public traceIngressDropped(shellyID: string, reason: string): void {
        this.ingressTrace.ingressDropped(shellyID, reason);
    }

    public traceBluPromoted(bluId: string, detail?: string): void {
        this.ingressTrace.ingressBluPromoted(bluId, detail);
    }

    public traceBluDemoted(bluId: string, detail?: string): void {
        this.ingressTrace.ingressBluDemoted(bluId, detail);
    }
}
