import fs from 'node:fs';
import fsAsync from 'node:fs/promises';

import {Inject, Injectable, Optional} from '@nestjs/common';

import {FIRMWARE_FILE_OPERATIONS} from '../types/firmware.tokens';

import type {FirmwareMoveDeps} from '../types/firmware.interfaces';

/** The file operations firmware's file services share. */
@Injectable()
export class FirmwareFileSystemService {
    public constructor(
        @Optional()
        @Inject(FIRMWARE_FILE_OPERATIONS)
        private readonly operations: FirmwareMoveDeps = {
            rename: fsAsync.rename,
            copyFile: fsAsync.copyFile,
            unlink: fsAsync.unlink
        }
    ) {}

    public async exists(filePath: string): Promise<boolean> {
        try {
            await fsAsync.access(filePath, fs.constants.F_OK);
            return true;
        } catch {
            return false;
        }
    }

    public async deleteIfExists(filePath: string): Promise<void> {
        // Cleanup is best effort: the file may already be gone.
        await fsAsync.unlink(filePath).catch(() => undefined);
    }

    public async moveUploaded(src: string, dest: string): Promise<void> {
        try {
            await this.operations.rename(src, dest);
        } catch (err) {
            if ((err as NodeJS.ErrnoException)?.code !== 'EXDEV') throw err;
            await this.operations.copyFile(src, dest);
            await this.operations.unlink(src);
        }
    }
}
