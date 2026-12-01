import path from 'node:path';

import type {TableSpec} from '../types/placesDashboardsImageMigrationAsset.types';

const CONTENT_TYPE_BY_EXT: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml'
};

export const TABLES: TableSpec[] = [
    {
        name: 'virtual_metadata',
        context: 'component',
        selectSql: `SELECT organization_id, host_shelly_id AS pk_a,
                           component_key AS pk_b, image_path AS value
                      FROM device.virtual_metadata
                     WHERE image_path IS NOT NULL`,
        updateSql: (uuid, row) => ({
            sql: `UPDATE device.virtual_metadata
                     SET image_path = $4
                   WHERE organization_id = $1
                     AND host_shelly_id = $2
                     AND component_key = $3`,
            params: [row.organization_id, row.pk_a, row.pk_b, uuid]
        })
    },
    {
        name: 'virtual_device',
        context: 'device',
        selectSql: `SELECT organization_id, external_id AS pk_a,
                           image_asset_id AS value
                      FROM device.virtual_device
                     WHERE image_asset_id IS NOT NULL`,
        updateSql: (uuid, row) => ({
            sql: `UPDATE device.virtual_device
                     SET image_asset_id = $3
                   WHERE organization_id = $1 AND external_id = $2`,
            params: [row.organization_id, row.pk_a, uuid]
        })
    },
    {
        name: 'blu_device',
        context: 'device',
        selectSql: `SELECT organization_id, external_id AS pk_a,
                           image_asset_id AS value
                      FROM device.blu_device
                     WHERE image_asset_id IS NOT NULL`,
        updateSql: (uuid, row) => ({
            sql: `UPDATE device.blu_device
                     SET image_asset_id = $3
                   WHERE organization_id = $1 AND external_id = $2`,
            params: [row.organization_id, row.pk_a, uuid]
        })
    },
    {
        name: 'groups',
        context: 'group',
        selectSql: `SELECT organization_id, id::text AS pk_a,
                           image_asset_id AS value
                      FROM organization.groups
                     WHERE image_asset_id IS NOT NULL`,
        updateSql: (uuid, row) => ({
            sql: `UPDATE organization.groups
                     SET image_asset_id = $3
                   WHERE organization_id = $1 AND id = $2::integer`,
            params: [row.organization_id, row.pk_a, uuid]
        })
    }
];

export function inferContentType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    return CONTENT_TYPE_BY_EXT[ext] ?? 'application/octet-stream';
}
