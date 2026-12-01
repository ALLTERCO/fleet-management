export const ORGANIZATION_EXPORT_BACKUP_DATASETS = [
    'backup-metadata',
    'backup-public-content'
] as const;

export function backupSection(
    name: string
): {section: string; format: 'json' | 'javascript'} | null {
    if (
        /^(?:auth|secrets|credentials|ble_bondings|matter_storage|certificates|private_keys)(?:[/.]|$)/i.test(
            name
        )
    )
        return null;
    if (/^(?:shelly|manifest)\.json$/i.test(name))
        return {section: 'device-identity', format: 'json'};
    if (
        /^(?:config|sys|wifi|mqtt|cloud|ble|bthome|eth|ws|http|modbus|(?:switch|cover|light|input|em|em1|pm1|temperature|humidity|script|schedule|webhook):[0-9]+)\.json$/i.test(
            name
        )
    )
        return {section: 'configuration', format: 'json'};
    if (/^(?:scripts?(?:\/[^/]+)?\.json|scripts?\/[^/]+\.js)$/i.test(name))
        return {
            section: 'scripts',
            format: name.endsWith('.js') ? 'javascript' : 'json'
        };
    if (/^schedules?(?:\/[^/]+)?\.json$/i.test(name))
        return {section: 'schedules', format: 'json'};
    if (/^kvs(?:\/[^/]+)?\.json$/i.test(name))
        return {section: 'customer-kvs', format: 'json'};
    if (
        /^(?:webhooks|dynamic_components|persistent_counters)(?:\/[^/]+)?\.json$/i.test(
            name
        )
    )
        return {section: name.split(/[/.]/)[0], format: 'json'};
    throw new Error('organization_export_unknown_backup_member');
}
