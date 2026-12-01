import type {CertificatePushRow} from '@contracts/certificate';

export interface PushRowEvent {
    jobId: string;
    row: CertificatePushRow;
}
