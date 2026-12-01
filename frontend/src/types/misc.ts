export type notification_type_t = 'success' | 'info' | 'warning' | 'error';

export interface action_actor_t {
    kind: 'node-red' | 'person';
    id: string;
    at: string;
    flowId?: string;
    flowName?: string;
}

export interface action_t {
    name: string;
    id: string;
    type: string;
    actions: any[];
    icon?: string;
    createdBy?: action_actor_t;
    changedBy?: action_actor_t;
}
