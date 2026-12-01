import {Injectable} from '@nestjs/common';
import {
    loadFirmwareSettings,
    saveFirmwareSettings
} from '@platform/config/firmware';

import type {FirmwareControllerConfig} from '../types/firmware.types';

/** The firmware settings in the component config store (components/firmware.json). */
@Injectable()
export class FirmwareSettingsFileService {
    public load(defaults: FirmwareControllerConfig): FirmwareControllerConfig {
        return loadFirmwareSettings(defaults);
    }

    public async save(settings: FirmwareControllerConfig): Promise<void> {
        await saveFirmwareSettings(settings);
    }
}
