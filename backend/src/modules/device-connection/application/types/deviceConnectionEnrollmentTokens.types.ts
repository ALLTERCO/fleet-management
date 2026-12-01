import type {EnrollmentToken} from './deviceIngress/deviceConnectionDeviceIngressRepository.types';

export interface CreatedEnrollmentToken {
    token: EnrollmentToken;
    tokenOnce: string;
    url: string;
}
