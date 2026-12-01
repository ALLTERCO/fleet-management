// What each slot in services/ports holds. The slot files import nothing from the classes, so a class that calls its slot does not form an import cycle with it; the types are filled in here.

import type {EnergyRepository} from '../../adapters/repositories/energyRepository';

declare module '../services/ports/energyRepository.slot' {
    interface EnergyRepositorySlot extends EnergyRepository {}
}
