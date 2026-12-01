// Auth methods a device can use, from enforcement mode; stock Shelly WS has only a URL token

type IngressEnforcementMode = 'record_only' | 'enforce_new' | 'enforce_all';

interface AvailableAuthMethods {
    token: boolean;
    approvedId: boolean;
    certificate: boolean;
}

export function availableAuthMethods(
    enforcementMode: IngressEnforcementMode
): AvailableAuthMethods {
    return {
        // URL token — accepted in every mode.
        token: true,
        // Approve-by-id is on only under enforce_new; mirrors the gate's grandfatherKnownDevices
        approvedId: enforcementMode === 'enforce_new',
        // Stock Shelly WS exposes no client cert — never a device login here.
        certificate: false
    };
}

// record_only admits devices without reading their key.
export function deviceKeysChecked(input: {
    enabled: boolean;
    enforcementMode: IngressEnforcementMode;
}): boolean {
    return input.enabled && input.enforcementMode !== 'record_only';
}
