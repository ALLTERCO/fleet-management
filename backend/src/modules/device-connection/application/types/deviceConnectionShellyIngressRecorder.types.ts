import type {DeviceIngressRejectionReason} from '@contracts/deviceIngress';
import type {AdmissionIntent} from './WaitingRoom/types';

// transport is what the server observed on the device's socket.
export interface ShellyIngressRecordInput {
    shellyID: string;
    transport: 'ws' | 'wss';
    intent?: AdmissionIntent;
    reasonCode?: DeviceIngressRejectionReason;
    detail?: unknown;
}
