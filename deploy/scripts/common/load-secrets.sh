#!/usr/bin/env bash
# Materializes deploy-time secrets into deploy/state/.env from the configured vault.
#
# Backends (selected via FM_VAULT_BACKEND):
#   op   — 1Password CLI
#   vault — HashiCorp Vault KV v2
#   aws  — AWS Secrets Manager
#   env  — already-exported shell env (no-op fetch, just writes the file)
#
# Required env per backend:
#   op    — FM_VAULT_OP_ITEM (item title or vault path)
#   vault — FM_VAULT_ADDR + FM_VAULT_TOKEN + FM_VAULT_PATH (kv/data/...)
#   aws   — FM_VAULT_AWS_SECRET_ID
#
# Output: deploy/state/.env with chmod 0600 containing one KEY=value per line.

set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=deploy/scripts/common/envfile.sh
source "$DEPLOY_DIR/scripts/common/envfile.sh"
# shellcheck source=deploy/scripts/common/salt-guard.sh
source "$DEPLOY_DIR/scripts/common/salt-guard.sh"
OUT="$DEPLOY_DIR/state/.env"
mkdir -p "$DEPLOY_DIR/state"

backend="${FM_VAULT_BACKEND:-env}"
keys=(
    ZITADEL_MASTERKEY
    ZITADEL_POSTGRES_PASSWORD
    ZITADEL_DB_USER_PASSWORD
    ZITADEL_ADMIN_PASSWORD
    POSTGRES_PASSWORD
    FM_SECRET_ENCRYPTION_KEY
    # Rotation envelope. KEY_ID is always required during a rotation;
    # the PREVIOUS pair is only set inside the rotation window. Missing
    # values are silently skipped by the materialiser so listing all
    # three here is safe outside rotation too. CR-13.
    FM_SECRET_ENCRYPTION_KEY_ID
    FM_SECRET_ENCRYPTION_KEY_PREVIOUS
    FM_SECRET_ENCRYPTION_KEY_PREVIOUS_ID
    FM_SECRET_KDF_SALT
    FM_DEVICE_INGRESS_TOKEN_PEPPER
    FM_NOTIFICATION_RECEIPT_SIGNING_SECRET
    JWT_SECRET
    FM_JWT_KID_CURRENT
    FM_JWT_SECRET_PREVIOUS
    FM_JWT_KID_PREVIOUS
    FM_NOTIFICATION_SMTP_PASSWORD
    FM_ADMIN_PASSWORD
    FM_PLATFORM_ADMIN_PASSWORD
    ZITADEL_SESSION_COOKIE_SECRET
)

required_keys=(
    ZITADEL_MASTERKEY
    ZITADEL_POSTGRES_PASSWORD
    ZITADEL_DB_USER_PASSWORD
    ZITADEL_ADMIN_PASSWORD
    POSTGRES_PASSWORD
    FM_SECRET_ENCRYPTION_KEY
    FM_SECRET_ENCRYPTION_KEY_ID
    FM_SECRET_KDF_SALT
    FM_DEVICE_INGRESS_TOKEN_PEPPER
    FM_NOTIFICATION_RECEIPT_SIGNING_SECRET
    JWT_SECRET
    FM_ADMIN_PASSWORD
    FM_PLATFORM_ADMIN_PASSWORD
)

preserved_optional_keys=(
    FM_SECRET_ENCRYPTION_KEY_PREVIOUS
    FM_SECRET_ENCRYPTION_KEY_PREVIOUS_ID
    FM_JWT_KID_CURRENT
    FM_JWT_SECRET_PREVIOUS
    FM_JWT_KID_PREVIOUS
    FM_NOTIFICATION_SMTP_PASSWORD
    ZITADEL_SESSION_COOKIE_SECRET
)

declare -A values

