#!/usr/bin/env bash
# Reconcile Redis ACL from the host file when Redis is already running.

set -euo pipefail

: "${REDIS_ADMIN_PASSWORD:?REDIS_ADMIN_PASSWORD is required}"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
DEPLOY_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
container_name="${REDIS_CONTAINER:-fm-redis}"
aclfile_path="${REDIS_ACLFILE:-${STATE_DIR:-$DEPLOY_DIR/state}/redis-users.acl}"

if [ ! -s "$aclfile_path" ]; then
    echo "ERROR: Redis ACL file is missing or empty: $aclfile_path" >&2
    exit 1
fi

if ! docker ps --format '{{.Names}}' | grep -Fxq "$container_name"; then
    exit 0
fi

# The admin password reaches redis-cli through its environment, and each
# command through stdin, so neither shows in a process list. redis-cli exits 0
# on an error reply, so the reply text is the only result.
export REDISCLI_AUTH="$REDIS_ADMIN_PASSWORD"
REDISCLI_HISTFILE=/dev/null
export REDISCLI_HISTFILE

redis_admin() {
    printf '%s\n' "$1" | docker exec -i -e REDISCLI_AUTH -e REDISCLI_HISTFILE "$container_name" \
        redis-cli --user fm-admin --no-auth-warning 2>&1
}

# A token with a quote or backslash would be split differently by redis-cli.
acl_token_ok() {
    case "$1" in
        *[\"\'\\]*) return 1 ;;
    esac
    return 0
}

reconcile_acl() {
    local line live_acl user reply tok
    local -a parts=()
    while IFS= read -r line || [ -n "$line" ]; do
        [ -n "$line" ] || continue
        read -r -a parts <<< "$line"
        if [ "${parts[0]:-}" != user ] || [ "${#parts[@]}" -lt 3 ]; then
            return 1
        fi
        for tok in "${parts[@]}"; do
            acl_token_ok "$tok" || return 1
        done
        reply="$(redis_admin "ACL SETUSER ${parts[1]} reset ${parts[*]:2}")" || return 1
        [ "$reply" = "OK" ] || return 1
    done < "$aclfile_path"

    live_acl="$(redis_admin "ACL LIST")" || return 1
    case "$live_acl" in
        user\ *) ;;
        *) return 1 ;;
    esac
    while IFS= read -r user; do
        [ -n "$user" ] || continue
        if ! awk -v u="$user" '$1=="user" && $2==u { found=1 } END { exit !found }' "$aclfile_path"; then
            reply="$(redis_admin "ACL DELUSER $user")" || return 1
            case "$reply" in 0 | 1) ;; *) return 1 ;; esac
        fi
    done < <(printf '%s\n' "$live_acl" | awk '$1=="user" && $2 ~ /^fm-tenant-/ { print $2 }')
}

for _ in $(seq 1 "${REDIS_ACL_RELOAD_RETRIES:-20}"); do
    if reconcile_acl; then
        exit 0
    fi
    sleep "${REDIS_ACL_RELOAD_SLEEP:-0.5}"
done

echo "ERROR: failed to reconcile Redis ACL in $container_name" >&2
exit 1
