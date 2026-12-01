// Backup transfer contract called by file transfer, implemented by the lifecycle backup
import type {Caller} from '@platform/rpc/Caller';

/** The backup component's methods other modules call for file transfers. */
export interface BackupFileTransfer {
    /** Stores an uploaded backup archive; callers only pass the result on. */
    importBackup(input: {
        fileBuffer: Buffer;
        organizationId: string | null;
        sender: Caller;
        requestedName?: string;
        originalFileName?: string;
    }): Promise<object>;

    /** Resolves a stored backup to the file a download reads. */
    resolveFileForTransfer(
        id: string,
        sender: Caller
    ): Promise<{filePath: string; fileName: string; sizeBytes: number}>;

    /** Audits the start and end of a backup download. */
    auditDownloadChunk(
        sender: Caller,
        id: string,
        chunk: {offset: number; eof: boolean}
    ): Promise<void>;
}
