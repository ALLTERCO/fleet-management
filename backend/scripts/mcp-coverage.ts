import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import * as path from 'node:path';

import 'reflect-metadata';

import {Module} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';

import {OperationCoverage} from '../src/modules/ai-assistant/application/services/ai/operationCoverage';
import {OperationCoverageData} from '../src/modules/ai-assistant/application/utils/ai/operationCoverageData';

import type {
    CatalogMethodRow,
    EventInventoryRow,
    HttpInventoryRow,
    RpcInventoryRow
} from '../src/modules/ai-assistant/application/types/aiAssistantOperationCoverage.types';

const root = path.resolve(__dirname, '../..');

function readJson<T>(relativePath: string): T {
    return JSON.parse(readFileSync(path.join(root, relativePath), 'utf8')) as T;
}

// The web mounts: the platform server first, then the app's route list.
const webMountFiles = [
    'backend/src/platform/web/index.ts',
    'backend/src/app/wiring/webRoutes.wiring.ts'
];

@Module({providers: [OperationCoverageData, OperationCoverage]})
class CoverageCliModule {}

async function main(): Promise<void> {
    const app = await NestFactory.createApplicationContext(CoverageCliModule, {
        logger: false
    });
    const report = app.get(OperationCoverage).buildOperationCoverage({
        rpcInventory: readJson<{methods: RpcInventoryRow[]}>(
            'docs/generated/backend-rpc-inventory.json'
        ),
        httpInventory: readJson<{routes: HttpInventoryRow[]}>(
            'docs/generated/backend-http-inventory.json'
        ),
        eventInventory: readJson<{events: EventInventoryRow[]}>(
            'docs/generated/backend-event-inventory.json'
        ),
        catalogMethods: readJson<{methods: CatalogMethodRow[]}>(
            'docs/generated/api-catalog.json'
        ).methods,
        webMountSource: webMountFiles
            .map((file) => readFileSync(path.join(root, file), 'utf8'))
            .join('\n')
    });

    const output = path.resolve(
        process.argv[2] ??
            path.join(
                root,
                'report/mcp-review-2026-09-15/operation-coverage.json'
            )
    );
    const artifact = {
        reportKind: 'mcp-operation-coverage',
        generatedAt: new Date().toISOString(),
        evidence: {
            rpc: 'docs/generated/backend-rpc-inventory.json',
            http: 'docs/generated/backend-http-inventory.json',
            events: 'docs/generated/backend-event-inventory.json',
            catalog: 'docs/generated/api-catalog.json',
            mounts: webMountFiles
        },
        ...report
    };

    mkdirSync(path.dirname(output), {recursive: true});
    writeFileSync(output, `${JSON.stringify(artifact, null, 2)}\n`);
    process.stdout.write(
        `${JSON.stringify({status: report.status, totals: report.totals, unclassified: report.unclassified}, null, 2)}\n`
    );
    if (report.status !== 'complete') process.exitCode = 1;
    await app.close();
}

void main();
