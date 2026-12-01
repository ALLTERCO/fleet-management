// Shapes of devices' status field classifier port, restated from energy's classifier.

/** The field of one component whose energy class devices asks for. */
export interface DevicesStatusFieldClassifyInput {
    componentKey: string;
    fieldName: string;
}

/** The energy tag and phase of a classified field. */
export interface DevicesStatusFieldClass {
    tag: string;
    phase: string;
}

/** The lifetime counter field names of a meter component. */
export interface DevicesMeterCounterFields {
    act: string;
    ret: string;
}
