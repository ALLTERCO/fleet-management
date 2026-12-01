// Energy repository shapes the energy module shares with the operations module.

import type {EnergyRepository as EnergyRepositoryClass} from '../../adapters/repositories/energyRepository';
import type {ItaliaPoolRegisterRepository as ItaliaPoolRegisterRepositoryClass} from '../../adapters/repositories/italiaPoolRegisterRepository';
import type {SensorRepository as SensorRepositoryClass} from '../../adapters/repositories/sensorRepository';
import type {ItaliaPoolRegisterRow as ItaliaPoolRegisterRowShape} from '../../application/types/energyItaliaPoolRegisterRepository.types';

/** The reads and writes of the stored Italia pool register entries and policies. */
export type ItaliaPoolRegisterStore = ItaliaPoolRegisterRepositoryClass;

/** One stored Italia pool register entry. */
export type ItaliaPoolRegisterRow = ItaliaPoolRegisterRowShape;

/** The sensor event and numeric reads. */
export type SensorStore = SensorRepositoryClass;

/** The energy reads over the default database. */
export type DefaultEnergyStore = EnergyRepositoryClass;
