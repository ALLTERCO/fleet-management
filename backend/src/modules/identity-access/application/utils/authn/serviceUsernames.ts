// Names of Fleet's own service identities. A leaf module so any layer can
// import them without creating a cycle.

export const NODE_RED_SERVICE_USERNAME = 'fleet-nodered';
export const GRAFANA_SERVICE_USERNAME = 'fleet-grafana';

// created_by on rows the login-role backfill CLI writes. The assignment writer
// refuses it as a person's name, so only the CLI can write a row with it.
export const LOGIN_ROLE_MIRROR_CREATED_BY = 'migrate-legacy-role-assignments';
