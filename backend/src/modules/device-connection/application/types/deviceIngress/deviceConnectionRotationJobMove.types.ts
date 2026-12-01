import type {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import type {setJobState} from '../../../adapters/repositories/deviceIngress/rotationJobRepository';

export interface RotationJobMoveDeps {
    setJobState: typeof setJobState;
    recorder: ObservabilityRecorder;
}
