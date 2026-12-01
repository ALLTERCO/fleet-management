import {Injectable} from '@nestjs/common';
import {getComponent} from '@platform/rpc/services/Commander';
import {DomainError} from '@platform/shared/errors/domainError';

import {FileTransfer} from './fileTransfer';

import type {FileTransferReadChunkParamsSchemaDto} from '@contracts/fileTransfer.params.dto';
import type {Caller} from '@platform/rpc/Caller';
import type {BackupFileTransfer as BackupComponent} from '../../../public/types/placesDashboards.backupFileTransfer.types';

/** Reads a chunk of a stored file for a download; a backup download is always audited. */
@Injectable()
export class FileTransferReader {
    public constructor(private readonly fileTransfer: FileTransfer) {}

    /** The chunk the request names; a backup chunk is also recorded by the backup namespace. */
    public async readChunk(
        request: FileTransferReadChunkParamsSchemaDto,
        sender: Caller
    ) {
        // A backup download is always audited: no audit target, no read.
        const backups =
            request.kind === 'backup'
                ? (getComponent('backup') as BackupComponent | undefined)
                : undefined;
        if (request.kind === 'backup' && !backups) {
            throw new DomainError('ServiceUnavailable', {
                message: 'backup unavailable',
                details: {service: 'backup'}
            });
        }
        const chunk = await this.fileTransfer.readFileTransferChunk(
            request,
            sender
        );
        await backups?.auditDownloadChunk(sender, request.artifactId, chunk);
        return chunk;
    }
}
