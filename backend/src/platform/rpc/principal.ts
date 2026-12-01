// A leaf module, so observability can name it without importing device types.

/** Who is acting: a human (`user`), an automation/API key (`service_user`),
 *  or an internal FM process (`system`). Used to tell humans from automations
 *  in slow-operation diagnostics. */
export type PrincipalType = 'user' | 'service_user' | 'system';
