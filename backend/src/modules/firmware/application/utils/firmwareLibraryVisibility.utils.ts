import type {FirmwareLibraryItemDto} from '@contracts/firmware.dto';

export const HIDDEN_UPLOADER = 'platform';

// The catalog is shared on purpose; the uploader's name is a platform staff name.
export function libraryItemsForCaller(
    items: FirmwareLibraryItemDto[],
    hideUploader: boolean
): FirmwareLibraryItemDto[] {
    if (!hideUploader) return items;
    return items.map((item) => ({...item, uploadedBy: HIDDEN_UPLOADER}));
}
