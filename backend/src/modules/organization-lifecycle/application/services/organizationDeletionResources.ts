import * as fs from 'node:fs/promises';
import * as path from 'node:path';

import {PlacesDashboardsPathsFacade} from '@modules/places-dashboards/public/facade/placesDashboards.paths.facade';
import {callMethod} from '@platform/database/PostgresProvider';
import {getInstanceId} from '@platform/redis/utils/redisInstanceId.util';
import {
    backgroundsPath,
    emReportsPath,
    reportImagesPath
} from '@platform/web/utils/webUploadPaths.util';

import {fileError} from '../utils/organizationLifecycleDeletionResources.util';

import type {OrganizationActivityKind} from '../../public/types/organizationLifecycle.types';
import type {DeletionFileContext} from '../types/organizationLifecycleDeletionResources.types';

async function lifecycleCall<T>(
    method: string,
    params: Record<string, unknown>
): Promise<T> {
    const response = await callMethod(method, params);
    const result = response?.rows?.[0]?.result as
        | (T & {error?: string})
        | undefined;
    if (!result || result.error)
        throw new Error(result?.error ?? 'organization lifecycle unavailable');
    return result;
}

export async function assertOrganizationWritable(
    organizationId: string
): Promise<void> {
    const result = await lifecycleCall<{writable: boolean}>(
        'organization.fn_deletion_writable',
        {p_organization_id: organizationId}
    );
    if (!result.writable) throw new Error('organization_deletion_fenced');
}

export async function withOrganizationActivity<T>(
    input: {organizationId: string; kind: OrganizationActivityKind},
    work: (assertWritable: () => Promise<void>) => Promise<T>
): Promise<T> {
    const {activityId} = await lifecycleCall<{activityId: string}>(
        'organization.fn_deletion_activity_begin',
        {
            p_organization_id: input.organizationId,
            p_kind: input.kind,
            p_instance_id: getInstanceId()
        }
    );
    let outcome: {ok: true; value: T} | {ok: false; error: unknown};
    try {
        outcome = {
            ok: true,
            value: await work(() =>
                assertOrganizationWritable(input.organizationId)
            )
        };
    } catch (error) {
        outcome = {ok: false, error};
    }
    try {
        await lifecycleCall('organization.fn_deletion_activity_end', {
            p_activity_id: activityId,
            p_organization_id: input.organizationId
        });
    } catch (error) {
        if (!outcome.ok)
            throw new AggregateError(
                [outcome.error, error],
                'organization activity and settlement failed'
            );
        throw error;
    }
    if (!outcome.ok) throw outcome.error;
    return outcome.value;
}

async function removeOwnedTree(
    root: string,
    target: string,
    input: DeletionFileContext
): Promise<void> {
    const resolvedRoot = path.resolve(root);
    const resolved = path.resolve(target);
    if (
        resolved === resolvedRoot ||
        !resolved.startsWith(`${resolvedRoot}${path.sep}`)
    )
        throw fileError('organization_file_scope_invalid');
    const relative = path.relative(resolvedRoot, resolved);
    let current = resolvedRoot;
    for (const segment of relative.split(path.sep)) {
        current = path.join(current, segment);
        try {
            if ((await fs.lstat(current)).isSymbolicLink())
                throw fileError('organization_file_symlink');
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
            throw error;
        }
    }
    input.signal.throwIfAborted();
    await input.assertFence();
    const stat = await fs.lstat(resolved);
    if (stat.isDirectory()) {
        const directory = await fs.opendir(resolved);
        for await (const entry of directory)
            await removeOwnedTree(
                resolvedRoot,
                path.join(resolved, entry.name),
                input
            );
        await fs.rmdir(resolved);
    } else {
        if (!stat.isFile())
            throw fileError('organization_file_type_unsupported');
        await fs.unlink(resolved);
    }
}

export async function purgeOrganizationFiles(
    paths: PlacesDashboardsPathsFacade,
    input: DeletionFileContext
): Promise<void> {
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(input.organizationId))
        throw fileError('organization_file_identifier_unsupported');
    for (const root of [backgroundsPath, reportImagesPath, paths.assetRoot()])
        await removeOwnedTree(
            root,
            path.join(root, input.organizationId),
            input
        );
    let after: string | null = null;
    for (;;) {
        const response: {
            files: Array<{
                key: string;
                kind: 'visual' | 'report' | 'floor';
                path: string;
            }>;
        } = await lifecycleCall('organization.fn_deletion_file_page', {
            p_operation_id: input.operationId,
            p_lease_token: input.leaseToken,
            p_after: after
        });
        for (const file of response.files) {
            if (file.kind === 'visual') {
                const disk = paths.resolveAssetDiskPath(file.path);
                if (
                    !disk?.startsWith(
                        `${path.join(paths.assetRoot(), input.organizationId)}${path.sep}`
                    )
                )
                    throw fileError('organization_file_scope_invalid');
                await removeOwnedTree(paths.assetRoot(), disk, input);
            } else if (file.kind === 'floor') {
                if (!/^[1-9][0-9]*$/.test(file.path))
                    throw fileError('organization_file_scope_invalid');
                await removeOwnedTree(
                    paths.floorPlanUploadRoot(),
                    path.join(paths.floorPlanUploadRoot(), file.path),
                    input
                );
            } else {
                if (
                    !/^(uploads\/reports\/)?[^/\\]+$/.test(file.path) ||
                    ['.', '..'].includes(file.path)
                )
                    throw fileError('organization_file_scope_invalid');
                await removeOwnedTree(
                    emReportsPath,
                    path.join(emReportsPath, path.basename(file.path)),
                    input
                );
            }
            after = file.key;
        }
        if (response.files.length < 128) break;
    }
}
