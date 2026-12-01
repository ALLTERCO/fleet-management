// Energy repositories for the operations module; methods hand out or forward internals

import {Injectable} from '@nestjs/common';

import {defaultEnergyRepository} from '../../adapters/repositories/energyRepository';
import {ItaliaPoolRegisterRepository} from '../../adapters/repositories/italiaPoolRegisterRepository';
import {SensorRepository} from '../../adapters/repositories/sensorRepository';

import type {
    DefaultEnergyStore,
    ItaliaPoolRegisterStore,
    SensorStore
} from '../types/energy.operations.types';

/** The energy repositories the operations verdicts read. */
@Injectable()
export class EnergyOperationsFacade {
    public constructor(
        private readonly italiaPoolRegisterRepository: ItaliaPoolRegisterRepository,
        private readonly sensorRepository: SensorRepository
    ) {}

    /** The stored Italia pool register entries and policies. */
    public italiaPoolRegister(): ItaliaPoolRegisterStore {
        return this.italiaPoolRegisterRepository;
    }

    /** The sensor event and numeric reads. */
    public sensors(): SensorStore {
        return this.sensorRepository;
    }

    /** Forwards to defaultEnergyRepository. */
    public defaultEnergyRepository(): Promise<DefaultEnergyStore> {
        return defaultEnergyRepository();
    }
}
