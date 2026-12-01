# shellcheck shell=bash
# Rights come only from Fleet assignments; these steps keep an install's admin
# and record the login roles in effect at the switch.

# Callers run this only where Zitadel is bootstrapped (never dev or quick mode),
# so a missing tenant id is a broken install. Args: <zitadel state file> <Fleet container>
_install_admin_tenant_id() {
    local tenant_id
    tenant_id="$(sed -n 's/^FM_CLIENT_ORG_ID=//p' "$1" 2>/dev/null | tail -n 1)"
    if [ -z "$tenant_id" ]; then
        echo "ERROR: $1 has no FM_CLIENT_ORG_ID; login roles cannot be recorded." >&2
        return 1
    fi
    printf '%s\n' "$tenant_id"
}

# Runs from the new image before it serves, while the old Fleet still honours
# login roles, so no one sees a gap. Args: <zitadel state file> <run-new-image command...>
record_login_roles_before_switch() {
    local state_file="$1" tenant_id
    shift
    tenant_id="$(_install_admin_tenant_id "$state_file")" || return 1
    echo "Recording login roles still in effect before the new version serves..."
    "$@" node dist/cli/migrate-legacy-role-assignments.js --commit --tenant-id="$tenant_id"
}

ensure_install_admin_assignment() {
    local state_file="$1" container="$2" admin_id tenant_id
    local cli=dist/cli/migrate-legacy-role-assignments.js
    tenant_id="$(_install_admin_tenant_id "$state_file")" || return 1
    echo "Recording login roles still in effect, once per organization (count in the report)..."
    docker exec "$container" node "$cli" \
        --commit --tenant-id="$tenant_id" || return
    # A site file's first admins (comma-separated) win over the registration's one.
    admin_id="${FM_FIRST_ADMIN_IDS:-$(sed -n 's/^FM_ADMIN_USER_ID=//p' "$state_file" 2>/dev/null | tail -n 1)}"
    # State from before 2026-08-30 has no admin id; the tenant pass covered the admin.
    if [ -z "$admin_id" ]; then
        echo "WARNING: $state_file has no FM_ADMIN_USER_ID; no first admin is written." >&2
        return 0
    fi
    echo "Making sure the organization has an admin (skipped if it has one)..."
    docker exec "$container" node "$cli" \
        --commit --tenant-id="$tenant_id" --first-admin="$admin_id"
}
