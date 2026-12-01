import {type Bucket, Storage} from '@google-cloud/storage';
import {configRc, runtimeMetadata} from '@platform/config';
import {callMethod, queryRows} from '@platform/database/PostgresProvider';

import {
    digest,
    MAX_RECORD_BYTES,
    parseDeletionRecord
} from '../utils/organizationLifecycleDeletionJournal.util';

import type {DeletionRecord} from '../types/organizationLifecycleDeletionJournal.types';

interface JournalConfig {
    bucket: string;
    deploymentId: string;
}

export class OrganizationDeletionJournal {
    private readonly bucket: Bucket;
    private readonly prefix: string;

    constructor(
        readonly config: JournalConfig,
        storage = new Storage({retryOptions: {autoRetry: false}})
    ) {
        if (
            !/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(config.bucket) ||
            !/^[A-Za-z0-9_-]{1,120}$/.test(config.deploymentId)
        )
            throw new Error('invalid deletion journal configuration');
        this.bucket = storage.bucket(config.bucket);
        this.prefix = `fleet-deletions/v1/${config.deploymentId}/`;
    }

    private name(record: DeletionRecord): string {
        if (record.deploymentId !== this.config.deploymentId)
            throw new Error('deletion journal deployment mismatch');
        return `${this.prefix}${digest(record.organizationId)}.json`;
    }

    async checkReady(): Promise<void> {
        const [metadata] = await this.bucket.getMetadata();
        const location = String(metadata.location ?? '').toUpperCase();
        if (
            location !== 'EU' &&
            !/^EUROPE-(WEST|NORTH|SOUTH|CENTRAL)\d+$/.test(location)
        )
            throw new Error('deletion journal must reside in Europe');
        if (
            metadata.iamConfiguration?.uniformBucketLevelAccess?.enabled !==
                true ||
            metadata.iamConfiguration?.publicAccessPrevention !== 'enforced'
        )
            throw new Error(
                'deletion journal must enforce private bucket access'
            );
        if (
            metadata.lifecycle?.rule?.some(
                (rule) => rule.action?.type === 'Delete'
            )
        )
            throw new Error('deletion journal must not expire records');
        const [permissions] = await this.bucket.iam.testPermissions([
            'storage.objects.create',
            'storage.objects.get',
            'storage.objects.list',
            'storage.objects.delete',
            'storage.objects.update'
        ]);
        if (
            !permissions['storage.objects.create'] ||
            !permissions['storage.objects.get'] ||
            !permissions['storage.objects.list'] ||
            permissions['storage.objects.delete'] ||
            permissions['storage.objects.update']
        )
            throw new Error(
                'deletion journal identity permissions are invalid'
            );
    }

    private async read(
        name: string
    ): Promise<{text: string; generation: string}> {
        const file = this.bucket.file(name);
        const [metadata] = await file.getMetadata();
        const generation = String(metadata.generation ?? '');
        const size = Number(metadata.size);
        if (
            !/^[1-9][0-9]*$/.test(generation) ||
            !Number.isSafeInteger(size) ||
            size < 1 ||
            size > MAX_RECORD_BYTES
        )
            throw new Error('invalid deletion journal object metadata');
        const pinned = this.bucket.file(name, {generation});
        const parts: Buffer[] = [];
        let bytes = 0;
        const stream = pinned.createReadStream({validation: 'crc32c'});
        try {
            for await (const chunk of stream) {
                const buffer = Buffer.isBuffer(chunk)
                    ? chunk
                    : Buffer.from(chunk);
                bytes += buffer.length;
                if (bytes > MAX_RECORD_BYTES)
                    throw new Error('deletion journal object too large');
                parts.push(buffer);
            }
        } finally {
            stream.destroy();
        }
        if (bytes !== size)
            throw new Error('deletion journal object size mismatch');
        const text = Buffer.concat(parts).toString('utf8');
        if (this.name(parseDeletionRecord(text)) !== name)
            throw new Error('deletion journal object identity mismatch');
        return {text, generation};
    }

    async append(recordText: string, recordSha256: string): Promise<string> {
        const record = parseDeletionRecord(recordText);
        if (digest(recordText) !== recordSha256)
            throw new Error('deletion journal checksum mismatch');
        const name = this.name(record);
        try {
            await this.bucket.file(name).save(recordText, {
                resumable: false,
                validation: 'crc32c',
                preconditionOpts: {ifGenerationMatch: 0},
                metadata: {
                    contentType: 'application/json',
                    cacheControl: 'no-store'
                }
            });
        } catch (error) {
            if (
                !(error instanceof Error) ||
                !('code' in error) ||
                error.code !== 412
            )
                throw error;
        }
        const existing = await this.read(name);
        if (existing.text !== recordText)
            throw new Error('conflicting deletion journal record');
        return existing.generation;
    }

