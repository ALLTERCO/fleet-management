# shellcheck shell=bash
# DB backup + restore + rotation for the update orchestrator.
set -o pipefail

# Absolute, so the dump never lands in whatever folder the operator ran from.
_BK_DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=deploy/scripts/common/organization-deletion-restore.sh
source "$_BK_DEPLOY_DIR/scripts/common/organization-deletion-restore.sh"
BACKUP_DIR="${BACKUP_DIR:-${STATE_DIR:-$_BK_DEPLOY_DIR/state}/backups}"
# Newest local dumps kept after a successful update; 0 keeps all.
BACKUP_KEEP="${BACKUP_KEEP:-5}"

# Owner-only folder; the dump holds every table.
bk_prepare_dir() {
    mkdir -p "$1" && chmod 700 "$1" 2>/dev/null || true
}

# Shared-infra DBs — never drop via rollback.
BK_SHARED_DB_DENYLIST="${BK_SHARED_DB_DENYLIST:-postgres template0 template1}"

# Container that hosts a DB service. Shared-mode tenants run in their own
# compose project, so they resolve fleet-db by label and pin it here.
bk_db_container() {
    local db_service="$1"
    if [ -n "${BK_DB_CONTAINER:-}" ]; then
        printf '%s' "$BK_DB_CONTAINER"
        return 0
    fi
    hc_container_name "$db_service"
}

# pg_dump custom format (-Fc). Already compressed, restorable by pg_restore
# with --jobs=N for parallel restore. Extension stays .dump.
# stdout: path, rc 1 on fail.
bk_dump() {
    local db_service="$1"
    local db_name="$2"
    local db_user="$3"
    local label="${4:-pre-update}"
    local ts container out
    ts="$(date -u +%Y%m%dT%H%M%SZ)"
    bk_prepare_dir "$BACKUP_DIR"
    out="$BACKUP_DIR/${label}-${ts}.dump"
    install -m 600 /dev/null "$out" || return 1
    container="$(bk_db_container "$db_service")"

    local -a dump_args=()
    local schema
    for schema in ${BK_DUMP_EXCLUDE_SCHEMAS:-}; do
        bk_validate_db_identifier "$schema" || {
            rm -f "$out"
            return 1
        }
        dump_args+=(--exclude-schema="$schema")
    done

    if ! docker exec "$container" pg_dump "${dump_args[@]}" -U "$db_user" -Fc "$db_name" >"$out" 2>/dev/null; then
        rm -f "$out"
        return 1
    fi

    local size
    size="$(bk_file_size "$out")"
    if [ "$size" -lt 1024 ]; then
        rm -f "$out"
        return 1
    fi

    # pg_restore --list verifies the custom-format header is intact.
    if ! docker exec -i "$container" pg_restore --list >/dev/null 2>&1 <"$out"; then
        rm -f "$out"
        return 1
    fi

    echo "$out"
}

# Plain-SQL dump, gzipped, written to an explicit path.
# Kept alongside the custom-format bk_dump because a plain replay carries its
# own OWNER statements: a shared-mode tenant database is owned by a per-tenant
# role and must still be after a restore. Refuses a truncated dump — pg_dump
# writes the completion trailer only when it finished.
bk_dump_plain() {
    local db_service="$1"
    local db_name="$2"
    local db_user="$3"
    local out="$4"
    local container stderr_log size

    container="$(bk_db_container "$db_service")"
    bk_prepare_dir "$(dirname "$out")" || return 1
    install -m 600 /dev/null "$out" || return 1
    stderr_log="$(mktemp "${TMPDIR:-/tmp}/fm-pg-dump.XXXXXX")" || return 1

    docker exec "$container" pg_dump -U "$db_user" "$db_name" 2>"$stderr_log" | gzip > "$out"
    local pgdump_rc=${PIPESTATUS[0]} gzip_rc=${PIPESTATUS[1]}
    if [ "$pgdump_rc" != "0" ] || [ "$gzip_rc" != "0" ]; then
        echo "[bk_dump_plain] pg_dump rc=$pgdump_rc gzip rc=$gzip_rc for $db_name" >&2
        sed -n '1,10p' "$stderr_log" >&2
        rm -f "$out" "$stderr_log"
        return 1
    fi
    rm -f "$stderr_log"

    size="$(bk_file_size "$out")"
    if [ "${size:-0}" -lt 100 ]; then
        echo "[bk_dump_plain] $out is only ${size} bytes — refusing" >&2
        rm -f "$out"
        return 1
    fi
    if ! gunzip -c "$out" 2>/dev/null | tail -5 | grep -q 'PostgreSQL database dump complete'; then
        echo "[bk_dump_plain] $out has no completion trailer — partial dump, refusing" >&2
        rm -f "$out"
        return 1
    fi
}

