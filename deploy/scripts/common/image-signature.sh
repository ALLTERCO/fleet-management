# shellcheck shell=bash

FLEET_COSIGN_IMAGE="gcr.io/projectsigstore/cosign:v2.6.5"

# Return only the authenticated digest, so a moving tag cannot change the deployed image.
verify_release_image() (
    local image="$1" key_dir response digest docker_config
    if [ -z "${COSIGN_PUBLIC_KEY:-}" ]; then
        echo "ERROR: COSIGN_PUBLIC_KEY must contain the approved release public key" >&2
        return 1
    fi
    if [[ "$image" == *://* ]] || [[ ! "$image" =~ ^[a-zA-Z0-9][a-zA-Z0-9._:/-]*(@sha256:[a-f0-9]{64})?$ ]]; then
        echo "ERROR: invalid release image reference" >&2
        return 1
    fi
    umask 077
    key_dir="$(mktemp -d)" || return 1
    trap 'rm -rf "$key_dir"' EXIT
    printf '%s' "$COSIGN_PUBLIC_KEY" >"$key_dir/cosign.pub" || return 1
    docker_config="${DOCKER_CONFIG:-$HOME/.docker}/config.json"
    local -a credentials=()
    [ ! -f "$docker_config" ] || credentials=(-v "$docker_config:/cosign-docker/config.json:ro")
    response="$(docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -e DOCKER_CONFIG=/cosign-docker \
        "${credentials[@]}" -v "$key_dir/cosign.pub:/cosign.pub:ro" \
        "$FLEET_COSIGN_IMAGE" verify --key /cosign.pub "$image")" || return $?
    digest="$(jq -er 'map(.critical.image["docker-manifest-digest"]) | unique |
        if length == 1 then .[0] else error("expected one verified image digest") end' <<<"$response")" || return 1
    if [[ ! "$digest" =~ ^sha256:[a-f0-9]{64}$ ]] \
        || { [[ "$image" == *@* ]] && [ "${image##*@}" != "$digest" ]; }; then
        echo "ERROR: signature did not identify the requested image digest" >&2
        return 1
    fi
    printf '%s\n' "$digest"
)
