import type {EnergyOverrideCache} from '../services/energyOverrideCache';
import type {DeviceAccessSender} from './energyDeviceAccessFilter.types';
import type {PointOverrideRepoSeam} from './energyPointOverrideHandler.types';

interface PointOverrideSender extends DeviceAccessSender {
    getUserId?(): string | undefined;
}

export interface PointOverrideHandlerDeps {
    sender: PointOverrideSender;
    repo: PointOverrideRepoSeam;
    overrideCache: EnergyOverrideCache;
}
