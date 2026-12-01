#!/usr/bin/env bash

set -euo pipefail

ZITADEL_POLICY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/scripts/common/zitadel-lib.sh
source "$ZITADEL_POLICY_DIR/../zitadel-lib.sh"
# shellcheck source=deploy/scripts/common/zitadel/policies.sh
source "$ZITADEL_POLICY_DIR/policies.sh"
# shellcheck source=deploy/scripts/common/zitadel/login-return.sh
source "$ZITADEL_POLICY_DIR/login-return.sh"

sync_login_policy() {
    [ -n "${ZITADEL_FORCE_MFA:-}" ] || return 0
    ZITADEL_URL="${ZITADEL_URL:?ZITADEL_URL is required}"
    MACHINEKEY_PATH="${MACHINEKEY_PATH:?MACHINEKEY_PATH is required}"
    if ! TOKEN=$(zitadel_get_token "$MACHINEKEY_PATH" "$ZITADEL_URL" 2>/dev/null); then
        echo "ERROR: Could not authenticate for login policy reconciliation" >&2
        return 1
    fi
    configure_login_policy_from_env
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
    sync_login_policy
fi
