import * as path from 'node:path';

import type express from 'express';

// Express refuses an absolute path when any parent folder starts with a dot; `root` limits that check to the file name.
// No callback: Express then sends errors to next(err), so a missing file always ends the request with 404.
export function sendFileByName(res: express.Response, filePath: string): void {
    res.sendFile(path.basename(filePath), {
        root: path.dirname(filePath),
        dotfiles: 'deny'
    });
}

export function downloadByName(
    res: express.Response,
    dir: string,
    fileName: string
): void {
    res.download(fileName, fileName, {root: dir});
}
