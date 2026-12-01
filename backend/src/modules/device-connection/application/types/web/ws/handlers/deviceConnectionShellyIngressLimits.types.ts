import type {DeviceIngressRejectionReason} from '@contracts/deviceIngress';

/** A claimed cap slot; release it on every exit. */
export interface ConnectionReservation {
    reason: DeviceIngressRejectionReason | null;
    release(): void;
}
