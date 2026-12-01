// The slot behind devices' status field classifier port; app wiring fills it before boot.
import type {DevicesStatusFieldClassifier} from '../../../public/ports/devices.statusFieldClassifier.port';
import type {
    DevicesMeterCounterFields,
    DevicesStatusFieldClass,
    DevicesStatusFieldClassifyInput
} from '../../../public/types/devices.statusFieldClassifier.types';

// One slot, filled by app wiring before boot.
const slot: {classifier?: DevicesStatusFieldClassifier} = {};

export function setDevicesStatusFieldClassifier(
    classifier: DevicesStatusFieldClassifier | undefined
): void {
    slot.classifier = classifier;
}

function wired(): DevicesStatusFieldClassifier {
    if (!slot.classifier) {
        throw new Error('Devices status field classifier port is not wired');
    }
    return slot.classifier;
}

export function classify(
    input: DevicesStatusFieldClassifyInput
): DevicesStatusFieldClass | null {
    return wired().classify(input);
}

export function counterFields(
    componentType: string
): DevicesMeterCounterFields | undefined {
    return wired().counterFields(componentType);
}
