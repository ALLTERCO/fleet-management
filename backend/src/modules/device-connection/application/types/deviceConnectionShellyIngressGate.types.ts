import type {IncomingMessage} from 'node:http';

export interface ShellyIngressGateInput {
    request: IncomingMessage;
    rawData: Buffer;
    reportedExternalId: string;
    // The frame's id held an unsafe character, so what is shown is an escaped copy.
    srcUnsafe?: boolean;
    closeConnection: (reason: string) => void;
}

// Single mapping from enforcement mode to gate behavior; disabled acts as record_only
export interface EnforcementBehavior {
    useLegacyPath: boolean;
    grandfatherKnownDevices: boolean;
}
