# shellcheck shell=bash
is_zitadel_no_change() {
    jq -e '(.message // "") | contains("No changes")' >/dev/null 2>&1
}

is_zitadel_already_exists() {
    jq -e '(.code // "") == "already_exists" or ((.message // "") | contains("already exists"))' >/dev/null 2>&1
}

upload_label_logo_at() {
    local api_path="$1" file_path="$2"
    [ -z "$file_path" ] && return 0
    if [ ! -f "$file_path" ]; then
        echo "  WARNING: logo not found at $file_path — skipped" >&2
        return 0
    fi
    local curl_args=(
        -sS -o /dev/null -w '%{http_code}'
        -X POST "${ZITADEL_URL}${api_path}"
        -H @-
        -F "file=@${file_path}"
    )
    [ -n "${ZITADEL_HOST_HEADER:-}" ] && curl_args+=(-H "Host: ${ZITADEL_HOST_HEADER}")
    [ -n "${ZITADEL_ORG_HEADER:-}" ] && curl_args+=(-H "x-zitadel-orgid: ${ZITADEL_ORG_HEADER}")
    local code
    # The bearer token is read from stdin, never passed in argv.
    code=$(printf 'Authorization: Bearer %s\n' "$TOKEN" | curl "${curl_args[@]}")
    if [ "$code" = "200" ]; then
        echo "  Uploaded logo from $file_path"
    else
        echo "  WARNING: logo upload to $api_path returned HTTP $code" >&2
    fi
}

# True iff at least one FM_BRAND_* override is set.
has_brand_overrides() {
    [ -n "${FM_BRAND_PRIMARY_COLOR:-}" ] && return 0
    [ -n "${FM_BRAND_WARN_COLOR:-}" ] && return 0
    [ -n "${FM_BRAND_BACKGROUND_COLOR:-}" ] && return 0
    [ -n "${FM_BRAND_FONT_COLOR:-}" ] && return 0
    [ -n "${FM_BRAND_PRIMARY_COLOR_DARK:-}" ] && return 0
    [ -n "${FM_BRAND_WARN_COLOR_DARK:-}" ] && return 0
    [ -n "${FM_BRAND_BACKGROUND_COLOR_DARK:-}" ] && return 0
    [ -n "${FM_BRAND_FONT_COLOR_DARK:-}" ] && return 0
    [ -n "${FM_BRAND_LOGO_PATH:-}" ] && return 0
    [ -n "${FM_BRAND_LOGO_DARK_PATH:-}" ] && return 0
    [ -n "${FM_BRAND_ICON_PATH:-}" ] && return 0
    [ -n "${FM_BRAND_ICON_DARK_PATH:-}" ] && return 0
    [ -n "${FM_BRAND_FONT_PATH:-}" ] && return 0
    [ -n "${FM_BRAND_THEME_MODE:-}" ] && return 0
    [ "${FM_BRAND_HIDE_LOGIN_NAME_SUFFIX:-}" = "true" ] && return 0
    [ "${FM_BRAND_DISABLE_WATERMARK:-}" = "true" ] && return 0
    return 1
}

has_privacy_overrides() {
    [ -n "${FM_PRIVACY_TOS_LINK:-}" ] && return 0
    [ -n "${FM_PRIVACY_PRIVACY_LINK:-}" ] && return 0
    [ -n "${FM_PRIVACY_HELP_LINK:-}" ] && return 0
    [ -n "${FM_PRIVACY_SUPPORT_EMAIL:-}" ] && return 0
    [ -n "${FM_PRIVACY_DOCS_LINK:-}" ] && return 0
    [ -n "${FM_PRIVACY_CUSTOM_LINK:-}" ] && return 0
    [ -n "${FM_PRIVACY_CUSTOM_LINK_TEXT:-}" ] && return 0
    return 1
}

