import * as emCounterReadingQueue from '../../modules/energy/application/services/emCounterReadingQueue';
import * as energyClassifier from '../../modules/energy/application/services/energyClassifier';

import type {DevicesStatusFieldClassifier} from '../../modules/devices/public/ports/devices.statusFieldClassifier.port';
import type {
    DevicesMeterCounterFields,
    DevicesStatusFieldClass,
    DevicesStatusFieldClassifyInput
} from '../../modules/devices/public/types/devices.statusFieldClassifier.types';

/** devices' status field classifier port over energy's classifier and counter fields. */
export class DevicesStatusFieldClassifierAdapter
    implements DevicesStatusFieldClassifier
{
    public classify(
        input: DevicesStatusFieldClassifyInput
    ): DevicesStatusFieldClass | null {
        return energyClassifier.classify(input);
    }

    public counterFields(
        componentType: string
    ): DevicesMeterCounterFields | undefined {
        return emCounterReadingQueue.COUNTER_FIELDS[componentType];
    }
}
