// Registers what file transfer needs from the firmware module.

import {FirmwareFacade} from '../../modules/firmware/public/facade/firmware.facade';

import type {FileTransfer} from '../../modules/places-dashboards/application/services/uploads/fileTransfer';
import type {AppLookup} from '../boot/appLookup';

export {FirmwareFacade};

/** The context's firmware facade, with its upload kind registered. */
export function wireFirmwareModule(
    app: AppLookup,
    fileTransfer: FileTransfer
): FirmwareFacade {
    const firmware = app.get(FirmwareFacade);
    fileTransfer.registerUploadKind('firmware', firmware.uploadHandler());
    return firmware;
}
