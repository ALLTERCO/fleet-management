#!/usr/bin/env bash
# Operator-owned verification and role-only reconciliation for existing SaaS identity state.
set -euo pipefail
set +x
_RUNTIME_SYNC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/scripts/common/zitadel-lib.sh
source "$_RUNTIME_SYNC_DIR/../zitadel-lib.sh"
# shellcheck source=deploy/scripts/common/zitadel/users.sh
source "$_RUNTIME_SYNC_DIR/users.sh"
# shellcheck source=deploy/scripts/common/zitadel/project.sh
source "$_RUNTIME_SYNC_DIR/project.sh"
# shellcheck source=deploy/scripts/common/zitadel/policies.sh
source "$_RUNTIME_SYNC_DIR/policies.sh"
# shellcheck source=deploy/scripts/common/zitadel/state.sh
source "$_RUNTIME_SYNC_DIR/state.sh"

runtime_sync_state_value() {
    local key="$1"
    awk -v key="$key" -F= '$1==key {count++; value=substr($0,index($0,"=")+1)} END {if(count!=1) exit 1; print value}' "$STATE_FILE"
}

runtime_sync_load() {
    local key variable value stored_key
    [ -n "${STATE_FILE:-}" ] && [ -f "$STATE_FILE" ] && [ ! -L "$STATE_FILE" ] || return 1
    [ -n "${MACHINEKEY_PATH:-}" ] && [ -f "$MACHINEKEY_PATH" ] && [ ! -L "$MACHINEKEY_PATH" ] || return 1
    [ -n "${ZITADEL_URL:-}" ] || return 1
    for key in ZITADEL_CLIENT_PROJECT_ID FM_CLIENT_ORG_ID FM_PLATFORM_ORG_ID ZITADEL_DEFAULT_ORG_ID ZITADEL_SERVICE_USER_ID; do
        value="$(runtime_sync_state_value "$key")" || return 1
        [[ "$value" =~ ^[a-zA-Z0-9_-]+$ ]] || return 1
        case "$key" in
            ZITADEL_CLIENT_PROJECT_ID) variable=PROJECT_ID ;;
            FM_CLIENT_ORG_ID) variable=ORGANIZATION_ID ;;
            FM_PLATFORM_ORG_ID) variable=PLATFORM_ORGANIZATION_ID ;;
            ZITADEL_DEFAULT_ORG_ID) variable=DEFAULT_ORGANIZATION_ID ;;
            *) variable=SERVICE_USER_ID ;;
        esac
        printf -v "$variable" '%s' "$value"
    done
    ZITADEL_RUNTIME_PERMISSION_MODEL="$(runtime_sync_state_value ZITADEL_RUNTIME_PERMISSION_MODEL)" || return 1
    [ "$ZITADEL_RUNTIME_PERMISSION_MODEL" = tenant-runtime-v2 ] || return 1
    FM_ZITADEL_SERVICE_AUTH="$(runtime_sync_state_value ZITADEL_SERVICE_AUTH_METHOD)" || return 1
    case "$FM_ZITADEL_SERVICE_AUTH" in pat|jwt-profile) ;; *) return 1 ;; esac
    stored_key="$(runtime_sync_state_value ZITADEL_SERVICE_KEY_FILE)" || return 1
    [ -n "$stored_key" ] && { [ -z "${ZITADEL_SERVICE_KEY_FILE:-}" ] || [ "$stored_key" = "$ZITADEL_SERVICE_KEY_FILE" ]; } || return 1
    ZITADEL_SERVICE_KEY_FILE="$stored_key"
    SERVICE_PAT="$(runtime_sync_state_value ZITADEL_SERVICE_TOKEN)" || return 1
    TOKEN="$(zitadel_get_token "$MACHINEKEY_PATH" "$ZITADEL_URL" 2>/dev/null)" || return 1
    [ -n "$TOKEN" ] || return 1
}

runtime_sync_credentials() {
    local response credential key_id installed
    local ZITADEL_ORG_HEADER="$ORGANIZATION_ID"
    credential="$SERVICE_PAT"
    if [ -n "$SERVICE_PAT" ]; then
        response="$(zitadel_api GET /auth/v1/users/me '' "$SERVICE_PAT" "$ZITADEL_URL")" || return 1
        jq -e --arg id "$SERVICE_USER_ID" --arg org "$ORGANIZATION_ID" '.user | .id==$id and .state=="USER_STATE_ACTIVE" and (.machine|type)=="object" and .details.resourceOwner==$org' <<< "$response" >/dev/null || return 1
    fi
    if [ "$FM_ZITADEL_SERVICE_AUTH" = jwt-profile ]; then
        [ -f "$ZITADEL_SERVICE_KEY_FILE" ] && [ ! -L "$ZITADEL_SERVICE_KEY_FILE" ] || return 1
        key_id="$(jq -er --arg id "$SERVICE_USER_ID" 'select(.userId==$id) | .keyId | select(type=="string" and length>0)' "$ZITADEL_SERVICE_KEY_FILE")" || return 1
        installed="$(runtime_permission_pages "/management/v1/users/$SERVICE_USER_ID/keys/_search" '{}')" || return 1
        jq -e --arg id "$key_id" 'any(.[]; .id==$id)' <<< "$installed" >/dev/null || return 1
        credential="$(zitadel_get_token "$ZITADEL_SERVICE_KEY_FILE" "$ZITADEL_URL" 2>/dev/null)" || return 1
        response="$(zitadel_api GET /auth/v1/users/me '' "$credential" "$ZITADEL_URL")" || return 1
        jq -e --arg id "$SERVICE_USER_ID" --arg org "$ORGANIZATION_ID" '.user | .id==$id and .state=="USER_STATE_ACTIVE" and (.machine|type)=="object" and .details.resourceOwner==$org' <<< "$response" >/dev/null || return 1
    fi
    [ -n "$credential" ] || return 1
    RUNTIME_SYNC_CREDENTIAL="$credential"
}

sync_runtime_permissions() {
    local mode="${1:---assess}" expected
    case "$mode" in --assess|--reconcile) ;; *) return 2 ;; esac
    [ "$#" -le 1 ] || return 2
    case "${FM_DEPLOYMENT_MODE:-}" in shared_saas|dedicated_saas) ;; *) return 2 ;; esac
    runtime_sync_load || return 1
    expected="$SERVICE_USER_ID"
    prepare_saas_runtime_identity "$(jq -cn --arg id "$expected" '{userId:$id}')" >/dev/null || return 1
    [ "$SERVICE_USER_ID" = "$expected" ] || return 1
    runtime_sync_credentials || return 1
    if [ "$mode" = --reconcile ]; then
        reconcile_saas_runtime_grants >/dev/null || return 1
    fi
    assert_saas_runtime_grants >/dev/null || return 1
    assert_saas_runtime_permission_restriction "$RUNTIME_SYNC_CREDENTIAL" || return 1
    if [ "$mode" = --reconcile ]; then publish_runtime_service_state || return 1; fi
    printf 'ready\n'
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
    if sync_runtime_permissions "$@"; then exit 0; else rc=$?; fi
    echo 'Runtime identity verification refused; no credential values are shown' >&2
    exit "$rc"
fi
