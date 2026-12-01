import {
    FIRMWARE_LIBRARY_ID_REGEX,
    FIRMWARE_LIBRARY_ITEM_RESOURCE_TYPE
} from '@contracts/firmwareConstants';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {PlacesDashboardsFacade} from '@modules/places-dashboards/public/facade/placesDashboards.facade';
import {Inject, Injectable} from '@nestjs/common';
import {firmwareLibraryPath} from '@platform/config/firmware';
import {Registry} from '@platform/rpc/services/Registry';
import {buildListResponse} from '@platform/rpc/utils/listResponse';
import {DomainError} from '@platform/shared/errors/domainError';
import {isSaasMode} from '@platform/shared/saasMode';
import {computeSha256} from '@platform/shared/services/fileSha256';
import {bestEffort} from '@platform/shared/services/fireAndForget';

import {FIRMWARE_LIBRARY_LOGGER} from '../types/firmware.tokens';
import {
    applyLibraryEntryUpdate,
    FIRMWARE_LIBRARY_REGISTRY,
    getFirmwareLibraryFilePath
} from '../utils/firmwareFiles.utils';
import {libraryItemsForCaller} from '../utils/firmwareLibraryVisibility.utils';
import {firmwareFileTokenFromUrl} from '../utils/firmwareUrl.utils';
import {FirmwareDownloadTokenService} from './firmwareDownloadToken.service';
import {FirmwareFileSystemService} from './firmwareFileSystem.service';
import {FirmwareTemporaryFilesService} from './firmwareTemporaryFiles.service';

import type {
    FirmwareCreateLibraryDownloadUrlResponseDto,
    FirmwareDeleteLibraryEntryResponseDto,
    FirmwareLibraryItemDto,
    FirmwareListLibraryResponseDto,
    FirmwareUpdateLibraryEntryParamsDto,
    FirmwareUpdateLibraryEntryResponseDto
} from '@contracts/firmware.dto';
import type {Caller} from '@platform/rpc/Caller';
import type {Logger} from '@platform/shared/types/logging/logger.interfaces';

const FIRMWARE_LIBRARY_CACHE_TTL = 30_000;

/** The firmware library: shared images device updaters may list and flash. */
@Injectable()
export class FirmwareLibraryService {
    private cache: {items: FirmwareLibraryItemDto[]; ts: number} | null = null;

    public constructor(
        private readonly uploads: PlacesDashboardsFacade,
        private readonly files: FirmwareFileSystemService,
        @Inject(FIRMWARE_LIBRARY_LOGGER) private readonly logger: Logger,
        private readonly temporaryFiles: FirmwareTemporaryFilesService,
        private readonly tokens: FirmwareDownloadTokenService,
        private readonly identityAccess: IdentityAccessFacade,
        private readonly registry: Registry
    ) {}

    public async items(): Promise<FirmwareLibraryItemDto[]> {
        if (
            this.cache &&
            Date.now() - this.cache.ts < FIRMWARE_LIBRARY_CACHE_TTL
        ) {
            return this.cache.items;
        }

        const all = await this.registry.getAll(FIRMWARE_LIBRARY_REGISTRY);
        const items = (
            await Promise.all(
                Object.values(all).map(async (rawItem) => {
                    const item = rawItem as FirmwareLibraryItemDto;
                    if (!item?.id || !item?.storedFileName) return null;
                    if (await this.pruneMissing(item)) return null;
                    return item;
                })
            )
        ).filter((item): item is FirmwareLibraryItemDto => Boolean(item));

        const sorted = items.sort((a, b) => b.uploadedAt - a.uploadedAt);
        this.cache = {items: sorted, ts: Date.now()};
        return sorted;
    }

    public async item(id: string): Promise<FirmwareLibraryItemDto | null> {
        const item = (await this.registry.getFromRegistry(
            FIRMWARE_LIBRARY_REGISTRY,
            id
        )) as FirmwareLibraryItemDto | null;
        if (!item?.id || !item?.storedFileName) return null;
        if (await this.pruneMissing(item)) return null;
        return item;
    }

    public invalidateCache(): void {
        this.cache = null;
    }

    public async list(sender: Caller): Promise<FirmwareListLibraryResponseDto> {
        // On SaaS only provider support sees who uploaded an image.
        const hideUploader =
            isSaasMode() &&
            !this.identityAccess.canCrossOrganizationBoundary(sender);
        try {
            const items = libraryItemsForCaller(
                await this.items(),
                hideUploader
            );
            return buildListResponse(items, items.length, 0, 0);
        } catch (err: unknown) {
            throw DomainError.operationFailed('fetch firmware library', err);
        }
    }