# Reads last 3 backup manifests for the same label, warns to stderr when the
# new dump is < 50% of the average. Non-fatal — sanity check only.
bk_check_size_anomaly() {
    local backup_path="$1"
    local label="$2"
    local new_size avg
    new_size="$(bk_file_size "$backup_path")"
    avg="$(find "$BACKUP_DIR" -maxdepth 1 -name "${label}-*.dump" -type f ! -path "$backup_path" 2>/dev/null \
        | sort -r | head -n 3 | while IFS= read -r p; do bk_file_size "$p"; done \
        | awk '{ s += $1; n += 1 } END { if (n > 0) print int(s / n); else print 0 }')"
    if [ "$avg" -gt 0 ] && [ "$new_size" -lt $((avg / 2)) ]; then
        echo "[bk_dump] WARNING: $(basename "$backup_path") is ${new_size} bytes — < 50% of recent average (${avg}). Inspect for data loss." >&2
    fi
}

bk_create_update_backup() {
    local db_service="$1"
    local db_name="$2"
    local db_user="$3"
    local from_image="$4"
    local to_image="$5"
    local label="${6:-pre-update}"

    local backup_path
    backup_path="$(bk_dump "$db_service" "$db_name" "$db_user" "$label")" || return 1
    [ -n "$backup_path" ] || return 1

    if ! bk_write_manifest "$backup_path" "$db_service" "$db_name" "$from_image" "$to_image" "$label"; then
        rm -f "$backup_path"
        return 1
    fi
    bk_check_size_anomaly "$backup_path" "$label"
    echo "$backup_path"
}

bk_manifest_path() {
    local backup_path="$1"
    printf '%s.manifest.json' "$backup_path"
}

bk_checksum() {
    local path="$1"
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$path" | awk '{print $1}'
    else
        shasum -a 256 "$path" | awk '{print $1}'
    fi
}

bk_file_size() {
    local path="$1"
    stat -c %s "$path" 2>/dev/null || stat -f %z "$path" 2>/dev/null || echo 0
}

bk_write_manifest() {
    local backup_path="$1"
    local db_service="$2"
    local db_name="$3"
    local from_image="$4"
    local to_image="$5"
    local label="$6"
    local manifest_path tmp checksum size ts

    [ -s "$backup_path" ] || return 1
    manifest_path="$(bk_manifest_path "$backup_path")"
    tmp="$(mktemp "${manifest_path}.XXXXXX")" || return 1
    checksum="$(bk_checksum "$backup_path")"
    size="$(bk_file_size "$backup_path")"
    ts="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

    jq -n \
        --arg schemaVersion "1" \
        --arg kind "fleet-manager-update-db-backup" \
        --arg label "$label" \
        --arg createdAt "$ts" \
        --arg dbService "$db_service" \
        --arg dbName "$db_name" \
        --arg path "$backup_path" \
        --arg sha256 "$checksum" \
        --arg sizeBytes "$size" \
        --arg fromImage "$from_image" \
        --arg toImage "$to_image" \
        --arg buildCommit "${FM_BUILD_COMMIT:-${GIT_COMMIT:-}}" \
        --argjson recovery "${UPDATE_RECOVERY_REF:-null}" \
        '{
            schemaVersion: $schemaVersion,
            kind: $kind,
            label: $label,
            createdAt: $createdAt,
            database: {service: $dbService, name: $dbName},
            artifact: {path: $path, sha256: $sha256, sizeBytes: ($sizeBytes | tonumber)},
            update: {fromImage: $fromImage, toImage: $toImage},
            build: {commit: $buildCommit},
            recovery: $recovery
        }' > "$tmp" || {
            rm -f "$tmp"
            return 1
        }
    chmod 0600 "$tmp"
    mv "$tmp" "$manifest_path"
}

