# shellcheck shell=bash

organization_restore_require_quiet() {
    local container="$1" db_user="$2" db_name="$3" connections
    bk_validate_db_identifier "$db_name" || return 1
    connections="$(docker exec "$container" psql -X -U "$db_user" -d postgres -At -v ON_ERROR_STOP=1 \
        -c "SELECT count(*) FROM pg_stat_activity WHERE datname='$db_name' AND backend_type='client backend' AND pid<>pg_backend_pid();")" || return 1
    if [ "$connections" != '0' ]; then
        echo '[bk_restore] stop application connections before restoring tenant data' >&2
        return 1
    fi
}

organization_restore_quarantine() {
    local container="$1" db_user="$2" db_name="$3"
    docker exec -i "$container" psql -X -U "$db_user" -d "$db_name" -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN
    IF to_regclass('organization.profile') IS NOT NULL THEN
        CREATE TABLE IF NOT EXISTS public.fm_organization_restore_guard (
            singleton boolean PRIMARY KEY CHECK (singleton),
            pending boolean NOT NULL
        );
        INSERT INTO public.fm_organization_restore_guard VALUES (true,true)
        ON CONFLICT (singleton) DO UPDATE SET pending=true;
    END IF;
END $$;
SQL
}
