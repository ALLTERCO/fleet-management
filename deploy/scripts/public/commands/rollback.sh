# shellcheck shell=bash
# shellcheck source=deploy/scripts/common/recovery.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/../../common" && pwd)/recovery.sh"

cmd_rollback() {
    local image_only=0 backup_path="" recovery_ref rollback_image
    local runtime_args=()
    while [ $# -gt 0 ]; do
        case "$1" in
            --image-only) image_only=1 ;;
            --backup) backup_path="${2:?--backup requires a path}"; shift ;;
            --help|-h) _cmd_rollback_help; return 0 ;;
            *) runtime_args+=("$1") ;;
        esac
        shift
    done
    parse_runtime_flags "${runtime_args[@]}" || return 1
    enable_debug_mode
    load_state_env
    load_deploy_meta
    upd_acquire_lock || return 1
    manifest_require_valid || return 1
    public_kdf_salt_preflight || return 1
    export DB_SERVICE=fleet-db DB_NAME="${POSTGRES_DB:-fleet}" DB_USER="${POSTGRES_USER:-postgres}"
    recovery_ref="$(recovery_lookup fleet_manager)" || return 1
    recovery_validate fleet_manager "$recovery_ref" || return 1
    recovery_require_restore_support fleet_manager "$recovery_ref" || return 1
    rollback_image="$(printf '%s' "$recovery_ref" | jq -er '.image')" || return 1
    if [ "$image_only" != 1 ]; then
        backup_path="${backup_path:-$(manifest_get_field '.recovery_points.fleet_manager.backup')}"
        [ -n "$backup_path" ] && [ -s "$backup_path" ] || return 1
        recovery_bind_backup fleet_manager "$backup_path" || return 1
    fi
    if [ "$image_only" = 1 ]; then
        _public_recovery_verify_database "$recovery_ref" || return 1
    fi
    docker stop "$(hc_container_name fleet-manager)" >/dev/null || return 1
    if [ "$image_only" != 1 ]; then
        bk_restore fleet-db "$DB_NAME" "$DB_USER" "$backup_path" || return 1
    fi
    recovery_restore fleet_manager "$recovery_ref" || return 1
    public_kdf_salt_preflight || return 1
    recovery_compose fleet_manager "$recovery_ref" up -d --no-deps --force-recreate fleet-manager || return 1
    public_kdf_salt_confirm_container || return 1
    hc_wait_or_dump fleet-manager "$(fm_startup_timeout)" || return 1
    recovery_activate fleet_manager "$recovery_ref" || return 1
    _cmd_rollback_record_manifest "$rollback_image" "$backup_path" "$image_only" || return 1
    info "Fleet Manager restored from its retained recovery point"
}

_public_recovery_verify_database() {
    local ref="$1"
    local script='require("./dist/polyfills");
const r=(a,b)=>{try{return require(a)}catch(e){if(e.code!=="MODULE_NOT_FOUND")throw e;return require(b)}};
const {configRc}=r("./dist/platform/config","./dist/config");
const P=r("./dist/platform/database/services/databaseRuntimePrivileges.service","./dist/modules/databaseRuntimePrivileges");const D=P.DatabaseRuntimePrivileges?new P.DatabaseRuntimePrivileges():P;
const expectedMigrationNames=typeof D.expectedMigrationNames==="function"&&D.expectedMigrationNames.bind(D);
const {normalizeMigrationLedgerName}=r("./dist/platform/database/utils/databaseMigrationLedger.util","./dist/modules/migrationLedger");
const {Client}=require("pg");
(async()=>{
    if(typeof expectedMigrationNames!=="function"||typeof normalizeMigrationLedgerName!=="function")throw new Error("Recovery ledger capability unavailable");
    const storage=configRc.internalStorage;
    if(!storage?.connection||!Array.isArray(storage.cwd))throw new Error("Recovery database configuration unavailable");
    const expected=expectedMigrationNames(storage.cwd);
    if(expected.length===0)throw new Error("Recovery migration inventory empty");
    const client=new Client({...storage.connection,statement_timeout:30000,query_timeout:30000,connectionTimeoutMillis:30000});
    try{
        await client.connect();
        await client.query("BEGIN READ ONLY");
        const {rows}=await client.query(`SELECT name FROM migration."migration.list"`);
        const actual=rows.map(row=>normalizeMigrationLedgerName(row.name)).sort();
        if(actual.length!==expected.length||actual.some((name,index)=>name!==expected[index]))throw new Error("Recovery migration ledger mismatch");
        await client.query("COMMIT");
    }finally{await client.end();}
})().then(()=>process.exit(0),()=>process.exit(1));'
    recovery_compose fleet_manager "$ref" run --rm --no-deps --entrypoint node fleet-manager -e "$script"
}