bk_verify_artifact() {
    local backup_path="$1"
    local manifest_path expected actual
    [ -s "$backup_path" ] || return 1
    manifest_path="$(bk_manifest_path "$backup_path")"
    [ -f "$manifest_path" ] || return 0
    expected="$(jq -r '.artifact.sha256 // empty' "$manifest_path" 2>/dev/null || true)"
    [ -n "$expected" ] || return 1
    actual="$(bk_checksum "$backup_path")"
    [ "$actual" = "$expected" ]
}

bk_verify_backup() {
    local backup_path="$1"
    [ -s "$backup_path" ] || return 1
    case "$backup_path" in
        *.sql.gz) gunzip -t "$backup_path" 2>/dev/null || return 1 ;;
        *.dump) ;;
    esac
    bk_verify_artifact "$backup_path" || return 1
}

# Shared mtime-sorted listing — newest first. find -exec stat's exit code
# always wins because find succeeds when files exist, so probe stat flavour
# explicitly before invoking it.
bk_list_dumps_mtime_sorted() {
    [ -d "$BACKUP_DIR" ] || return 0
    find "$BACKUP_DIR" -maxdepth 1 \( -name '*.dump' -o -name '*.sql.gz' \) -type f -print 2>/dev/null |
        while IFS= read -r path; do
            [ -n "$path" ] || continue
            local mtime
            mtime="$(stat -c '%Y' "$path" 2>/dev/null || stat -f '%m' "$path" 2>/dev/null || echo 0)"
            printf '%s %s\n' "$mtime" "$path"
        done | sort -rn
}

bk_list_backups() {
    [ -d "$BACKUP_DIR" ] || return 0
    local listing
    listing="$(bk_list_dumps_mtime_sorted)"
    [ -z "$listing" ] && return 0
    echo "$listing" | while IFS= read -r row; do
        [ -n "$row" ] || continue
        local mtime path manifest_path created_at db_name label sha size valid
        mtime="${row%% *}"
        path="${row#* }"
        manifest_path="$(bk_manifest_path "$path")"
        created_at="$(date -u -r "$mtime" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -d "@$mtime" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo "")"
        label=""
        db_name=""
        sha="$(bk_checksum "$path" 2>/dev/null || true)"
        size="$(bk_file_size "$path")"
        if [ -f "$manifest_path" ]; then
            label="$(jq -r '.label // ""' "$manifest_path" 2>/dev/null || true)"
            db_name="$(jq -r '.database.name // ""' "$manifest_path" 2>/dev/null || true)"
        fi
        if bk_verify_backup "$path"; then
            valid=true
        else
            valid=false
        fi
        jq -n \
            --arg path "$path" \
            --arg manifest "$([ -f "$manifest_path" ] && printf '%s' "$manifest_path" || true)" \
            --arg createdAt "$created_at" \
            --arg label "$label" \
            --arg database "$db_name" \
            --arg sha256 "$sha" \
            --arg sizeBytes "$size" \
            --argjson valid "$valid" \
            '{
                path: $path,
                manifest: $manifest,
                createdAt: $createdAt,
                label: $label,
                database: $database,
                sha256: $sha256,
                sizeBytes: ($sizeBytes | tonumber),
                valid: $valid
            }'
    done
}

