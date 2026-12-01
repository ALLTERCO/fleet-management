import {Injectable} from '@nestjs/common';

import {AiAssistantFacade} from '../../modules/ai-assistant/public/facade/aiAssistant.facade';
import {DevicesDebugToggles} from '../../modules/devices/public/ports/devices.debugToggles.port';
import {EmLiveDebugCaptureService} from '../../modules/energy/application/services/emLiveDebugCapture';

import type {
    DevicesDebugUntil,
    DevicesEmLiveDebugPage,
    DevicesEmLiveDebugReadInput,
    DevicesEmLiveDebugSetInput,
    DevicesJournalDebugInput
} from '../../modules/devices/public/types/devices.debugToggles.types';

/**
 * devices' debug-toggles port over ai-assistant's facade (journal debug) and
 * energy's EM live debug capture.
 */
@Injectable()
export class DevicesDebugTogglesAdapter implements DevicesDebugToggles {
    public constructor(
        private readonly aiAssistant: AiAssistantFacade,
        private readonly emLiveDebug: EmLiveDebugCaptureService
    ) {}

    public setJournalDebug(
        input: DevicesJournalDebugInput
    ): Promise<DevicesDebugUntil> {
        return this.aiAssistant.setDeviceJournalDebug(input);
    }

    public setEmLiveDebug(
        input: DevicesEmLiveDebugSetInput
    ): Promise<DevicesDebugUntil> {
        return this.emLiveDebug.set(input);
    }

    public readEmLiveDebug(
        input: DevicesEmLiveDebugReadInput
    ): Promise<DevicesEmLiveDebugPage | null> {
        return this.emLiveDebug.read(input);
    }
}
