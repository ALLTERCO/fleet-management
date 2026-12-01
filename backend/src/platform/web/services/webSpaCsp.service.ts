import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {Injectable} from '@nestjs/common';

import {getLogger} from '../../shared/services/logging/logger';

const SCRIPT_ELEMENT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const HAS_SRC = /\bsrc\s*=/i;

/** Where the SPA bundles keep the index page they serve (the file may be a symlink). */
export function spaIndexPaths(clientPath: string): string[] {
    const paths = [
        path.join(clientPath, 'index.html'),
        path.join(clientPath, '..', 'dist-admin', 'index.html')
    ];
    const reviewRoot = path.join(clientPath, '..', 'dist-review');
    try {
        for (const entry of fs.readdirSync(reviewRoot, {withFileTypes: true})) {
            if (entry.isDirectory() || entry.isSymbolicLink()) {
                paths.push(path.join(reviewRoot, entry.name, 'index.html'));
            }
        }
    } catch {
        // No review bundles in this image.
    }
    return paths;
}

export type ExternalOriginUse = 'connect' | 'image' | 'link';

// Every external origin the SPA source names. 'connect' origins are fetched by
// script (map style, tiles, glyphs) and go into connect-src; 'image' ones load
// under img-src https:; 'link' ones are only shown or opened, never fetched.
export const SPA_EXTERNAL_ORIGINS: Readonly<Record<string, ExternalOriginUse>> =
    {
        'https://tiles.openfreemap.org': 'connect',
        'https://control.shelly.cloud': 'image',
        'https://www.openstreetmap.org': 'link',
        'https://www.geonames.org': 'link',
        'https://leafletjs.com': 'link',
        'https://shelly.com': 'link',
        'https://github.com': 'link',
        'https://gist.github.com': 'link',
        'https://hooks.slack.com': 'link',
        'https://your-studio-flow.twil.io': 'link',
        'https://developers.openai.com': 'link',
        'https://cursor.com': 'link',
        'https://code.visualstudio.com': 'link',
        'https://code.claude.com': 'link',
        'https://claude.com': 'link',
        'https://business-manager.sfm.shelly.cloud': 'link'
    };

function originOf(value: string | undefined): string | undefined {
    if (!value) return undefined;
    try {
        return new URL(value).origin;
    } catch {
        return undefined;
    }
}

/** Origins the page script fetches: the known list plus the operator's map style host. */
export function spaConnectOrigins(mapStyleUrl: string | undefined): string[] {
    const origins = Object.entries(SPA_EXTERNAL_ORIGINS)
        .filter(([, use]) => use === 'connect')
        .map(([origin]) => origin);
    const style = originOf(mapStyleUrl);
    if (style?.startsWith('http') && !origins.includes(style)) {
        origins.push(style);
    }
    return origins;
}

/** What SpaCsp offers its takers. */
export interface SpaCspContract
    extends Pick<SpaCsp, 'inlineScriptHashes' | 'readSpaScriptHashes'> {}

@Injectable()
export class SpaCsp implements SpaCspContract {
    private readonly logger = getLogger('spa-csp');

    /** CSP hash sources for every inline script, over the exact bytes between the tags. */
    inlineScriptHashes(html: string): string[] {
        const hashes = new Set<string>();
        for (const match of html.matchAll(SCRIPT_ELEMENT)) {
            const [, attributes = '', body = ''] = match;
            if (HAS_SRC.test(attributes) || body.length === 0) continue;
            hashes.add(
                `'sha256-${createHash('sha256').update(body).digest('base64')}'`
            );
        }
        return [...hashes];
    }

    /** Read once at start; the served pages do not change while the process runs. */
    readSpaScriptHashes(indexPaths: string[]): string[] {
        const hashes = new Set<string>();
        for (const file of indexPaths) {
            let html: string;
            try {
                html = fs.readFileSync(file, 'utf8');
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
                    this.logger.error(
                        'cannot hash inline scripts in %s',
                        file,
                        {
                            err: error
                        }
                    );
                }
                continue;
            }
            for (const hash of this.inlineScriptHashes(html)) hashes.add(hash);
        }
        return [...hashes];
    }
}
