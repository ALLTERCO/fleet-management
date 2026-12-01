import {
    type EnergyCurrentParams,
    type EnergyLogicalMeter
} from '@contracts/energy';

import {type SenderCapabilities} from '../../public/types/energy.query.types';
import {
    type DeviceStatusView,
    type PowerChannel
} from '../utils/energy/livePowerChannels.utils';

import type {EnergyRepository} from '../../adapters/repositories/energyRepository';

// DeviceCollector.getDevice in production; a fake map in tests
export type LiveDeviceLookup = (
    shellyID: string
) => DeviceStatusView | undefined;

export type ListMeters = (org: string) => Promise<EnergyLogicalMeter[]>;

export interface DeviceRowParams {
    shellyID: string;
    online: boolean;
    watts: number;
    channels: readonly PowerChannel[];
    detail: 'device' | 'channel';
}

export interface MeterCurrentParams {
    validated: EnergyCurrentParams;
    sender: SenderCapabilities;
    repo: EnergyRepository;
    lookup: LiveDeviceLookup;
    listMeters: ListMeters | undefined;
    detail: EnergyCurrentParams['detail'];
}
