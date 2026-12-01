// What devices' Bluetooth auto promoter asks virtual-devices: list a gateway's
// children, promote or drop them, and run a reconcile under the process-wide
// capacity gate; and what it writes to device-connection's ingress trace. Not a Nest token: app wiring fills devices' internal slot
// with it before boot.
import type {
    BluetoothChildPromotionInput,
    BluetoothChildPromotionOutcome,
    BluetoothChildRemovalInput,
    BluetoothChildRemovalOutcome,
    BluetoothGatewayChildPromotion,
    BluetoothPromotionCandidateList
} from '../types/devices.bluetoothPromotion.types';

/** virtual-devices' Bluetooth promotion calls the auto promoter makes. */
export abstract class DevicesBluetoothPromotion {
    /** The gateway's bound children. */
    public abstract listBluetoothPromotionCandidates(
        organizationId: string,
        gatewayExternalId: string
    ): Promise<BluetoothPromotionCandidateList>;

    /** Promotes one child as one access-changing mutation. */
    public abstract promoteBluetoothChild(
        organizationId: string,
        input: BluetoothChildPromotionInput
    ): Promise<BluetoothChildPromotionOutcome>;

    /** Promotes the listed children of one gateway in one write. */
    public abstract promoteBluetoothGatewayChildren(
        organizationId: string,
        gatewayExternalId: string,
        componentKeys: readonly string[]
    ): Promise<BluetoothGatewayChildPromotion[]>;

    /** The promoted device of one gateway child; null when there is none. */
    public abstract resolveBluetoothChildExternalId(
        organizationId: string,
        gatewayExternalId: string,
        componentKey: string
    ): Promise<string | null>;

    /** Drops one promoted device. */
    public abstract removeBluetoothChild(
        organizationId: string,
        input: BluetoothChildRemovalInput
    ): Promise<BluetoothChildRemovalOutcome>;

    /** Runs one gateway reconcile under the capacity gate; false when it did not finish. */
    public abstract runBluetoothReconcile(
        task: () => Promise<boolean>
    ): Promise<boolean>;

    /** Records one ingress stage of a device in the ingress trace. */
    public abstract traceIngressStage(
        shellyID: string,
        stage: string,
        detail?: string
    ): void;

    /** Records a dropped ingress in the ingress trace. */
    public abstract traceIngressDropped(shellyID: string, reason: string): void;

    /** Records a BLU child promotion in the ingress trace. */
    public abstract traceBluPromoted(bluId: string, detail?: string): void;

    /** Records a BLU child demotion in the ingress trace. */
    public abstract traceBluDemoted(bluId: string, detail?: string): void;
}