bk_inspect_backup() {
    local backup_path="$1"
    local manifest_path
    manifest_path="$(bk_manifest_path "$backup_path")"
    if [ -f "$manifest_path" ]; then
        jq . "$manifest_path"
        return $?
    fi
    [ -s "$backup_path" ] || return 1
    jq -n \
        --arg path "$backup_path" \
        --arg sha256 "$(bk_checksum "$backup_path")" \
        --arg sizeBytes "$(bk_file_size "$backup_path")" \
        '{
            schemaVersion: "legacy",
            kind: "fleet-manager-db-backup",
            artifact: {path: $path, sha256: $sha256, sizeBytes: ($sizeBytes | tonumber)}
        }'
}

# bk_restore <db_service> <db_name> <db_user> <backup_path> [<owner>]
# Caller must stop FM first. Denylist-guarded; BK_ALLOW_DROP_DB=1 overrides.
bk_restore() {
    local db_service="$1"
    local db_name="$2"
    local db_user="$3"
    local backup_path="$4"
    local owner="${5:-}"
    if [ ! -s "$backup_path" ]; then
        return 1
    fi
    bk_verify_backup "$backup_path" || return 1

    if [ "${BK_ALLOW_DROP_DB:-0}" != "1" ]; then
        for denied in $BK_SHARED_DB_DENYLIST; do
            if [ "$db_name" = "$denied" ]; then
                echo "[bk_restore] refusing to DROP shared DB '$db_name' (set BK_ALLOW_DROP_DB=1 to override)" >&2
                return 1
            fi
        done
    fi

    local container jobs
    container="$(bk_db_container "$db_service")"
    jobs="${BK_RESTORE_JOBS:-4}"

    organization_restore_require_quiet "$container" "$db_user" "$db_name" || return 1
    bk_recreate_database "$container" "$db_user" "$db_name" "$owner" || return 1
    bk_timescale_pre_restore "$container" "$db_user" "$db_name" "$backup_path" || return 1
    if ! bk_restore_artifact "$container" "$db_user" "$db_name" "$backup_path" "$jobs"; then
        bk_timescale_post_restore "$container" "$db_user" "$db_name" >/dev/null 2>&1 || true
        return 1
    fi
    bk_timescale_post_restore "$container" "$db_user" "$db_name" || return 1
    organization_restore_quarantine "$container" "$db_user" "$db_name" || return 1
    bk_energy_revision_bump "$container" "$db_user" "$db_name" || return 1
    local audit
    audit="$(bk_post_restore_audit "$container" "$db_user" "$db_name")" || return 1
    echo "[bk_restore] post-restore audit of $db_name: $audit" >&2
}

# A restored fleet database brings back the energy revision that kept Energy.Query answers in Redis were stored under.
bk_energy_revision_bump() {
    local container="$1"
    local db_user="$2"
    local db_name="$3"

    docker exec "$container" psql -U "$db_user" -d "$db_name" -v ON_ERROR_STOP=1 \
        -c "DO \$\$ BEGIN IF to_regproc('device_em.fn_bump_energy_revision') IS NOT NULL THEN PERFORM device_em.fn_bump_energy_revision(); END IF; END \$\$;" >/dev/null
}

