#!/usr/bin/env bash

# shellcheck source=deploy/scripts/common/envfile.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/envfile.sh"

# Facts that prove an install already has data behind its KDF salt. The salt
# cannot change once a tenant stores encrypted data, so no code may create a
# new one where any of these exists.
# kdf_install_history <state dir> <compose project>: prints the first fact and
# returns 0; returns 1 when none exists. If Docker is present but cannot be
# queried, that counts as a fact: first-install cannot be proven.
kdf_install_history() {
    local state_dir="$1" project="${2:-fm}" found
    if [ -f "$state_dir/deploy-meta.env" ]; then
        echo "saved deploy state $state_dir/deploy-meta.env"; return 0
    fi
    if [ -f "$state_dir/initial-credentials.txt" ]; then
        echo "saved credentials file $state_dir/initial-credentials.txt"; return 0
    fi
    if [ -f "$state_dir/kdf-salt-verified.sha256" ]; then
        echo "saved salt fingerprint $state_dir/kdf-salt-verified.sha256"; return 0
    fi
    if type -P docker >/dev/null 2>&1; then
        if ! found="$(docker ps -a -q --filter "label=com.docker.compose.project=${project}" 2>/dev/null)"; then
            echo "Docker could not list containers of project ${project}"; return 0
        fi
        if [ -n "$found" ]; then
            echo "containers of Compose project ${project}"; return 0
        fi
        if ! found="$(docker volume ls -q --filter "label=com.docker.compose.project=${project}" 2>/dev/null)"; then
            echo "Docker could not list volumes of project ${project}"; return 0
        fi
        if [ -n "$found" ]; then
            echo "Docker volumes of Compose project ${project}"; return 0
        fi
    fi
    return 1
}

kdf_salt_recovery_hint() {
    echo "Restore deploy/state from a backup made with 'deploy-public.sh backup-state' (decrypt steps are in docs/public/reference/deploy-public-reference.md). A new salt would make stored encrypted data unreadable, so none is created."
}

# kdf_salt_write_guard <state .env> <state dir> <compose project> <salt to write>
# One check before any private-path salt write. An existing state file must
# already hold this exact salt (raw reader); with no state file, a salt may be
# created only on a true first install. Otherwise it prints why and returns 1,
# and the caller writes nothing.
kdf_salt_write_guard() {
    local env_file="$1" state_dir="$2" project="$3" desired="$4" persisted fact
    if [ -f "$env_file" ]; then
        persisted="$(envfile_get "$env_file" FM_SECRET_KDF_SALT)"
        if [ -z "$persisted" ] || [ "$persisted" != "$desired" ]; then
            echo "ERROR: the saved state file $env_file has no KDF salt, or one that differs from the salt about to be written. Nothing was written." >&2
            kdf_salt_recovery_hint >&2
            return 1
        fi
        return 0
    fi
    if fact="$(kdf_install_history "$state_dir" "$project")"; then
        echo "ERROR: no saved state file, but this host already has an install: $fact. Nothing was written." >&2
        kdf_salt_recovery_hint >&2
        return 1
    fi
    if [ -z "$desired" ]; then
        echo "ERROR: a first install needs a KDF salt to write, and none was given. Nothing was written." >&2
        return 1
    fi
    return 0
}