# The template's colours become the sign-in colours of an organization that has
# no branding of its own yet, so a Branding page edit is never overwritten.
# shortcut: colours only; the template logo is a bundle path, not a file here.
apply_template_brand_defaults() {
    local file="${FM_BRAND_CUSTOMIZATION_FILE:-}" preview colors
    [ -n "$file" ] && [ -f "$file" ] || return 1
    [ -n "${CLIENT_ID:-}" ] && [ -n "${ORGANIZATION_ID:-}" ] || return 1
    preview=$(ZITADEL_ORG_HEADER="$ORGANIZATION_ID" zitadel_api "GET" \
        "/management/v1/policies/label/_preview" "" "$TOKEN" "$ZITADEL_URL")
    # Fails closed: no clear answer means the organization may have its own.
    echo "$preview" | jq -e '[.policy.isDefault?, .isDefault?]
        | map(select(. != null)) | length > 0 and all(. == true)' \
        >/dev/null 2>&1 || return 1
    colors=$(jq -r '
        def hex: if type == "string" and test("\\A#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\\z")
                 then . else "" end;
        (.theme // {}) | [(.primary | hex), (.background | hex), (.text | hex)]
        | join("|")' "$file" 2>/dev/null) || return 1
    # A non-blank separator keeps an empty field in its place.
    IFS='|' read -r FM_BRAND_PRIMARY_COLOR FM_BRAND_BACKGROUND_COLOR \
        FM_BRAND_FONT_COLOR <<<"$colors"
    has_brand_overrides || return 1
    echo "Using template colours for the sign-in page (org $ORGANIZATION_ID)"
}

configure_label_policy() {
    local label_get_path label_put_path label_activate_path
    local label_logo_path label_logo_dark_path label_icon_path label_icon_dark_path
    local label_font_path label_scope current_label label_body label_response
    local label_create_response activate_response

    if ! has_brand_overrides && ! apply_template_brand_defaults; then
        echo "Skipping label policy (no FM_BRAND_* overrides)"
        return 0
    fi

    # Per-client projects get an org-scoped label policy; single-instance uses instance scope.
    if [ -n "${CLIENT_ID:-}" ] && [ -n "${ORGANIZATION_ID:-}" ]; then
        label_get_path="/management/v1/policies/label"
        label_put_path="/management/v1/policies/label"
        label_activate_path="/management/v1/policies/label/_activate"
        label_logo_path="/assets/v1/org/policy/label/logo"
        label_logo_dark_path="/assets/v1/org/policy/label/logo/dark"
        label_icon_path="/assets/v1/org/policy/label/icon"
        label_icon_dark_path="/assets/v1/org/policy/label/icon/dark"
        label_font_path="/assets/v1/org/policy/label/font"
        label_scope="org $ORGANIZATION_ID"
        export ZITADEL_ORG_HEADER="$ORGANIZATION_ID"
    else
        label_get_path="/admin/v1/policies/label"
        label_put_path="/admin/v1/policies/label"
        label_activate_path="/admin/v1/policies/label/_activate"
        label_logo_path="/assets/v1/instance/policy/label/logo"
        label_logo_dark_path="/assets/v1/instance/policy/label/logo/dark"
        label_icon_path="/assets/v1/instance/policy/label/icon"
        label_icon_dark_path="/assets/v1/instance/policy/label/icon/dark"
        label_font_path="/assets/v1/instance/policy/label/font"
        label_scope="instance"
        unset ZITADEL_ORG_HEADER
    fi

    echo "Configuring label policy ($label_scope)..."
    current_label=$(zitadel_api "GET" "$label_get_path" "" "$TOKEN" "$ZITADEL_URL")
    if ! echo "$current_label" | jq empty 2>/dev/null; then
        current_label='{}'
    fi
    label_body=$(jq -cn \
        --argjson current "$current_label" \
        --arg primary       "${FM_BRAND_PRIMARY_COLOR:-}" \
        --arg warn          "${FM_BRAND_WARN_COLOR:-}" \
        --arg background    "${FM_BRAND_BACKGROUND_COLOR:-}" \
        --arg font          "${FM_BRAND_FONT_COLOR:-}" \
        --arg primaryDark   "${FM_BRAND_PRIMARY_COLOR_DARK:-}" \
        --arg warnDark      "${FM_BRAND_WARN_COLOR_DARK:-}" \
        --arg backgroundDark "${FM_BRAND_BACKGROUND_COLOR_DARK:-}" \
        --arg fontDark      "${FM_BRAND_FONT_COLOR_DARK:-}" \
        --arg hideSuffix    "${FM_BRAND_HIDE_LOGIN_NAME_SUFFIX:-}" \
        --arg disableMark   "${FM_BRAND_DISABLE_WATERMARK:-}" \
        --arg themeMode     "${FM_BRAND_THEME_MODE:-}" \
        '($current.policy // {})
        | {
            primaryColor, warnColor, backgroundColor, fontColor,
            primaryColorDark, warnColorDark, backgroundColorDark, fontColorDark,
            hideLoginNameSuffix, disableWatermark, themeMode
          } + .
        | (if $primary       != "" then .primaryColor       = $primary       else . end)
        | (if $warn          != "" then .warnColor          = $warn          else . end)
        | (if $background    != "" then .backgroundColor    = $background    else . end)
        | (if $font          != "" then .fontColor          = $font          else . end)
        | (if $primaryDark   != "" then .primaryColorDark   = $primaryDark   else . end)
        | (if $warnDark      != "" then .warnColorDark      = $warnDark      else . end)
        | (if $backgroundDark != "" then .backgroundColorDark = $backgroundDark else . end)
        | (if $fontDark      != "" then .fontColorDark      = $fontDark      else . end)
        | (if $hideSuffix    == "true" then .hideLoginNameSuffix = true else . end)
        | (if $disableMark   == "true" then .disableWatermark    = true else . end)
        | (if $themeMode     != "" then .themeMode          = $themeMode    else . end)
        | with_entries(select(.value != null and .value != ""))')
    if [ "$label_scope" != "instance" ] && \
       ! echo "$current_label" | jq -e '.policy' >/dev/null 2>&1; then
        label_create_response=$(zitadel_api "POST" "$label_put_path" \
            "$label_body" "$TOKEN" "$ZITADEL_URL")
        if ! echo "$label_create_response" | jq -e '.details' >/dev/null 2>&1; then
            echo "WARNING: per-org label policy create failed" >&2
            echo "$label_create_response" >&2
        fi
        label_response="$label_create_response"
    else
        label_response=$(zitadel_api "PUT" "$label_put_path" \
            "$label_body" "$TOKEN" "$ZITADEL_URL")
    fi
    if echo "$label_response" | jq -e '.details' >/dev/null 2>&1 || \
       echo "$label_response" | is_zitadel_no_change; then
        upload_label_logo_at "$label_logo_path"      "${FM_BRAND_LOGO_PATH:-}"
        upload_label_logo_at "$label_logo_dark_path" "${FM_BRAND_LOGO_DARK_PATH:-}"
        upload_label_logo_at "$label_icon_path"      "${FM_BRAND_ICON_PATH:-}"
        upload_label_logo_at "$label_icon_dark_path" "${FM_BRAND_ICON_DARK_PATH:-}"
        upload_label_logo_at "$label_font_path"      "${FM_BRAND_FONT_PATH:-}"
        activate_response=$(zitadel_api "POST" "$label_activate_path" \
            "{}" "$TOKEN" "$ZITADEL_URL")
        if echo "$activate_response" | jq -e '.details' >/dev/null 2>&1 || \
           echo "$activate_response" | is_zitadel_no_change; then
            echo "  Label policy activated ($label_scope)"
        else
            echo "WARNING: label policy activate failed" >&2
            echo "$activate_response" >&2
        fi
    else
        echo "WARNING: label policy update failed — keeping previous values" >&2
        echo "$label_response" >&2
    fi
    unset ZITADEL_ORG_HEADER
}

configure_privacy_policy() {
    local privacy_path privacy_scope privacy_body privacy_response current_privacy

    if ! has_privacy_overrides; then
        echo "Skipping privacy policy (no FM_PRIVACY_* overrides)"
        return 0
    fi

    if [ -n "${CLIENT_ID:-}" ] && [ -n "${ORGANIZATION_ID:-}" ]; then
        privacy_path="/management/v1/policies/privacy"
        privacy_scope="org $ORGANIZATION_ID"
        export ZITADEL_ORG_HEADER="$ORGANIZATION_ID"
    else
        privacy_path="/admin/v1/policies/privacy"
        privacy_scope="instance"
        unset ZITADEL_ORG_HEADER
    fi
    echo "Configuring privacy policy ($privacy_scope)..."
    privacy_body=$(jq -cn \
        --arg tos          "${FM_PRIVACY_TOS_LINK:-}" \
        --arg priv         "${FM_PRIVACY_PRIVACY_LINK:-}" \
        --arg help         "${FM_PRIVACY_HELP_LINK:-}" \
        --arg supportEmail "${FM_PRIVACY_SUPPORT_EMAIL:-}" \
        --arg docs         "${FM_PRIVACY_DOCS_LINK:-}" \
        --arg custom       "${FM_PRIVACY_CUSTOM_LINK:-}" \
        --arg customText   "${FM_PRIVACY_CUSTOM_LINK_TEXT:-}" \
        '{}
        | (if $tos          != "" then .tosLink         = $tos          else . end)
        | (if $priv         != "" then .privacyLink     = $priv         else . end)
        | (if $help         != "" then .helpLink        = $help         else . end)
        | (if $supportEmail != "" then .supportEmail    = $supportEmail else . end)
        | (if $docs         != "" then .docsLink        = $docs         else . end)
        | (if $custom       != "" then .customLink      = $custom       else . end)
        | (if $customText   != "" then .customLinkText  = $customText   else . end)')
    if [ "$privacy_scope" = "instance" ]; then
        privacy_response=$(zitadel_api "PUT" "$privacy_path" \
            "$privacy_body" "$TOKEN" "$ZITADEL_URL")
    else
        current_privacy=$(zitadel_api "GET" "$privacy_path" "" "$TOKEN" "$ZITADEL_URL")
        if echo "$current_privacy" | jq -e '.policy' >/dev/null 2>&1; then
            privacy_response=$(zitadel_api "PUT" "$privacy_path" \
                "$privacy_body" "$TOKEN" "$ZITADEL_URL")
        else
            privacy_response=$(zitadel_api "POST" "$privacy_path" \
                "$privacy_body" "$TOKEN" "$ZITADEL_URL")
        fi
    fi
    if echo "$privacy_response" | jq -e '.details' >/dev/null 2>&1 || \
       echo "$privacy_response" | is_zitadel_no_change; then
        echo "  Privacy policy applied ($privacy_scope)"
    else
        echo "WARNING: privacy policy update failed" >&2
        echo "$privacy_response" >&2
    fi
    unset ZITADEL_ORG_HEADER
}

configure_login_force_mfa() (
    set -o pipefail
    local desired="$1" organization="${2:-}" global_owner="${3:-}" verify_only="${4:-false}"
    local current values expected body fresh response actual actual_values idps path
    local ZITADEL_ORG_HEADER
    unset ZITADEL_ORG_HEADER
    path=/admin/v1/policies/login
    if [ -n "$organization" ]; then
        export ZITADEL_ORG_HEADER="$organization"
        path=/management/v1/policies/login
    fi
    case "$desired" in
        true|false) ;;
        *) echo "ERROR: forceMfa must be true|false" >&2; return 1 ;;
    esac
    current=$(zitadel_api GET "$path" "" "$TOKEN" "$ZITADEL_URL") || return
    values=$(printf '%s' "$current" | login_policy_values) || return
    if [ -n "$organization" ]; then
        if ! printf '%s' "$current" | jq -e --arg org "$organization" --arg owner "$global_owner" '
            (.isDefault // .policy.isDefault // false) as $inherited
            | ($inherited | type) == "boolean" and
              (if $inherited then
                  .policy.details.resourceOwner == $owner and
                  .policy.forceMfa == true and (.policy.forceMfaLocalOnly // false) == false
               else .policy.details.resourceOwner == $org end)' >/dev/null; then
            echo "ERROR: organization $organization login policy ownership or inheritance is unverified" >&2
            return 1
        fi
        if printf '%s' "$current" | jq -e '.isDefault // .policy.isDefault' >/dev/null; then
            echo "  Organization $organization inherits enforced MFA"
            return 0
        fi
    fi
    expected=$(printf '%s' "$values" | login_policy_mfa_values "$desired") || return
    if [ "$(printf '%s' "$values" | jq -Sc .)" = "$(printf '%s' "$expected" | jq -Sc .)" ]; then
        echo "  Login policy already matches (forceMfa=$desired)"
        return 0
    fi
    if [ "$verify_only" = true ]; then
        echo "ERROR: MFA policy changed during organization reconciliation" >&2
        return 1
    fi
    body=$(printf '%s' "$current" | jq -c --argjson values "$expected" \
        '.policy | del(.details, .isDefault, .secondFactors, .multiFactors) +
         {forceMfa:$values.forceMfa, forceMfaLocalOnly:$values.forceMfaLocalOnly,
          defaultRedirectUri:(.defaultRedirectUri // "")}') || return
    idps=$(login_policy_idps "$path") || return
    fresh=$(zitadel_api GET "$path" "" "$TOKEN" "$ZITADEL_URL") || return
    if [ "$(printf '%s' "$fresh" | jq -Sc .)" != "$(printf '%s' "$current" | jq -Sc .)" ] || \
       [ "$(login_policy_idps "$path")" != "$idps" ]; then
        echo "ERROR: login settings changed while preparing MFA policy" >&2
        return 1
    fi
    response=$(zitadel_api PUT "$path" "$body" "$TOKEN" "$ZITADEL_URL") || return
    if ! printf '%s' "$response" | jq -e '(.details | type) == "object" and (has("code") | not)' >/dev/null; then
        echo "ERROR: login policy update failed" >&2
        return 1
    fi
    actual=$(zitadel_api GET "$path" "" "$TOKEN" "$ZITADEL_URL") || return
    actual_values=$(printf '%s' "$actual" | login_policy_values) || return
    if [ "$(printf '%s' "$actual_values" | jq -Sc .)" != "$(printf '%s' "$expected" | jq -Sc .)" ] || \
       [ "$(printf '%s' "$actual" | jq -r '.policy.defaultRedirectUri // ""')" != "$(printf '%s' "$current" | jq -r '.policy.defaultRedirectUri // ""')" ] || \
       [ "$(printf '%s' "$actual" | jq -r '.policy.details.resourceOwner // ""')" != "$(printf '%s' "$current" | jq -r '.policy.details.resourceOwner // ""')" ] || \
       [ "$(printf '%s' "$actual" | jq -c '[.isDefault, .policy.isDefault]')" != "$(printf '%s' "$current" | jq -c '[.isDefault, .policy.isDefault]')" ] || \
       [ "$(login_policy_idps "$path")" != "$idps" ]; then
        echo "ERROR: login policy failed security-preserving readback" >&2
        return 1
    fi
    echo "  Login policy verified (forceMfa=$desired)"
)

login_policy_organizations() (
    set -o pipefail
    local ZITADEL_ORG_HEADER
    unset ZITADEL_ORG_HEADER
    local offset=0 page count total="" sequence="" inventory='[]' body
    while [ "$offset" -lt 10000 ]; do
        body=$(jq -cn --arg offset "$offset" \
            '{query:{offset:$offset,limit:100,asc:true},sortingColumn:"ORG_FIELD_NAME_NAME"}') || return
        page=$(zitadel_api POST /admin/v1/orgs/_search "$body" "$TOKEN" "$ZITADEL_URL") || return
        page=$(printf '%s' "$page" | jq -ce '
            def uint: type == "string" and test("^(0|[1-9][0-9]*)$");
            if (.details | type) == "object" and (.details | has("processedSequence") | not)
            then .details.processedSequence = "0" else . end |
            if type != "object" or has("code") or (.details | type) != "object"
               or (.details.totalResult | uint | not)
               or (.details.processedSequence | uint | not)
               or (.details.totalResult | tonumber) > 10000
               or (has("result") and (.result | type) != "array")
               or ((.result // []) | length) > 100
               or any((.result // [])[];
                   (.id | type) != "string" or (.id | test("^[A-Za-z0-9_-]+$") | not)
                   or .details.resourceOwner != .id)
            then error("invalid organization enumeration")
            else . + {result:(.result // [])} end') || return
        if [ -z "$total" ]; then
            total=$(printf '%s' "$page" | jq -r '.details.totalResult')
            sequence=$(printf '%s' "$page" | jq -r '.details.processedSequence')
        elif [ "$(printf '%s' "$page" | jq -r '.details.totalResult')" != "$total" ] || \
             [ "$(printf '%s' "$page" | jq -r '.details.processedSequence')" != "$sequence" ]; then
            echo "ERROR: organization enumeration changed between pages" >&2
            return 1
        fi
        count=$(printf '%s' "$page" | jq '.result | length')
        inventory=$(printf '%s' "$page" | jq -c --argjson previous "$inventory" '$previous + .result') || return
        offset=$((offset + count))
        if [ "$offset" -gt "$total" ] || ! printf '%s' "$inventory" | jq -e \
            'length == (map(.id) | unique | length)' >/dev/null; then
            echo "ERROR: duplicate or excess organizations" >&2
            return 1
        fi
        if [ "$offset" -eq "$total" ]; then
            printf '%s' "$inventory" | jq -Sc 'sort_by(.id)'
            return
        fi
        if [ "$count" -eq 0 ]; then
            echo "ERROR: organization enumeration is truncated" >&2
            return 1
        fi
    done
    echo "ERROR: organization enumeration exceeds 10000 organizations/pages" >&2
    return 1
)

configure_all_organization_mfa() (
    set -o pipefail
    local organizations current owner organization verified
    local ZITADEL_ORG_HEADER
    unset ZITADEL_ORG_HEADER
    organizations=$(login_policy_organizations) || return
    configure_login_force_mfa true || return
    current=$(zitadel_api GET /admin/v1/policies/login "" "$TOKEN" "$ZITADEL_URL") || return
    printf '%s' "$current" | login_policy_values >/dev/null || return
    owner=$(printf '%s' "$current" | jq -er '
        if .policy.forceMfa == true and (.policy.forceMfaLocalOnly // false) == false
        then .policy.details.resourceOwner else error("global MFA is not enforced") end') || return
    while IFS= read -r organization; do
        [ -n "$organization" ] || continue
        configure_login_force_mfa true "$organization" "$owner" || return
    done < <(printf '%s' "$organizations" | jq -r '.[].id')
    verified=$(login_policy_organizations) || return
    if [ "$verified" != "$organizations" ]; then
        echo "ERROR: organization scope changed during MFA reconciliation" >&2
        return 1
    fi
    configure_login_force_mfa true "" "" true || return
    while IFS= read -r organization; do
        [ -n "$organization" ] || continue
        configure_login_force_mfa true "$organization" "$owner" true || return
    done < <(printf '%s' "$organizations" | jq -r '.[].id')
    echo "  MFA reconciliation verified for all enumerated organizations"
)

configure_login_policy_from_env() {
    case "${ZITADEL_FORCE_MFA:-}" in
        true|1)  configure_all_organization_mfa ;;
        false|0) configure_login_force_mfa false ;;
        "")      echo "Skipping login policy (ZITADEL_FORCE_MFA unset)" ;;
        *)       echo "ERROR: ZITADEL_FORCE_MFA must be true|false" >&2; return 1 ;;
    esac
}

configure_instance_features_from_env() {
    local login_base_uri body response
    login_base_uri="${ZITADEL_PUBLIC_URL}/ui/v2/login/"

    body=$(jq -cn \
        --arg baseUri "$login_base_uri" \
        --argjson debugOidc "${ZITADEL_DEBUG_OIDC_PARENT_ERROR:-false}" \
        '{
            loginV2: {
                required: true,
                baseUri: $baseUri
            },
            debugOidcParentError: $debugOidc,
            oidcSingleV1SessionTermination: true,
            permissionCheckV2: true
        }')

    echo "Configuring instance features..."
    response=$(zitadel_api "PUT" "/v2/features/instance" \
        "$body" "$TOKEN" "$ZITADEL_URL")
    if echo "$response" | jq -e '.details' >/dev/null 2>&1 || \
       echo "$response" | is_zitadel_no_change; then
        echo "  Login V2 base URI: $login_base_uri"
    else
        echo "  WARNING: instance feature update failed" >&2
        echo "$response" >&2
    fi
}