bk_restore_drill() {
    local db_service="$1"
    local db_user="$2"
    local backup_path="$3"
    local label="${4:-restore-drill}"
    [ -s "$backup_path" ] || return 1
    bk_verify_backup "$backup_path" || return 1

    local container drill_db safe_label
    container="$(bk_db_container "$db_service")"
    safe_label="$(printf '%s' "$label" | tr -c 'A-Za-z0-9_' '_' | sed 's/^_*//; s/_*$//')"
    [ -n "$safe_label" ] || safe_label="restore_drill"
    drill_db="fm_${safe_label}_$(date -u +%Y%m%d%H%M%S)_$$"
    bk_validate_db_identifier "$drill_db" || return 1

    if ! bk_recreate_database "$container" "$db_user" "$drill_db"; then
        return 1
    fi

    local rc=0 audit
    bk_timescale_pre_restore "$container" "$db_user" "$drill_db" "$backup_path" || rc=1
    if [ "$rc" -eq 0 ]; then
        bk_restore_artifact "$container" "$db_user" "$drill_db" "$backup_path" "${BK_RESTORE_DRILL_JOBS:-2}" || rc=1
    fi
    if [ "$rc" -eq 0 ]; then
        bk_timescale_post_restore "$container" "$db_user" "$drill_db" || rc=1
    fi
    if [ "$rc" -eq 0 ]; then
        audit="$(bk_post_restore_audit "$container" "$db_user" "$drill_db")" || rc=1
        [ "$rc" -eq 0 ] && echo "[bk_restore_drill] $backup_path replays into $drill_db: $audit" >&2
    fi

    docker exec "$container" psql -U "$db_user" -d postgres -v ON_ERROR_STOP=1 \
        -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='${drill_db}' AND pid <> pg_backend_pid();" \
        -c "DROP DATABASE IF EXISTS \"${drill_db}\";" >/dev/null 2>&1 || true
    return "$rc"
}

# Dispatch to the right tool based on file extension. `.dump` = custom format
# via pg_restore. The dump is streamed through stdin into docker exec, so
# pg_restore must run single-stream; parallel restore requires a real file path.
bk_restore_artifact() {
    local container="$1" db_user="$2" db_name="$3" path="$4"
    local err
    err="$(mktemp "${TMPDIR:-/tmp}/fm-restore-error.XXXXXX")" || return 1
    case "$path" in
        *.dump)
            local owner_args=()
            if [ "${BK_RESTORE_PRESERVE_OWNERS:-0}" != "1" ]; then
                owner_args=(--no-owner --no-acl)
            fi
            if docker exec -i "$container" pg_restore \
                "${owner_args[@]}" \
                -U "$db_user" -d "$db_name" \
                <"$path" >/dev/null 2>"$err"; then
                rm -f "$err"
                return 0
            fi
            ;;
        *.sql.gz)
            if gunzip -c "$path" | docker exec -i "$container" \
                psql -U "$db_user" -v ON_ERROR_STOP=1 "$db_name" \
                >/dev/null 2>"$err"; then
                rm -f "$err"
                return 0
            fi
            ;;
        *)
            rm -f "$err"
            echo "[bk_restore] unknown artifact format: $path" >&2
            return 1
            ;;
    esac
    echo "[bk_restore] restore failed for $path into $container/$db_name" >&2
    sed -n '1,160p' "$err" >&2
    rm -f "$err"
    return 1
}

# bk_recreate_database <container> <db_user> <db_name> [<owner>]
# Without an explicit owner the database keeps the one it has, so a tenant
# database owned by its own role does not silently become postgres-owned.
bk_recreate_database() {
    local container="$1"
    local db_user="$2"
    local db_name="$3"
    local owner="${4:-}"

    bk_validate_db_identifier "$db_name" || return 1
    if [ -z "$owner" ]; then
        owner="$(bk_database_owner "$container" "$db_user" "$db_name")"
    fi
    if [ -n "$owner" ]; then
        bk_validate_db_identifier "$owner" || return 1
    fi

    # Terminate other sessions — DROP DATABASE fails otherwise.
    docker exec "$container" psql -U "$db_user" -d postgres -c \
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='$db_name' AND pid <> pg_backend_pid();" \
        >/dev/null 2>&1 || true
    docker exec "$container" psql -U "$db_user" -d postgres -c \
        "DROP DATABASE IF EXISTS \"$db_name\";" >/dev/null 2>&1 || return 1
    # template1 can carry an older TimescaleDB than the dump being restored.
    local create_sql="CREATE DATABASE \"$db_name\" TEMPLATE template0;"
    if [ -n "$owner" ]; then
        create_sql="CREATE DATABASE \"$db_name\" OWNER \"$owner\" TEMPLATE template0;"
    fi
    docker exec "$container" psql -U "$db_user" -d postgres -c "$create_sql" >/dev/null 2>&1 || return 1
}

