#!/usr/bin/env bash
# Recovery uses the retained runtime model, never the checkout's current Compose files.
_RECOVERY_HELPER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

_recovery_state() {
    local path
    [ -n "${STATE_DIR:-}" ] && declare -F manifest_path >/dev/null || return 1
    path="$(manifest_path)" || return 1
    RECOVERY_STATE_DIR="$STATE_DIR" RECOVERY_MANIFEST_PATH="$path" \
        RECOVERY_DB_SERVICE="${RECOVERY_DB_SERVICE:-${DB_SERVICE:-}}" RECOVERY_DB_NAME="${RECOVERY_DB_NAME:-${DB_NAME:-}}" \
        python3 "$_RECOVERY_HELPER_DIR/recovery-state.py" "$@"
}

recovery_identity_mode_floor() {
    local state_file="$1" model
    [ -e "$state_file" ] || [ -L "$state_file" ] || return 0
    [ -f "$state_file" ] && [ -r "$state_file" ] && [ ! -L "$state_file" ] || return 1
    model="$(awk -F= '$1=="ZITADEL_RUNTIME_PERMISSION_MODEL" {count++; value=substr($0,index($0,"=")+1)} END {if(count>1) exit 1; print value}' "$state_file")" || return 1
    [ -n "$model" ] || return 0
    case "${FM_DEPLOYMENT_MODE:-}" in
        shared_saas|dedicated_saas) ;;
        *) echo "Existing tenant identity requires an explicit SaaS deployment mode" >&2; return 1 ;;
    esac
    if [ "${ENV_NAME:-}" = dev ]; then
        echo "Existing tenant identity cannot use the development activation path" >&2
        return 1
    fi
}

recovery_capture() { _recovery_state capture "$@"; }
recovery_lookup() { _recovery_state lookup "$@"; }
recovery_validate() {
    _recovery_state validate "$@" || return 1
    if [ "$1" = fleet_manager ]; then
        recovery_identity_mode_floor "${STATE_DIR:-$DEPLOY_DIR/state}/zitadel.env" || return 1
        case "${FM_DEPLOYMENT_MODE:-oss}" in
            shared_saas|dedicated_saas)
                [ "${ENV_NAME:-}" != dev ] || return 0
                declare -F single_tenant_recovery_identity_preflight >/dev/null || return 1
                single_tenant_recovery_identity_preflight "$2" || return 1 ;;
        esac
    fi
}
recovery_compose() { _recovery_state compose "$@"; }
recovery_image() { _recovery_state image "$@"; }
recovery_bind_backup() { _recovery_state bind-backup "$@"; }
recovery_activate() { _recovery_state activate "$@"; }
recovery_deactivate() { _recovery_state deactivate "$@"; }
recovery_active() {
    local path
    path="$(manifest_path)" || return 1
    [ -e "$path" ] || [ -L "$path" ] || return 0
    _recovery_state active "$@"
}
recovery_restore() { recovery_validate "$@" && _recovery_state restore "$@"; }

recovery_require_restore_support() {
    local script='try{require("./dist/polyfills");const r=(a,b)=>{try{return require(a)}catch(e){if(e.code!=="MODULE_NOT_FOUND")throw e;return require(b)}};if(typeof r("./dist/modules/organization-lifecycle/application/services/organizationDeletionJournal","./dist/modules/organizationDeletionJournal").reconcileDeletionJournal!=="function")process.exit(1);process.exit(0)}catch{process.exit(1)}'
    if ! recovery_compose "$1" "$2" run --rm --no-deps --entrypoint node fleet-manager -e "$script" >/dev/null 2>&1; then
        echo "Cannot verify retained image supports deletion replay; rollback refused before data changes" >&2
        return 1
    fi
}
