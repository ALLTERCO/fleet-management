// Plain types organization's events port takes (TARGET 6.4).

/** A JSON-RPC event organization sends to subscribed clients. */
export interface OrganizationEvent {
    method: string;
    params: object;
}

/** Delivery data for an organization event: the tenant it belongs to. */
export interface OrganizationEventData {
    organizationId?: string;
}
