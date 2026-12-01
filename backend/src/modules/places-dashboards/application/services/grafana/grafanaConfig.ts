import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

import {Injectable} from '@nestjs/common';
import {CFG_FOLDER} from '@platform/config';

/** The Grafana integration's stored config file. */
@Injectable()
export class GrafanaConfig {
    /** The stored config; none stored answers an empty one. */
    public async read() {
        const filePath = join(CFG_FOLDER, 'grafana', 'config.json');
        try {
            return JSON.parse(await readFile(filePath, 'utf-8'));
        } catch (err: unknown) {
            if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT')
                return {};
            throw err;
        }
    }
}