    async *records(): AsyncGenerator<{
        recordText: string;
        recordSha256: string;
    }> {
        let pageToken: string | undefined;
        let lastName = '';
        const seenTokens = new Set<string>();
        do {
            const [files, next] = await this.bucket.getFiles({
                prefix: this.prefix,
                maxResults: 100,
                autoPaginate: false,
                pageToken
            });
            for (const file of files) {
                if (!file.name.startsWith(this.prefix) || file.name <= lastName)
                    throw new Error('unordered deletion journal listing');
                const {text} = await this.read(file.name);
                yield {recordText: text, recordSha256: digest(text)};
                lastName = file.name;
            }
            const nextToken = next?.pageToken;
            if (nextToken && seenTokens.has(nextToken))
                throw new Error('incomplete deletion journal listing');
            if (nextToken) seenTokens.add(nextToken);
            pageToken = nextToken;
        } while (pageToken);
    }
}

async function db<T>(
    name: string,
    params: Record<string, unknown>
): Promise<T> {
    const result = await callMethod(`organization.fn_deletion_${name}`, params);
    const value = result?.rows?.[0]?.result;
    if (!value || typeof value !== 'object' || value.error)
        throw new Error('deletion journal database acknowledgment failed');
    return value as T;
}

function configuredJournal(): OrganizationDeletionJournal | undefined {
    const config = configRc.organizationDeletionJournal;
    if (!config?.bucket && !config?.deploymentId) return undefined;
    return new OrganizationDeletionJournal(config);
}

export async function journalReadiness(): Promise<boolean> {
    const journal = configuredJournal();
    if (!journal) return false;
    await journal.checkReady();
    const binding = await db<{required: boolean}>('journal_binding', {
        p_deployment_id: journal.config.deploymentId,
        p_bucket: journal.config.bucket
    });
    return binding.required;
}

export async function ensureDeletionJournal(input: {
    operationId: string;
    leaseToken: string;
}): Promise<void> {
    const journal = configuredJournal();
    if (!journal) throw new Error('deletion journal configuration required');
    const record = await db<{
        recordText: string;
        recordSha256: string;
        generation: string;
    }>('journal_record', {
        p_operation_id: input.operationId,
        p_lease_token: input.leaseToken
    });
    const objectGeneration = await journal.append(
        record.recordText,
        record.recordSha256
    );
    const ack = await db<{acknowledged: boolean}>('journal_ack', {
        p_operation_id: input.operationId,
        p_lease_token: input.leaseToken,
        p_generation: record.generation,
        p_record_sha256: record.recordSha256,
        p_object_generation: objectGeneration
    });
    if (ack.acknowledged !== true)
        throw new Error('deletion journal acknowledgment refused');
}

export async function reconcileDeletionJournal(): Promise<{restored: boolean}> {
    const guard = await queryRows<{pending: boolean}>(
        `SELECT CASE WHEN to_regclass('public.fm_organization_restore_guard') IS NULL
            THEN false ELSE true END AS pending`,
        []
    );
    const restored =
        guard[0]?.pending === true &&
        (
            await queryRows<{pending: boolean}>(
                'SELECT pending FROM public.fm_organization_restore_guard WHERE singleton',
                []
            )
        )[0]?.pending === true;
    const binding = await db<{required: boolean}>('journal_binding', {});
    const journal = configuredJournal();
    if (!journal) {
        if (
            binding.required ||
            (restored && runtimeMetadata.deploymentMode !== 'oss')
        )
            throw new Error(
                'restored deployment requires deletion journal reconciliation'
            );
        return {restored};
    }
    await journalReadiness();
    for await (const record of journal.records()) {
        const ack = await db<{replayed: boolean}>('restore_replay', {
            p_record_text: record.recordText,
            p_record_sha256: record.recordSha256,
            p_deployment_id: journal.config.deploymentId,
            p_force: restored
        });
        if (ack.replayed !== true)
            throw new Error('deletion journal replay refused');
    }
    return {restored};
}

export async function reinstallDeletionFences(
    install: (scope: {
        organizationId: string;
        generation: string;
        deviceIds: readonly number[];
    }) => Promise<void>
): Promise<void> {
    let after: string | null = null;
    for (;;) {
        const page = await db<{
            fences: Array<{
                operationId: string;
                organizationId: string;
                generation: string;
                deviceIds: number[];
            }>;
        }>('fence_page', {p_after: after});
        for (const fence of page.fences) await install(fence);
        if (page.fences.length < 128) return;
        const next: string = page.fences[page.fences.length - 1].operationId;
        if (next === after)
            throw new Error('deletion fence pagination stalled');
        after = next;
    }
}

export async function clearDeletionRestoreQuarantine(): Promise<void> {
    const pending = await queryRows<{pending: string}>(
        "SELECT count(*)::text AS pending FROM organization.deletion_operation WHERE state <> 'active_data_deleted'",
        []
    );
    if (pending[0]?.pending !== '0')
        throw new Error('organization restore cleanup remains pending');
    await queryRows(
        'UPDATE public.fm_organization_restore_guard SET pending=false WHERE singleton',
        []
    );
}
