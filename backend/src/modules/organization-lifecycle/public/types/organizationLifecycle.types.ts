// Plain shapes other modules may use; nothing here reaches into the module's insides.

/** The kind of work an organization activity guards while it runs. */
export type OrganizationActivityKind =
    | 'file'
    | 'dispatch'
    | 'provider'
    | 'stream'
    | 'export';
