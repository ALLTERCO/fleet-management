import type {Caller} from '@platform/rpc/Caller';
import type {DeviceAccessSender} from './energyDeviceAccessFilter.types';

export type BaselineSender = Caller & DeviceAccessSender;