    public async createUploadTicket(
        sender: Caller
    ): Promise<{uploadTicket: string; expiresAt: string}> {
        const {uploads} = this;
        return uploads.uploadTicketResponse(
            await uploads.issueUploadTicket({
                kind: 'firmware',
                user: uploads.uploadTicketUserFromSender(sender)
            })
        );
    }

    public async createDownloadUrl(
        rawId: unknown
    ): Promise<FirmwareCreateLibraryDownloadUrlResponseDto> {
        const item = await this.requireItem(this.assertId(rawId));

        try {
            const token = await this.temporaryFiles.registerFile(
                getFirmwareLibraryFilePath(firmwareLibraryPath, item),
                item.originalFileName,
                {deleteOnExpire: false}
            );
            return {url: `/media/firmware-file/${token}`};
        } catch (err: unknown) {
            throw DomainError.operationFailed(
                'prepare firmware library URL',
                err
            );
        }
    }

    public async updateEntry(
        params: FirmwareUpdateLibraryEntryParamsDto
    ): Promise<FirmwareUpdateLibraryEntryResponseDto> {
        const id = this.assertId(params.id);
        const item = await this.requireItem(id);

        const updated = applyLibraryEntryUpdate(item, params);

        try {
            await this.registry.addToRegistry(
                FIRMWARE_LIBRARY_REGISTRY,
                id,
                updated
            );
            this.invalidateCache();
            return {success: true, item: updated};
        } catch (err: unknown) {
            throw DomainError.operationFailed(
                'update firmware library item',
                err
            );
        }
    }

    public async deleteEntry(
        rawId: unknown
    ): Promise<FirmwareDeleteLibraryEntryResponseDto> {
        const id = this.assertId(rawId);
        const item = await this.requireItem(id);

        try {
            await this.files.deleteIfExists(
                getFirmwareLibraryFilePath(firmwareLibraryPath, item)
            );
            await this.registry.removeFromRegistry(
                FIRMWARE_LIBRARY_REGISTRY,
                id,
                {
                    id
                }
            );
            this.invalidateCache();
            return {success: true};
        } catch (err: unknown) {
            throw DomainError.operationFailed(
                'delete firmware library item',
                err
            );
        }
    }

    /** The library item an FM firmware-file URL points at; null for an external (allowlisted) host. */
    public async resolveLibraryItemForUrl(
        url: URL
    ): Promise<FirmwareLibraryItemDto | null> {
        const token = firmwareFileTokenFromUrl(url);
        if (token === null) return null;
        const temp = await this.tokens.load(token);
        if (!temp) {
            throw DomainError.invalidParams(
                'Firmware download token is unknown or expired'
            );
        }
        const items = await this.items();
        const item = items.find(
            (candidate) =>
                getFirmwareLibraryFilePath(firmwareLibraryPath, candidate) ===
                temp.filePath
        );
        if (!item) {
            throw DomainError.invalidParams(
                'Firmware URL does not map to a library item'
            );
        }
        return item;
    }

    /** The device must fetch exactly the audited image, so the stored blob is checked against its recorded SHA-256. */
    public async assertLibraryChecksum(
        item: FirmwareLibraryItemDto
    ): Promise<void> {
        if (!item.checksum) {
            throw DomainError.invalidParams(
                `Firmware ${item.id} has no recorded checksum`
            );
        }
        const actual = await computeSha256(
            getFirmwareLibraryFilePath(firmwareLibraryPath, item)
        );
        if (actual.toLowerCase() !== item.checksum.toLowerCase()) {
            throw DomainError.invalidParams(
                `Firmware ${item.id} checksum mismatch; refusing to flash`
            );
        }
    }

    private assertId(id: unknown): string {
        if (typeof id !== 'string' || !FIRMWARE_LIBRARY_ID_REGEX.test(id)) {
            throw DomainError.invalidParams('Invalid firmware library ID');
        }
        return id;
    }

    private async requireItem(id: string): Promise<FirmwareLibraryItemDto> {
        const item = await this.item(id);
        if (!item) {
            throw DomainError.notFound(FIRMWARE_LIBRARY_ITEM_RESOURCE_TYPE, id);
        }
        return item;
    }

    private async pruneMissing(item: FirmwareLibraryItemDto): Promise<boolean> {
        const filePath = getFirmwareLibraryFilePath(firmwareLibraryPath, item);
        if (item.storedFileName && (await this.files.exists(filePath))) {
            return false;
        }

        this.logger.warn(
            'Removing stale firmware library item %s (%s) because the backing file is missing',
            item.id,
            item.name || item.originalFileName || item.storedFileName
        );
        await bestEffort(
            'registry-remove.firmware-stale',
            this.registry.removeFromRegistry(
                FIRMWARE_LIBRARY_REGISTRY,
                item.id,
                {
                    id: item.id
                }
            )
        );
        this.invalidateCache();
        return true;
    }
}
