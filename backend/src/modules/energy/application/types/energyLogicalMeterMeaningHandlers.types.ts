import type {EnergyLogicalMeter} from '@contracts/energy';
import type {LogicalMeterMeaningRepository} from './energyLogicalMeterMeaningRepository.types';

export interface LogicalMeterMeaningSender {
    getOrganizationId(): string | undefined;
    getUserId?(): string | undefined;
}

export interface LogicalMeterMeaningHandlerDeps {
    sender: LogicalMeterMeaningSender;
    repo: LogicalMeterMeaningRepository;
    meterForId: (
        organizationId: string,
        meterId: number
    ) => Promise<EnergyLogicalMeter | null>;
    kindExists: (organizationId: string, kindId: string) => Promise<boolean>;
    listMeters: (organizationId: string) => Promise<EnergyLogicalMeter[]>;
    canAccessDevice: (
        deviceId: number,
        operation: 'read' | 'update'
    ) => Promise<boolean>;
    now?: () => Date;
}
