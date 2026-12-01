import fs from 'node:fs';

import {Injectable} from '@nestjs/common';

import {deployManifestPath} from '../../rpc/types/controlPlaneContract';

export type DbRuntimeStatus = 'unknown' | 'ok' | 'stale' | 'mismatch' | 'error';

export interface DbRuntimeSnapshot {
    status: DbRuntimeStatus;
    statusCode: number;
    checkedAt: string;
    checkedAtMs: number;
    checkAgeSeconds: number;
    lastSuccessfulAt: string;
    lastSuccessfulAtMs: number;
    lastSuccessfulAgeSeconds: number;
    postgresVersion: string;
    postgresMajor: number;
    timescaleVersion: string;
    rawRetentionSeconds: number;
    expectedTimescaleImage: string;
    expectedTimescaleVersion: string;
    error: string;
}

const UNKNOWN: DbRuntimeSnapshot = {
    status: 'unknown',
    statusCode: 0,
    checkedAt: '',
    checkedAtMs: 0,
    checkAgeSeconds: -1,
    lastSuccessfulAt: '',
    lastSuccessfulAtMs: 0,
    lastSuccessfulAgeSeconds: -1,
    postgresVersion: '',
    postgresMajor: -1,
    timescaleVersion: '',
    rawRetentionSeconds: -1,
    expectedTimescaleImage: '',
    expectedTimescaleVersion: '',
    error: ''
};

export function dbRuntimeStatusCode(status: DbRuntimeStatus): number {
    switch (status) {
        case 'ok':
            return 1;
        case 'stale':
            return 2;
        case 'mismatch':
            return 3;
        case 'error':
            return 4;
        default:
            return 0;
    }
}

export function postgresMajorFromVersion(version: string): number {
    const m = version.match(/^(\d+)/);
    return m ? Number(m[1]) : -1;
}

export function timescaleVersionFromImage(image: string): string {
    const imageVersion = image.includes(':')
        ? image.split(':').pop() || ''
        : image;
    const m = imageVersion.match(/^(\d+\.\d+\.\d+)/);
    return m?.[1] ?? '';
}

function compareSemver(a: string, b: string): number {
    const pa = a.split('.').map((v) => Number.parseInt(v, 10));
    const pb = b.split('.').map((v) => Number.parseInt(v, 10));
    for (let i = 0; i < 3; i++) {
        const av = Number.isFinite(pa[i]) ? pa[i] : 0;
        const bv = Number.isFinite(pb[i]) ? pb[i] : 0;
        if (av !== bv) return av < bv ? -1 : 1;
    }
    return 0;
}

export function compareTimescaleRuntime(
    actualVersion: string,
    expectedVersion: string
): DbRuntimeStatus {
    if (!actualVersion || !expectedVersion) return 'unknown';
    const cmp = compareSemver(actualVersion, expectedVersion);
    if (cmp === 0) return 'ok';
    return cmp < 0 ? 'stale' : 'mismatch';
}

export function readExpectedTimescaleImage(
    manifestPath = deployManifestPath()
): string {
    try {
        const raw = fs.readFileSync(manifestPath, 'utf8');
        const manifest = JSON.parse(raw) as {
            shared_services?: {fleet_db?: {image?: unknown}};
        };
        const image = manifest.shared_services?.fleet_db?.image;
        return typeof image === 'string' ? image : '';
    } catch {
        return '';
    }
}

export function buildDbRuntimeSnapshot(input: {
    postgresVersion: string;
    timescaleVersion: string;
    rawRetentionSeconds?: number;
    expectedTimescaleImage: string;
    nowMs?: number;
    error?: string;
}): DbRuntimeSnapshot {
    const nowMs = input.nowMs ?? Date.now();
    const expectedTimescaleVersion = timescaleVersionFromImage(
        input.expectedTimescaleImage
    );
    const status = input.error
        ? 'error'
        : compareTimescaleRuntime(
              input.timescaleVersion,
              expectedTimescaleVersion
          );
    return {
        status,
        statusCode: dbRuntimeStatusCode(status),
        checkedAt: new Date(nowMs).toISOString(),
        checkedAtMs: nowMs,
        checkAgeSeconds: 0,
        lastSuccessfulAt: input.error ? '' : new Date(nowMs).toISOString(),
        lastSuccessfulAtMs: input.error ? 0 : nowMs,
        lastSuccessfulAgeSeconds: input.error ? -1 : 0,
        postgresVersion: input.postgresVersion,
        postgresMajor: postgresMajorFromVersion(input.postgresVersion),
        timescaleVersion: input.timescaleVersion,
        rawRetentionSeconds: input.rawRetentionSeconds ?? -1,
        expectedTimescaleImage: input.expectedTimescaleImage,
        expectedTimescaleVersion,
        error: input.error ?? ''
    };
}

export function buildDbRuntimeErrorSnapshot(
    error: string,
    nowMs = Date.now(),
    previous: DbRuntimeSnapshot = readyDbRuntime().current()
): DbRuntimeSnapshot {
    return {
        ...previous,
        status: 'error',
        statusCode: dbRuntimeStatusCode('error'),
        checkedAt: new Date(nowMs).toISOString(),
        checkedAtMs: nowMs,
        checkAgeSeconds: 0,
        error
    };
}

/** What DbRuntime offers its takers. */
export interface DbRuntimeContract
    extends Pick<DbRuntime, 'current' | 'set' | 'read' | 'reset'> {}

@Injectable()
export class DbRuntime implements DbRuntimeContract {
    private snapshot: DbRuntimeSnapshot = UNKNOWN;

    current(): DbRuntimeSnapshot {
        return this.snapshot;
    }

    set(next: DbRuntimeSnapshot): void {
        this.snapshot = next;
    }

    read(nowMs = Date.now()): DbRuntimeSnapshot {
        const snapshot = this.snapshot;
        if (snapshot.checkedAtMs <= 0) return snapshot;
        return {
            ...snapshot,
            checkAgeSeconds: Math.max(
                0,
                Math.floor((nowMs - snapshot.checkedAtMs) / 1000)
            ),
            lastSuccessfulAgeSeconds: snapshot.lastSuccessfulAtMs
                ? Math.max(
                      0,
                      Math.floor((nowMs - snapshot.lastSuccessfulAtMs) / 1000)
                  )
                : -1
        };
    }

    reset(): void {
        this.snapshot = UNKNOWN;
    }
}

/** What DbRuntimeFactory offers its takers. */
export interface DbRuntimeFactoryContract
    extends Pick<DbRuntimeFactory, 'build'> {}

/** Builds the runtime store; the holder calls it because callers run before Nest boots. */
@Injectable()
export class DbRuntimeFactory implements DbRuntimeFactoryContract {
    static create(): DbRuntime {
        return new DbRuntimeFactory().build();
    }

    build(): DbRuntime {
        return new DbRuntime();
    }
}

// Created on first use so callers before boot and tests still work.
const holder: {instance?: DbRuntime} = {};

/** The db runtime snapshot store, created on first use. */
export function readyDbRuntime(): DbRuntime {
    holder.instance ??= DbRuntimeFactory.create();
    return holder.instance;
}

export function setDbRuntimeSnapshot(next: DbRuntimeSnapshot): void {
    readyDbRuntime().set(next);
}

export function getDbRuntimeSnapshot(nowMs = Date.now()): DbRuntimeSnapshot {
    return readyDbRuntime().read(nowMs);
}

export function resetDbRuntimeSnapshotForTests(): void {
    readyDbRuntime().reset();
}
