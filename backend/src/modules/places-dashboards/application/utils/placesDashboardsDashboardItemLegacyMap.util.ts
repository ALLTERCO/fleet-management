import type {DashboardItemKind} from '@contracts/dashboard';

// Not an array index: new kinds in DASHBOARD_ITEM_KINDS would shift the mapping
export const TYPE_TO_KIND: Record<number, DashboardItemKind> = {
    1: 'device',
    2: 'entity',
    3: 'group',
    4: 'action',
    5: 'widget'
};
