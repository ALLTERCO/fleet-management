# shellcheck shell=bash

login_policy_values() {
    jq -ce '
        def defaults: {
            allowUsernamePassword:false, allowRegister:false, allowExternalIdp:false,
            forceMfa:false, hidePasswordReset:false, ignoreUnknownUsernames:false,
            allowDomainDiscovery:false, disableLoginWithEmail:false,
            disableLoginWithPhone:false, forceMfaLocalOnly:false,
            passwordlessType:"PASSWORDLESS_TYPE_NOT_ALLOWED",
            passwordCheckLifetime:"0s", externalLoginCheckLifetime:"0s",
            mfaInitSkipLifetime:"0s", secondFactorCheckLifetime:"0s",
            multiFactorCheckLifetime:"0s", secondFactors:[], multiFactors:[]
        };
        if type != "object" or has("code") then error("login policy read rejected")
        elif (has("isDefault") and (.isDefault | type) != "boolean") or
             ((.policy | type) == "object" and (.policy | has("isDefault")) and
              (.policy.isDefault | type) != "boolean") or
             (has("isDefault") and (.policy | type) == "object" and
              (.policy | has("isDefault")) and .isDefault != .policy.isDefault)
        then error("invalid login policy inheritance") else .policy end
        | if type != "object" then error("missing login policy") else . end
        | if (has("defaultRedirectUri") and (.defaultRedirectUri | type) != "string") or
             (.details | type) != "object" or (.details.resourceOwner | type) != "string" or
             (.details.resourceOwner | length) == 0
          then error("invalid login policy ownership or redirect") else . end
        | if ((keys - ((defaults | keys) + ["details", "isDefault", "defaultRedirectUri"])) | length) != 0
          then error("unsupported login policy fields") else . end
        | del(.details, .isDefault, .defaultRedirectUri)
        | . as $values | defaults as $defaults
        | if any(keys[]; ($values[.] | type) != ($defaults[.] | type))
          then error("invalid login policy field type") else . end
        | defaults + .'
}

login_policy_mfa_values() {
    jq -ce --argjson force "$1" '
        .forceMfa=$force | if $force then .forceMfaLocalOnly=false else . end'
}

login_policy_idps() {
    local response
    response=$(zitadel_api POST "$1/idps/_search" \
        '{"query":{"limit":1000}}' "$TOKEN" "$ZITADEL_URL") || return
    printf '%s' "$response" | jq -ce '
        if (.details | type) == "object" and (.details | has("totalResult") | not)
        then .details.totalResult = "0" else . end |
        if type != "object" or has("code") or (.details | type) != "object"
           or (.details.totalResult | type) != "string"
           or (.details.totalResult | test("^(0|[1-9][0-9]*)$") | not)
           or (has("result") and (.result | type) != "array")
           or ((.details.totalResult | tonumber) != ((.result // []) | length))
           or any((.result // [])[]; (.idpId | type) != "string" or (.idpId | length) == 0)
           or ((.result // []) | length) != ((.result // []) | map(.idpId) | unique | length)
        then error("incomplete identity provider read") else (.result // [] | sort_by(.idpId)) end'
}

configure_organization_login_return() (
    set -o pipefail
    local organization="$1" destination="$2"
    local current values desired idps body method response fresh actual actual_values actual_idps
    local ZITADEL_ORG_HEADER
    export ZITADEL_ORG_HEADER="$organization"
    if [ -z "$organization" ] || ! [[ "$destination" =~ ^https?://[a-zA-Z0-9.-]+(:[0-9]+)?/$ ]]; then
        echo "ERROR: login return requires an organization and an absolute application root" >&2
        return 1
    fi
    case "${ZITADEL_FORCE_MFA:-}" in
        true|1|false|0|"") ;;
        *) echo "ERROR: ZITADEL_FORCE_MFA must be true|false" >&2; return 1 ;;
    esac
    current=$(zitadel_api GET /management/v1/policies/login "" "$TOKEN" "$ZITADEL_URL") || return
    values=$(printf '%s' "$current" | login_policy_values) || return
    if ! printf '%s' "$current" | jq -e --arg org "$organization" \
        '(.isDefault // .policy.isDefault // false) or .policy.details.resourceOwner == $org' >/dev/null; then
        echo "ERROR: login policy owner differs from requested organization" >&2
        return 1
    fi
    desired="$values"
    case "${ZITADEL_FORCE_MFA:-}" in
        true|1) desired=$(printf '%s' "$values" | login_policy_mfa_values true) || return ;;
    esac
    if [ "$(printf '%s' "$current" | jq -r '.policy.defaultRedirectUri // ""')" = "$destination" ] && \
       [ "$(printf '%s' "$values" | jq -Sc .)" = "$(printf '%s' "$desired" | jq -Sc .)" ]; then
        echo "  Organization login policy already matches"
        return 0
    fi
    idps=$(login_policy_idps /management/v1/policies/login) || return
    method=PUT
    body=$(printf '%s' "$desired" | jq -c --arg uri "$destination" \
        'del(.secondFactors, .multiFactors) + {defaultRedirectUri:$uri}') || return
    if printf '%s' "$current" | jq -e '.isDefault // .policy.isDefault // false' >/dev/null; then
        # Inherited IDP links omit their owner, so cloning them needs explicit migration.
        if [ "$idps" != '[]' ]; then
            echo "ERROR: inherited identity providers require explicit login-policy migration" >&2
            return 1
        fi
        method=POST
        body=$(printf '%s' "$desired" | jq -c --arg uri "$destination" \
            '. + {defaultRedirectUri:$uri,idps:[]}') || return
    fi
    fresh=$(zitadel_api GET /management/v1/policies/login "" "$TOKEN" "$ZITADEL_URL") || return
    if [ "$(printf '%s' "$fresh" | jq -Sc .)" != "$(printf '%s' "$current" | jq -Sc .)" ] || \
       [ "$(login_policy_idps /management/v1/policies/login)" != "$idps" ]; then
        echo "ERROR: login settings changed while preparing organization return" >&2
        return 1
    fi
    response=$(zitadel_api "$method" /management/v1/policies/login "$body" "$TOKEN" "$ZITADEL_URL") || return
    if ! printf '%s' "$response" | jq -e 'has("details") and (has("code") | not)' >/dev/null; then
        echo "ERROR: organization login return was rejected" >&2
        return 1
    fi
    actual=$(zitadel_api GET /management/v1/policies/login "" "$TOKEN" "$ZITADEL_URL") || return
    actual_values=$(printf '%s' "$actual" | login_policy_values) || return
    actual_idps=$(login_policy_idps /management/v1/policies/login) || return
    if ! printf '%s' "$actual" | jq -e --arg org "$organization" --arg uri "$destination" \
        '((.isDefault // .policy.isDefault // false) | not) and
         .policy.details.resourceOwner == $org and .policy.defaultRedirectUri == $uri' >/dev/null || \
       [ "$(printf '%s' "$actual_values" | jq -Sc .)" != "$(printf '%s' "$desired" | jq -Sc .)" ] || \
       [ "$actual_idps" != "$idps" ]; then
        echo "ERROR: organization login return failed security-preserving readback" >&2
        return 1
    fi
    echo "  Organization login return verified"
)
