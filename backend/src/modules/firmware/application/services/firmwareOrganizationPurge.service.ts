import fs from 'node:fs/promises';
import path from 'node:path';

import {Injectable} from '@nestjs/common';
import {temporaryFirmwareUploadsPath} from '@platform/config/firmware';
import {kv} from '@platform/redis/services/redisServices.service';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    type FirmwareOrganizationPurge,
    type FirmwareOrganizationPurger
} from '../types/firmware.interfaces';
import {artifactKey} from '../utils/firmwareFiles.utils';
import {FirmwareTemporaryFilesService} from './firmwareTemporaryFiles.service';

// Fence check cadence of the directory scan, as for upload staging.
const PURGE_FENCE_BATCH_SIZE = 200;
const ARTIFACT_PATTERN =
    /-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[a-z0-9]+$/i;

type PurgeRefusal =
    | 'organization_firmware_scope_invalid'
    | 'organization_firmware_owner_unverified'
    | 'organization_firmware_residue';

/** Removes a closed tenant's temporary firmware images, refusing anything it cannot prove is theirs. */
@Injectable()
export class FirmwareOrganizationPurgeService
    implements FirmwareOrganizationPurger
{
    public constructor(
        private readonly temporaryFiles: FirmwareTemporaryFilesService
    ) {}

    public async purge(
        input: FirmwareOrganizationPurge
    ): Promise<{filePaths: string[]}> {
        const filePaths = new Set<string>();
        for (const artifact of input.artifacts) {
            input.signal.throwIfAborted();
            if (
                (await this.readOwner(
                    artifact.artifactId,
                    artifact.storageFileName
                )) !== input.organizationId
            )
                throw this.refuse('organization_firmware_owner_unverified');
            await this.remove(input, artifact.storageFileName, filePaths);
        }
        await this.sweepDirectory(input, filePaths);
        return {filePaths: [...filePaths]};
    }

    // Files the deletion did not list still go when their stored owner is the tenant.
    private async sweepDirectory(
        input: FirmwareOrganizationPurge,
        filePaths: Set<string>
    ): Promise<void> {
        const directory = await fs
            .opendir(temporaryFirmwareUploadsPath)
            .catch((error: NodeJS.ErrnoException) => {
                if (error.code === 'ENOENT') return null;
                throw error;
            });
        if (!directory) return;
        let inspected = 0;
        for await (const entry of directory) {
            input.signal.throwIfAborted();
            if (++inspected % PURGE_FENCE_BATCH_SIZE === 0)
                await input.assertFence();
            if (!entry.isFile() || entry.isSymbolicLink())
                throw this.refuse('organization_firmware_scope_invalid');
            const artifactId = ARTIFACT_PATTERN.exec(entry.name)?.[1];
            if (!artifactId)
                throw this.refuse('organization_firmware_owner_unverified');
            if (
                (await this.readOwner(artifactId, entry.name)) !==
                input.organizationId
            )
                continue;
            await this.remove(input, entry.name, filePaths);
        }
    }

    private async readOwner(
        artifactId: string,
        storageFileName: string
    ): Promise<string> {
        const match = ARTIFACT_PATTERN.exec(storageFileName);
        if (
            path.basename(storageFileName) !== storageFileName ||
            match?.[1] !== artifactId
        )
            throw this.refuse('organization_firmware_scope_invalid');
        const raw = await kv.get(artifactKey(artifactId));
        let parsed: unknown;
        try {
            parsed = raw ? JSON.parse(raw) : null;
        } catch {
            throw this.refuse('organization_firmware_owner_unverified');
        }
        const record = parsed as {
            artifactId?: unknown;
            storageFileName?: unknown;
            owner?: {organizationId?: unknown; userId?: unknown};
        } | null;
        if (
            !record ||
            typeof record !== 'object' ||
            record.artifactId !== artifactId ||
            record.storageFileName !== storageFileName ||
            typeof record.owner?.organizationId !== 'string' ||
            !record.owner.organizationId ||
            typeof record.owner.userId !== 'string' ||
            !record.owner.userId
        )
            throw this.refuse('organization_firmware_owner_unverified');
        return record.owner.organizationId;
    }

    private async remove(
        input: FirmwareOrganizationPurge,
        storageFileName: string,
        filePaths: Set<string>
    ): Promise<void> {
        input.signal.throwIfAborted();
        await input.assertFence();
        const target = path.join(temporaryFirmwareUploadsPath, storageFileName);
        try {
            const stat = await fs.lstat(target);
            if (!stat.isFile() || stat.isSymbolicLink())
                throw this.refuse('organization_firmware_scope_invalid');
            await fs.unlink(target);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        try {
            await fs.lstat(target);
            throw this.refuse('organization_firmware_residue');
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        await this.temporaryFiles.forgetFile(target);
        filePaths.add(target);
    }

    private refuse(reason: PurgeRefusal): DomainError {
        return new DomainError('ValidationFailed', {
            message: reason,
            details: {reason}
        });
    }
}
