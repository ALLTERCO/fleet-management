// Plain shapes devices' Bluetooth promotion port takes and returns: only the
// fields the auto promoter reads, never virtual-devices' own row types.

/** One child a gateway reports, and whether it is a device already. */
export interface BluetoothPromotionCandidate {
    componentKey: string;
    alreadyPromoted: boolean;
}

/** A gateway's bound children. */
export interface BluetoothPromotionCandidateList {
    items: readonly BluetoothPromotionCandidate[];
}

/** One gateway child to promote to a device. */
export interface BluetoothChildPromotionInput {
    gatewayExternalId: string;
    componentKey: string;
    makePrimary: boolean;
}

/** What promoting one child did. */
export interface BluetoothChildPromotionOutcome {
    externalId: string;
    created: boolean;
    changed: boolean;
    /** Other gateways whose cached status routes this change made wrong. */
    staleRouteGatewayExternalIds?: readonly string[];
}

/** What promoting one child did, in a gateway pass. */
export interface BluetoothGatewayChildPromotion {
    componentKey: string;
    device: {externalId: string};
    created: boolean;
    changed: boolean;
    /** Other gateways whose cached status routes this change made wrong. */
    staleRouteGatewayExternalIds?: readonly string[];
}

/** A promoted device to drop; a tombstone keeps the row and its bindings. */
export interface BluetoothChildRemovalInput {
    externalId: string;
    retention: 'tombstone';
}

/** What dropping a promoted device did. */
export interface BluetoothChildRemovalOutcome {
    /** Gateways whose cached status routes still list the removed device. */
    staleRouteGatewayExternalIds: readonly string[];
}
