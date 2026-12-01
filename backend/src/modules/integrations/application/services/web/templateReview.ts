import fs from 'node:fs';
import path from 'node:path';

import {tuning} from '@platform/config/tuning';
import {sendFileByName} from '@platform/web/utils/webSendFileByName.util';
import express from 'express';

import {
    decodedPath,
    invalidBundle
} from '../../utils/integrationsTemplateReview.util';

import type {ReviewBundle} from '../../types/integrationsTemplateReview.types';

function readBundles(root: string): ReviewBundle[] {
    const catalog: unknown = JSON.parse(
        fs.readFileSync(path.join(root, 'templates.json'), 'utf8')
    );
    if (
        !catalog ||
        typeof catalog !== 'object' ||
        !('schemaVersion' in catalog) ||
        catalog.schemaVersion !== 1 ||
        !('templates' in catalog) ||
        !Array.isArray(catalog.templates) ||
        catalog.templates.length === 0 ||
        catalog.templates.length > 64
    )
        invalidBundle();

    const seen = new Set<string>();
    return catalog.templates.map((entry: unknown) => {
        if (
            !entry ||
            typeof entry !== 'object' ||
            !('id' in entry) ||
            typeof entry.id !== 'string' ||
            !/^[a-z0-9][a-z0-9-]{0,63}$/.test(entry.id) ||
            entry.id === 'all' ||
            seen.has(entry.id) ||
            !('basePath' in entry) ||
            entry.basePath !== `/templates/${entry.id}/`
        )
            invalidBundle();
        seen.add(entry.id);
        const directory = path.join(root, entry.id);
        if (
            !fs.existsSync(directory) ||
            !fs.statSync(directory).isDirectory() ||
            fs.realpathSync(directory) !==
                path.join(fs.realpathSync(root), entry.id) ||
            !fs.existsSync(path.join(directory, 'index.html'))
        )
            invalidBundle();
        return {id: entry.id, basePath: entry.basePath, directory};
    });
}

function registerBundle(router: express.Router, bundle: ReviewBundle): void {
    const files = express.Router({caseSensitive: true});
    files.use((req, res, next) => {
        const pathname = decodedPath(req.path);
        if (pathname === undefined) {
            res.sendStatus(400);
            return;
        }
        if (
            pathname.endsWith('.tmpl') ||
            pathname.split('/').some((part) => part.startsWith('.'))
        ) {
            res.sendStatus(404);
            return;
        }
        next();
    });
    files.use(
        '/assets',
        express.static(path.join(bundle.directory, 'assets'), {
            maxAge: '1y',
            immutable: true,
            etag: false
        }),
        (_req, res) => {
            res.sendStatus(404);
        }
    );
    files.use(
        express.static(bundle.directory, {
            index: false,
            setHeaders: (res) => {
                res.setHeader('Cache-Control', 'no-cache');
            }
        })
    );
    files.get('/{*splat}', (req, res) => {
        const pathname = decodedPath(req.path) ?? '';
        if (pathname.startsWith('/assets/') || /\.\w+$/.test(pathname)) {
            res.sendStatus(404);
            return;
        }
        res.setHeader('Cache-Control', 'no-cache');
        sendFileByName(res, path.join(bundle.directory, 'index.html'));
    });
    router.use(`/${bundle.id}`, files);
}

export function registerTemplateReview(
    app: express.Express,
    root: string
): void {
    // These routes have no login: serve them only where a test host opts in.
    if (!tuning.http.templateReviewEnabled || !fs.existsSync(root)) return;
    const bundles = readBundles(root);
    const router = express.Router({caseSensitive: true});
    const links = bundles
        .map(
            ({id, basePath}) =>
                `<li><a href="${basePath}" target="_blank" rel="noopener">${id}</a></li>`
        )
        .join('');
    router.get('/', (_req, res) => {
        res.setHeader('Cache-Control', 'no-cache');
        res.type('html').send(
            `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Template review</title></head><body><main><h1>Template review</h1><p>All views share this instance's data. Changes in one view affect the others.</p><ul><li><a href="/" target="_blank" rel="noopener">Fleet Manager</a></li>${links}</ul></main></body></html>`
        );
    });
    for (const bundle of bundles) registerBundle(router, bundle);
    router.use((_req, res) => {
        res.sendStatus(404);
    });
    app.use('/templates', router);
}
