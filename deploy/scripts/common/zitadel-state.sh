# shellcheck shell=bash
# Shared Zitadel DB-state truth. Sourced by private deploy.sh and public
# deploy-public.sh. Each caller resolves the zitadel-db container its own way
# (compat lookup vs public container_name) and delegates the event-store probe
# here so the marker-table set lives in exactly one place.

# DB-truth: is the Zitadel event store present? A stale state/zitadel.env can
# outlive a wiped volume, and start-from-setup on an empty DB fails. Any one
# marker table (events/events2 across versions, or projection/system) counts.
# Args: <container> [psql_user=postgres] [psql_db=zitadel]. Empty container -> 1.
zitadel_event_store_initialized() {
    local container="$1"
    local user="${2:-postgres}"
    local db="${3:-zitadel}"
    [ -n "$container" ] || return 1
    [ "$(docker exec "$container" psql -U "$user" -d "$db" -tAc \
          "SELECT (to_regclass('eventstore.events') IS NOT NULL
                OR to_regclass('eventstore.events2') IS NOT NULL
                OR to_regclass('projections.current_states') IS NOT NULL
                OR to_regclass('system.instances') IS NOT NULL);" \
          2>/dev/null | tr -d '[:space:]')" = "t" ]
}

# Local Zitadel means an unset or localhost ZITADEL_BOOTSTRAP_URL; otherwise the
# stack uses that central Zitadel and runs none of its own.
zitadel_is_local() {
    local host="${ZITADEL_BOOTSTRAP_URL:-}"
    [ -n "$host" ] || return 0
    host="${host#*://}"
    host="${host%%/*}"
    case "$host" in
        \[*) host="${host#\[}"; host="${host%%\]*}" ;;
        *)   host="${host%%:*}" ;;
    esac
    case "$host" in
        localhost|127.0.0.1|::1) return 0 ;;
    esac
    return 1
}

# A stack on a central Zitadel gets its login settings from the central
# registration, never by bootstrapping with the instance admin key.
zitadel_external_state_check() {
    local state_file="$1" key missing=""
    if [ ! -f "$state_file" ]; then
        echo "ERROR: $state_file is missing. Copy this client's registration from the central Zitadel there first." >&2
        return 1
    fi
    for key in ZITADEL_ISSUER_URL ZITADEL_CLIENT_PROJECT_ID ZITADEL_CLIENT_FRONTEND_CLIENT_ID \
        ZITADEL_CLIENT_BACKEND_CLIENT_ID FM_CLIENT_ORG_ID FM_PLATFORM_ORG_ID; do
        grep -q "^${key}=." "$state_file" || missing="$missing $key"
    done
    if [ -n "$missing" ]; then
        echo "ERROR: $state_file lacks:$missing" >&2
        return 1
    fi
}

# The stack's zitadel-db, found under current or legacy container names.
zitadel_db_initialized() {
    local id
    id="$(compat_service_container_id "${COMPOSE_PROJECT_NAME:-fm}" zitadel-db 2>/dev/null || true)"
    zitadel_event_store_initialized "$id" \
        "${ZITADEL_POSTGRES_USER:-postgres}" "${ZITADEL_POSTGRES_DB:-zitadel}"
}
