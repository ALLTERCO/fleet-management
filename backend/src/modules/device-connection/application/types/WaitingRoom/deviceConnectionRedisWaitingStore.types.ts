import type {WaitingAuthMethod} from '@platform/redis/ports';

export interface PendingDevice {
    shellyID: string;
    organizationId: string;
    authMethod: WaitingAuthMethod;
    status: string;
    jdoc: Record<string, unknown>;
}