bk_database_owner() {
    local container="$1" db_user="$2" db_name="$3"
    docker exec "$container" psql -U "$db_user" -d postgres -AtXc \
        "SELECT pg_catalog.pg_get_userbyid(datdba) FROM pg_database WHERE datname='$db_name';" \
        2>/dev/null | head -1
}

# A restore that "succeeded" but produced an empty or unusable database is a
# failure. Prints "tables=<n> hypertables=<m>"; rc 1 when nothing came back.
bk_post_restore_audit() {
    local container="$1" db_user="$2" db_name="$3"
    local tables hypertables
    tables="$(docker exec "$container" psql -U "$db_user" -d "$db_name" -AtX -v ON_ERROR_STOP=1 \
        -c "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema');" 2>/dev/null || echo "")"
    case "$tables" in
        ""|*[!0-9]*)
            echo "[bk_restore] post-restore audit could not count tables in $db_name" >&2
            return 1
            ;;
    esac
    if [ "$tables" -eq 0 ]; then
        echo "[bk_restore] post-restore audit found no tables in $db_name" >&2
        return 1
    fi
    hypertables=0
    if bk_has_timescaledb "$container" "$db_user" "$db_name"; then
        hypertables="$(docker exec "$container" psql -U "$db_user" -d "$db_name" -AtX \
            -c "SELECT COUNT(*) FROM timescaledb_information.hypertables;" 2>/dev/null || echo "")"
        case "$hypertables" in
            ""|*[!0-9]*)
                echo "[bk_restore] post-restore audit could not read hypertables in $db_name" >&2
                return 1
                ;;
        esac
    fi
    printf 'tables=%s hypertables=%s\n' "$tables" "$hypertables"
}

# Hyphens are legal in a tenant database and role name (client ids allow them)
# and are safe inside the double-quoted identifiers below. Quotes, spaces and
# statement separators stay rejected — that is what this guard is for.
bk_validate_db_identifier() {
    local value="$1"
    if [[ "$value" =~ ^[A-Za-z_][A-Za-z0-9_-]*$ ]]; then
        return 0
    fi
    echo "[bk_restore] invalid database identifier: $value" >&2
    return 1
}

bk_has_timescaledb() {
    local container="$1"
    local db_user="$2"
    local db_name="$3"

    [ "$(docker exec "$container" psql -U "$db_user" -d "$db_name" -Atc \
        "SELECT COUNT(*) FROM pg_available_extensions WHERE name = 'timescaledb';" 2>/dev/null || echo 0)" = "1" ]
}

# post_restore refuses a catalog from another extension version; a dump without the row is unchecked.
bk_timescale_pre_restore() {
    local container="$1"
    local db_user="$2"
    local db_name="$3"
    local backup_path="$4"
    local version create_sql="CREATE EXTENSION IF NOT EXISTS timescaledb;"

    bk_has_timescaledb "$container" "$db_user" "$db_name" || return 0
    version="$(bk_dump_timescale_version "$container" "$backup_path")"
    if [ -n "$version" ]; then
        bk_require_timescale_version "$container" "$db_user" "$version" "$backup_path" || return 1
        create_sql="CREATE EXTENSION IF NOT EXISTS timescaledb VERSION '$version';"
    fi
    docker exec "$container" psql -U "$db_user" -d "$db_name" -v ON_ERROR_STOP=1 \
        -c "$create_sql" \
        -c "SELECT timescaledb_pre_restore();" >/dev/null 2>&1 || return 1
    [ -n "$version" ] || return 0
    bk_expect_timescale_version "$container" "$db_user" "$db_name" "$version"
}

