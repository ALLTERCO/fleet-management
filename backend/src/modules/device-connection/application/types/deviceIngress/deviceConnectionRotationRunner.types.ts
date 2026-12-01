import type {
    findOpenJobByCredential,
    recordJobCredential,
    resumeRecordedJob,
    setJobState
} from '../../../adapters/repositories/deviceIngress/rotationJobRepository';
import type {DeviceIngressIdentity} from './deviceConnectionDeviceIngressRepository.types';
import type {RotationJob} from './deviceConnectionRotationJobRepository.types';
import type {TokenCredentialRepository} from './deviceConnectionTokenCredentials.types';

export interface LiveDevice {
    sendRPC(
        method: string,
        params: unknown,
        emitMessage: boolean,
        signal: AbortSignal
    ): Promise<unknown>;
}

export interface RotationRunnerDeps {
    jobs: {
        setJobState: typeof setJobState;
        recordJobCredential: typeof recordJobCredential;
        resumeRecordedJob: typeof resumeRecordedJob;
        findOpenJobByCredential: typeof findOpenJobByCredential;
    };
    credentials: TokenCredentialRepository;
    identities: {
        getIdentity(input: {
            organizationId: string;
            id: string;
        }): Promise<DeviceIngressIdentity | null>;
    };
    getDevice(externalId: string): LiveDevice | undefined;
    // True when the socket connected with a credential; a key never goes to a claimed id
    isProvenSession(externalId: string): boolean;
    // The device does not verify Fleet's certificate; the key is still sent.
    onUnverified(job: RotationJob, externalId: string): void;
    sendTimeoutMs(): number;
}
