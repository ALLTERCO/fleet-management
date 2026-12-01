import {Inject, Injectable} from '@nestjs/common';

import {FIRMWARE_LOGGER} from '../types/firmware.tokens';
import {FirmwareSettingsFileService} from './firmwareSettingsFile.service';

import type {Logger} from '@platform/shared/types/logging/logger.interfaces';
import type {FirmwareControllerConfig} from '../types/firmware.types';

const DEFAULT_FIRMWARE_SETTINGS: Readonly<FirmwareControllerConfig> = {
    enable: true,
    autoUpdateDevices: [],
    autoUpdateChannel: 'stable',
    autoUpdateModes: {}
};

/** The auto-update settings, loaded from and saved to the settings file. */
@Injectable()
export class FirmwareSettingsService {
    private settings: FirmwareControllerConfig | null = null;

    public constructor(
        private readonly file: FirmwareSettingsFileService,
        @Inject(FIRMWARE_LOGGER) private readonly logger: Logger
    ) {}

    // Loaded on first use, as the controller config was loaded when the module was built.
    public read(): FirmwareControllerConfig {
        if (!this.settings) {
            this.settings = this.file.load({
                ...DEFAULT_FIRMWARE_SETTINGS,
                autoUpdateDevices: [],
                autoUpdateModes: {},
                lastAutoUpdateRun: undefined
            });
        }
        return this.settings;
    }

    // Callers do not wait for the disk write; a failed one is logged, not left unhandled.
    public save(): void {
        this.file.save(this.read()).catch((error: unknown) => {
            this.logger.error(
                'Could not save firmware config: %s',
                error instanceof Error ? error.message : String(error)
            );
        });
    }
}