# The timescaledb_version row of the dump's own catalog; empty when it has none.
bk_dump_timescale_version() {
    local container="$1" backup_path="$2"
    case "$backup_path" in
        *.dump)
            docker exec -i "$container" pg_restore -a -n _timescaledb_catalog -t metadata -f - \
                <"$backup_path" 2>/dev/null ;;
        *.sql.gz) gunzip -c "$backup_path" 2>/dev/null ;;
    esac | awk -F'\t' '
        /^COPY _timescaledb_catalog\.metadata / { in_copy = 1; next }
        in_copy && /^\\\.$/ { in_copy = 0 }
        in_copy && $1 == "timescaledb_version" { version = $2 }
        END { if (version ~ /^[0-9]+(\.[0-9]+)*$/) print version }
    ' || true
}

bk_require_timescale_version() {
    local container="$1" db_user="$2" version="$3" backup_path="$4" shipped
    shipped="$(docker exec "$container" psql -U "$db_user" -d postgres -AtX -c \
        "SELECT COUNT(*) FROM pg_available_extension_versions WHERE name = 'timescaledb' AND version = '$version';" \
        2>/dev/null || echo 0)"
    [ "$shipped" = "1" ] && return 0
    echo "[bk_restore] $backup_path was taken on TimescaleDB $version, which this image does not ship; restore it on an image that has $version" >&2
    return 1
}

bk_expect_timescale_version() {
    local container="$1" db_user="$2" db_name="$3" version="$4" installed
    installed="$(docker exec "$container" psql -U "$db_user" -d "$db_name" -AtX -c \
        "SELECT extversion FROM pg_extension WHERE extname = 'timescaledb';" 2>/dev/null || true)"
    [ "$installed" = "$version" ] && return 0
    echo "[bk_restore] $db_name has TimescaleDB ${installed:-none}, the dump needs $version" >&2
    return 1
}

bk_timescale_post_restore() {
    local container="$1"
    local db_user="$2"
    local db_name="$3"

    bk_has_timescaledb "$container" "$db_user" "$db_name" || return 0
    docker exec "$container" psql -U "$db_user" -d "$db_name" -v ON_ERROR_STOP=1 \
        -c "SELECT timescaledb_post_restore();" >/dev/null
}

bk_recovery_paths() {
    local manifest="${MANIFEST_PATH:-${STATE_DIR:-$_BK_DEPLOY_DIR/state}/contract/manifest.json}"
    [ -e "$manifest" ] || return 0
    jq -r '(.recovery_points // {})[] | (.backup // empty),
        (.reference.path // empty | sub("/receipt.json$"; ""))' "$manifest"
}

# Referenced recovery artifacts survive ordinary backup retention.
bk_rotate() {
    local keep="${1:-$BACKUP_KEEP}"
    case "$keep" in
        '' | *[!0-9]*) echo "[bk_rotate] BACKUP_KEEP must be a whole number; nothing removed" >&2; return 0 ;;
        0) return 0 ;;
    esac
    local listing retained
    retained="$(bk_recovery_paths)" || return 1
    listing="$(bk_list_dumps_mtime_sorted)"
    [ -z "$listing" ] && return 0
    echo "$listing" | awk -v keep="$keep" 'NR>keep {sub(/^[0-9]+ /, ""); print}' \
        | while IFS= read -r f; do
            printf '%s\n' "$retained" | grep -Fxq -- "$f" && continue
            [ -n "$f" ] && rm -f "$f" "$(bk_manifest_path "$f")"
        done
}

# bk_rotate_snapshot_dirs <prefix> [<keep>] — keep the N newest <prefix>*
# directories in BACKUP_DIR. Configuration snapshots live beside the dumps and
# are rotated on the same schedule.
bk_rotate_snapshot_dirs() {
    local prefix="$1"
    local keep="${2:-$BACKUP_KEEP}"
    case "$keep" in
        '' | *[!0-9]*) return 1 ;;
        0) return 0 ;;
    esac
    local retained
    retained="$(bk_recovery_paths)" || return 1
    [ -d "$BACKUP_DIR" ] || return 0
    find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name "${prefix}*" 2>/dev/null |
        while IFS= read -r path; do
            [ -n "$path" ] || continue
            local mtime
            mtime="$(stat -c '%Y' "$path" 2>/dev/null || stat -f '%m' "$path" 2>/dev/null || echo 0)"
            printf '%s %s\n' "$mtime" "$path"
        done | sort -rn | awk -v keep="$keep" 'NR>keep {sub(/^[0-9]+ /, ""); print}' |
        while IFS= read -r stale; do
            printf '%s\n' "$retained" | grep -Fxq -- "$stale" && continue
            [ -n "$stale" ] && rm -rf "$stale"
        done
}