case "$backend" in
    op)
        : "${FM_VAULT_OP_ITEM:?FM_VAULT_OP_ITEM is required for backend=op}"
        for k in "${keys[@]}"; do
            v=$(op read "op://${FM_VAULT_OP_ITEM}/${k}" 2>/dev/null || true)
            [ -n "$v" ] && values[$k]="$v"
        done
        ;;
    vault)
        : "${FM_VAULT_ADDR:?required}" "${FM_VAULT_TOKEN:?required}" "${FM_VAULT_PATH:?required}"
        # -H @- keeps the token out of the process list (curl 7.55 and newer).
        body=$(printf 'X-Vault-Token: %s\n' "$FM_VAULT_TOKEN" \
            | curl -sS -H @- "${FM_VAULT_ADDR%/}/v1/${FM_VAULT_PATH#/}") || {
            echo "ERROR: vault read failed (curl 7.55 or newer is required)" >&2; exit 1; }
        for k in "${keys[@]}"; do
            v=$(echo "$body" | jq -r ".data.data.${k} // empty")
            [ -n "$v" ] && values[$k]="$v"
        done
        ;;
    aws)
        : "${FM_VAULT_AWS_SECRET_ID:?required}"
        body=$(aws secretsmanager get-secret-value --secret-id "$FM_VAULT_AWS_SECRET_ID" --query SecretString --output text)
        for k in "${keys[@]}"; do
            v=$(echo "$body" | jq -r ".${k} // empty")
            [ -n "$v" ] && values[$k]="$v"
        done
        ;;
    env)
        for k in "${keys[@]}"; do
            v="${!k:-}"
            [ -n "$v" ] && values[$k]="$v"
        done
        ;;
    *)
        echo "Unknown FM_VAULT_BACKEND: $backend" >&2; exit 1 ;;
esac

missing=()
for k in "${required_keys[@]}"; do
    [ -n "${values[$k]:-}" ] || missing+=("$k")
done
if [ "${#missing[@]}" -gt 0 ]; then
    echo "ERROR: backend=$backend did not return required secrets: ${missing[*]}" >&2
    exit 1
fi

# The salt never changes once data exists: compare with the saved one (raw
# reader) before anything is written. Equal proceeds; a first install proceeds
# only when nothing on this host shows an earlier install.
vault_salt="${values[FM_SECRET_KDF_SALT]}"
if [ -f "$OUT" ]; then
    persisted_salt="$(envfile_get "$OUT" FM_SECRET_KDF_SALT)"
    if [ -z "$persisted_salt" ] || [ "$persisted_salt" != "$vault_salt" ]; then
        echo "ERROR: the vault KDF salt is missing from, or differs from, the one saved in $OUT. Nothing was written." >&2
        kdf_salt_recovery_hint >&2
        exit 1
    fi
elif fact="$(kdf_install_history "$DEPLOY_DIR/state" "${COMPOSE_PROJECT_NAME:-fm}")"; then
    echo "ERROR: no saved state file, but this host already has an install: $fact. Nothing was written." >&2
    kdf_salt_recovery_hint >&2
    exit 1
fi

# A partial external response must never erase an active rotation overlap.
if [ -f "$OUT" ]; then
    for k in "${preserved_optional_keys[@]}"; do
        if [ -z "${values[$k]:-}" ]; then
            v=$(envfile_read "$OUT" "$k")
            [ -n "$v" ] && values[$k]="$v"
        fi
    done
fi

if [ -n "${values[FM_SECRET_ENCRYPTION_KEY_PREVIOUS]:-}" ] &&
   [ -z "${values[FM_SECRET_ENCRYPTION_KEY_PREVIOUS_ID]:-}" ]; then
    echo "ERROR: encryption previous key and id must be supplied together" >&2
    exit 1
fi

if [ -n "${values[FM_JWT_SECRET_PREVIOUS]:-}" ] &&
   [ -z "${values[FM_JWT_KID_PREVIOUS]:-}" ]; then
    echo "ERROR: JWT previous secret and kid must be supplied together" >&2
    exit 1
fi

# Only a line break cannot be stored; every other value is quoted on write so
# Compose and envfile_read give it back byte for byte. Refused before anything
# is moved into place.
for k in "${!values[@]}"; do
    if ! envfile_value_ok "${values[$k]}"; then
        echo "ERROR: the value of $k contains a line break and cannot be stored" >&2
        exit 1
    fi
done

tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
echo "# Auto-generated by load-secrets.sh — do not commit" > "$tmp"
for k in "${!values[@]}"; do
    envfile_line "$k" "${values[$k]}" >> "$tmp"
done
chmod 0600 "$tmp"
mv "$tmp" "$OUT"
echo "Loaded ${#values[@]} secret(s) from $backend → $OUT"
