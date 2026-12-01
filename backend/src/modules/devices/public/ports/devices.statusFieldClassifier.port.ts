// What devices' status field reading asks energy for: which energy class a
// status field has and which fields are a meter's counters. Not a Nest token:
// app wiring fills devices' internal slot with it before boot.
import type {
    DevicesMeterCounterFields,
    DevicesStatusFieldClass,
    DevicesStatusFieldClassifyInput
} from '../types/devices.statusFieldClassifier.types';

/** Energy's field classifier, for devices' status field reading. */
export abstract class DevicesStatusFieldClassifier {
    /** The tag and phase of the field, or null when energy does not classify it. */
    public abstract classify(
        input: DevicesStatusFieldClassifyInput
    ): DevicesStatusFieldClass | null;

    /** The counter field pair of a meter component type, or undefined for other types. */
    public abstract counterFields(
        componentType: string
    ): DevicesMeterCounterFields | undefined;
}
