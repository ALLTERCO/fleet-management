import type {
    DeviceIngressApplyMethod,
    DeviceIngressProfile
} from '@contracts/deviceIngress';

export interface ConfigTemplate extends DeviceIngressProfile {
    provisioning: {
        applyMethods: readonly DeviceIngressApplyMethod[];
        preferredApplyMethod: DeviceIngressApplyMethod;
        requiresReboot: boolean;
    };
}