# Tiered retention: keep one per day for KEEP_DAILY days, one per week for
# KEEP_WEEKLY weeks, one per month for KEEP_MONTHLY months. Anything older
# is evicted. The newest in each bucket survives; older entries in the same
# bucket are deleted.
bk_rotate_time_based() {
    local keep_daily="${BACKUP_KEEP_DAILY:-7}"
    local keep_weekly="${BACKUP_KEEP_WEEKLY:-4}"
    local keep_monthly="${BACKUP_KEEP_MONTHLY:-12}"
    local listing retained
    retained="$(bk_recovery_paths)" || return 1
    listing="$(bk_list_dumps_mtime_sorted)"
    [ -z "$listing" ] && return 0

    local now day_cutoff week_cutoff month_cutoff
    now="$(date -u +%s)"
    day_cutoff=$((now - keep_daily * 86400))
    week_cutoff=$((day_cutoff - keep_weekly * 7 * 86400))
    month_cutoff=$((week_cutoff - keep_monthly * 30 * 86400))

    echo "$listing" | awk -v day="$day_cutoff" -v week="$week_cutoff" -v month="$month_cutoff" '
        {
            mtime = $1
            path  = $0
            sub(/^[0-9]+ /, "", path)
            if      (mtime >= day)   bucket = "d-" int(mtime / 86400)
            else if (mtime >= week)  bucket = "w-" int(mtime / (7 * 86400))
            else if (mtime >= month) bucket = "m-" int(mtime / (30 * 86400))
            else                     bucket = "EXPIRED"
            if (bucket == "EXPIRED" || seen[bucket]) print path
            else                                    seen[bucket] = 1
        }
    ' | while IFS= read -r f; do
        printf '%s\n' "$retained" | grep -Fxq -- "$f" && continue
        [ -n "$f" ] && rm -f "$f" "$(bk_manifest_path "$f")"
    done
}

# Check that host has enough free space for a dump (2× DB size).
bk_preflight_space() {
    local db_service="$1"
    local db_name="$2"
    local db_user="$3"
    local container
    container="$(bk_db_container "$db_service")"
    local db_bytes
    db_bytes="$(docker exec "$container" psql -U "$db_user" -d "$db_name" -tAc "SELECT pg_database_size('$db_name');" 2>/dev/null)"
    if ! [[ "$db_bytes" =~ ^[0-9]+$ ]]; then
        return 0
    fi
    mkdir -p "$BACKUP_DIR"
    local free_kb
    free_kb="$(df -kP "$BACKUP_DIR" | awk 'NR==2 {print $4}')"
    local free_bytes=$((free_kb * 1024))
    local needed=$((db_bytes * 2))
    if [ "$free_bytes" -lt "$needed" ]; then
        local free_gb needed_gb db_gb
        free_gb="$(awk -v b="$free_bytes" 'BEGIN{printf "%.2f", b/1024/1024/1024}')"
        needed_gb="$(awk -v b="$needed" 'BEGIN{printf "%.2f", b/1024/1024/1024}')"
        db_gb="$(awk -v b="$db_bytes" 'BEGIN{printf "%.2f", b/1024/1024/1024}')"
        echo "[bk_preflight] insufficient space: need ${needed_gb} GB (2× live DB ${db_gb} GB), have ${free_gb} GB free at $BACKUP_DIR" >&2
        return 1
    fi
    return 0
}
