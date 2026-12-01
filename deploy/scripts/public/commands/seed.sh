#!/usr/bin/env bash
# Public CLI adapter for the seeder. Body in deploy/scripts/common/seed-lib.sh.
set -euo pipefail
# shellcheck source=/dev/null
source "$DEPLOY_DIR/scripts/common/seed-lib.sh"

cmd_seed() {
    local reset=false
    local with_devices=true
    local dev=false
    local demo_data=false
    while [ $# -gt 0 ]; do
        case "$1" in
            --reset) reset=true; shift ;;
            --no-devices) with_devices=false; shift ;;
            --with-devices) with_devices=true; shift ;;
            --dev) dev=true; shift ;;
            --demo-data) demo_data=true; shift ;;
            -h|--help) _seed_help_public; return 0 ;;
            *) error "Unknown seed option: $1"; _seed_help_public; return 1 ;;
        esac
    done

    load_deploy_meta
    [ "$demo_data" = "true" ] && export FM_SEED_CONFIRM_DEMO=true
    seed_load_base_url "$dev"
    if [ "$dev" = "true" ]; then
        seed_load_token_dev
        FM_ENVIRONMENT_ID=dev
        export FM_ENVIRONMENT_ID
    else
        seed_load_token_zitadel
    fi
    seed_run "$reset" "$with_devices"
}

_seed_help_public() {
    cat <<HELP
Usage: ./deploy/deploy-public.sh seed [--reset] [--no-devices] [--dev] [--demo-data]

  Populates the deployed FM with reviewable demo data via the live API.

Options:
  --reset          Delete seeded markers (country roots + dashboards) first.
  --no-devices     Skip the waiting-room-accept + widget step.
  --demo-data      Required on a public install: confirms that demo data
                   (and 365-day demo tokens) may be added to it.
  --dev            Use admin/admin local-auth login instead of Zitadel.
                   Override creds: FM_SEED_DEV_USER / FM_SEED_DEV_PASSWORD.
HELP
}