# The image `rollback` starts. Set by upgrade and migrate before they replace
# Fleet Manager.
public_tag_rollback_image() {
    local image_id="$1"
    if ! docker tag "$image_id" "${DOCKER_HUB_IMAGE:-shellygroup/fleet-management}:rollback"; then
        error "Could not tag the current Fleet Manager image for rollback"
        return 1
    fi
}

# The database backup `rollback` restores is the newest public-update entry
# with a backup (_cmd_rollback_latest_backup).
# Usage: public_record_rollback_point <from image> <to image> <backup path>
public_record_rollback_point() {
    local from_image="$1" to_image="$2" backup="$3" backup_manifest=""
    if [ -n "${UPDATE_RECOVERY_REF:-}" ]; then
        recovery_bind_backup fleet_manager "$backup" || return 1
    fi
    if [ -n "$backup" ] && [ -f "$(bk_manifest_path "$backup")" ]; then
        backup_manifest="$(bk_manifest_path "$backup")"
    fi
    UPDATE_FROM_IMAGE="$from_image" \
    UPDATE_TO_IMAGE="$to_image" \
    UPDATE_BACKUP_PATH="$backup" \
    UPDATE_BACKUP_MANIFEST_PATH="$backup_manifest" \
        manifest_record_public_update
}

# Number of manifest history entries; 0 without a manifest.
public_rollback_history_length() {
    if [ ! -f "$(manifest_path)" ]; then
        printf '0'
        return 0
    fi
    manifest_read | jq '.history | length'
}

# The first rollback backup recorded after the given history length, e.g. by
# the migrate step of an upgrade. Empty when none was recorded.
public_rollback_backup_since() {
    local history_length="$1"
    [ -f "$(manifest_path)" ] || return 0
    manifest_read | jq -r --argjson n "$history_length" '
        [.history[$n:][]
         | select(.action == "public-update")
         | select((.backup // "") != "")
         | .backup][0] // empty
    '
}

_cmd_rollback_latest_backup() {
    [ -f "$(manifest_path)" ] || return 0
    manifest_read 2>/dev/null | jq -r '
        [.history[]
         | select(.action == "public-update")
         | select((.backup // "") != "")
         | .backup][-1] // empty
    '
}

# Manifest entry mirrors manifest_record_public_update so history reads cleanly.
_cmd_rollback_record_manifest() {
    local rollback_image="$1" backup_path="$2" image_only="${3:-0}"
    [ -f "$(manifest_path)" ] || return 0
    local revision; revision="$(manifest_revision_next)" || return 1
    local ts; ts="$(_manifest_iso8601)"
    manifest_snapshot "$revision" || return 1

    local current updated
    current="$(manifest_read)" || return 1
    updated="$(printf '%s' "$current" | jq \
        --arg image    "$rollback_image" \
        --arg ts       "$ts" \
        --arg revision "$revision" \
        '.shared_services.fleet_manager.image = $image |
         .shared_services.fleet_manager.last_updated_at = $ts |
         .shared_services.fleet_manager.last_revision = $revision')" || return 1
    manifest_write "$updated" || return 1
    local extra
    extra="$(jq -n \
        --arg backup "${backup_path:-}" \
        --arg mode "$([ "${image_only:-0}" = "1" ] && printf image-only || printf db-and-image)" \
        '{backup: $backup, mode: $mode}')"
    manifest_add_history "$revision" "public-rollback" "fleet_manager" "$extra"
}

_cmd_rollback_help() {
    cat <<'EOF'
Usage: deploy-public.sh rollback [--backup PATH] [--image-only]

Default rollback restores the latest recorded pre-update DB backup, then starts
the retained image and Compose configuration. --backup must match the retained
recovery point. --image-only requires the retained image to prove database
compatibility; legacy images without that check are refused.
EOF
}
