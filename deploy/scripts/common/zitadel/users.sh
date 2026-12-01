# shellcheck shell=bash
# shellcheck disable=SC2153  # TOKEN, ORGANIZATION_ID, PROJECT_ID, etc. set in bootstrap-zitadel.sh
create_service_pat() {
    local user_id="$1"
    local response token
    response=$(zitadel_api "POST" "/v2/users/${user_id}/pats" \
        "$PAT_BODY" "$TOKEN" "$ZITADEL_URL")
    token=$(echo "$response" | jq -r '.token // empty')
    if [ -z "$token" ]; then
        echo "ERROR: Could not generate PAT for user $user_id" >&2
        echo "$response" | jq 'del(.token)' >&2
        return 1
    fi
    echo "$token"
}

write_login_client_pat_file() {
    local pat="$1"
    local volume="${COMPOSE_PROJECT_NAME:-fm}_zitadel-bootstrap"

    [ -n "$pat" ] || return 0
    docker volume inspect "$volume" >/dev/null 2>&1 || docker volume create "$volume" >/dev/null
    docker run --rm -i \
        -v "${volume}:/zitadel/bootstrap" \
        busybox sh -c 'umask 077; cat > /zitadel/bootstrap/login-client.pat' \
        <<<"$pat"
}

state_var() {
    local key="$1"
    if [ -f "$STATE_FILE" ]; then
        awk -v prefix="${key}=" 'index($0, prefix) == 1 { print substr($0, length(prefix) + 1) }' "$STATE_FILE"
    fi
}

csv_to_json_array() {
    printf '%s' "$1" | tr ',' '\n' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//' | jq -R . | jq -s 'map(select(length > 0))'
}

bootstrap_password_change_required() {
    case "${DEPLOY_ENV_NAME:-${DEPLOY_ENV:-}}" in
        public|prod|staging) printf 'true' ;;
        *) printf 'false' ;;
    esac
}

# Re-apply the configured password to a user that already exists.
#
# Creating a user is the only place a password was ever set, so rotating
# FM_ADMIN_PASSWORD never reached Zitadel and the env file quietly disagreed
# with the real account. Envs that opt in (FM_ADMIN_PASSWORD_RECONCILE=true)
# get the env file treated as the source of truth on every deploy.
reconcile_user_password() {
    local user_id="$1" password="$2" label="$3"
    local body response

    if [ "${FM_ADMIN_PASSWORD_RECONCILE:-false}" != "true" ]; then
        return 0
    fi
    if [ -z "$password" ]; then
        echo "ERROR: FM_ADMIN_PASSWORD_RECONCILE=true but no password for $label" >&2
        exit 1
    fi

    echo "  Re-applying configured password to $label..."
    # --rawfile reads secrets from a pipe so they never show in the jq argv.
    body=$(jq -cn --rawfile password <(printf '%s' "$password") \
        '{newPassword:{password:$password, changeRequired:false}}')
    response=$(zitadel_api "POST" "/v2/users/${user_id}/password" \
        "$body" "$TOKEN" "$ZITADEL_URL")

    # A success body carries no error field; anything else is a real failure.
    if echo "$response" | jq -e 'has("code") or has("message")' >/dev/null 2>&1; then
        echo "ERROR: could not set password for $label" >&2
        echo "$response" >&2
        exit 1
    fi
    echo "  Password for $label now matches the env file"
}

list_internal_org_roles() {
    local user_id="$1"
    local organization_id="$2"
    local request_body response

    request_body=$(jq -cn \
        --arg organizationId "$organization_id" \
        '{pagination:{limit:500},filters:[{resource:{organizationId:$organizationId}}]}')

    response=$(zitadel_api "POST" \
        "/zitadel.internal_permission.v2.InternalPermissionService/ListAdministrators" \
        "$request_body" "$TOKEN" "$ZITADEL_URL")
    echo "$response" | jq -c \
        --arg userId "$user_id" \
        '[.administrators[]? | select(.user.id == $userId) | .roles[]?] | unique'
}

merge_internal_org_role() {
    local current_roles="$1"
    local role="$2"

    echo "$current_roles" | jq -c --arg role "$role" '. + [$role] | unique'
}

update_internal_org_roles() {
    local user_id="$1"
    local organization_id="$2"
    local roles_json="$3"

    local update_body
    update_body=$(jq -cn \
        --arg userId "$user_id" \
        --arg organizationId "$organization_id" \
        --argjson roles "$roles_json" \
        '{userId:$userId,resource:{organizationId:$organizationId},roles:$roles}')
    zitadel_api "POST" \
        "/zitadel.internal_permission.v2.InternalPermissionService/UpdateAdministrator" \
        "$update_body" "$TOKEN" "$ZITADEL_URL"
}

create_internal_org_role() {
    local user_id="$1"
    local organization_id="$2"
    local role="$3"

    local org_admin_body
    org_admin_body=$(jq -cn \
        --arg userId "$user_id" \
        --arg organizationId "$organization_id" \
        --arg role "$role" \
        '{userId:$userId,resource:{organizationId:$organizationId},roles:[$role]}')
    zitadel_api "POST" \
        "/zitadel.internal_permission.v2.InternalPermissionService/CreateAdministrator" \
        "$org_admin_body" "$TOKEN" "$ZITADEL_URL"
}

list_internal_instance_roles() {
    local user_id="$1"
    local request_body response

    request_body='{"pagination":{"limit":500},"filters":[{"resource":{"instance":true}}]}'
    response=$(zitadel_api "POST" \
        "/zitadel.internal_permission.v2.InternalPermissionService/ListAdministrators" \
        "$request_body" "$TOKEN" "$ZITADEL_URL")
    echo "$response" | jq -c \
        --arg userId "$user_id" \
        '[.administrators[]? | select(.user.id == $userId) | .roles[]?] | unique'
}

update_internal_instance_roles() {
    local user_id="$1"
    local roles_json="$2"

    local update_body
    update_body=$(jq -cn \
        --arg userId "$user_id" \
        --argjson roles "$roles_json" \
        '{userId:$userId,resource:{instance:true},roles:$roles}')
    zitadel_api "POST" \
        "/zitadel.internal_permission.v2.InternalPermissionService/UpdateAdministrator" \
        "$update_body" "$TOKEN" "$ZITADEL_URL"
}

create_internal_instance_role() {
    local user_id="$1"
    local role="$2"

    local instance_admin_body
    instance_admin_body=$(jq -cn \
        --arg userId "$user_id" \
        --arg role "$role" \
        '{userId:$userId,resource:{instance:true},roles:[$role]}')
    zitadel_api "POST" \
        "/zitadel.internal_permission.v2.InternalPermissionService/CreateAdministrator" \
        "$instance_admin_body" "$TOKEN" "$ZITADEL_URL"
}

grant_internal_org_role() {
    local user_id="$1"
    local organization_id="$2"
    local role="$3"
    local label="$4"

    if [ -z "$user_id" ] || [ -z "$organization_id" ] || [ -z "$role" ]; then
        echo "ERROR: Missing input while granting $label" >&2
        exit 1
    fi

    local org_role_response current_roles merged_roles update_response
    org_role_response=$(create_internal_org_role "$user_id" "$organization_id" "$role")
    if echo "$org_role_response" | jq -e '.creationDate' >/dev/null 2>&1; then
        echo "  $label granted"
        return
    fi

    if echo "$org_role_response" | is_zitadel_already_exists; then
        current_roles=$(list_internal_org_roles "$user_id" "$organization_id")
        merged_roles=$(merge_internal_org_role "$current_roles" "$role")
        update_response=$(update_internal_org_roles "$user_id" "$organization_id" "$merged_roles")
        if echo "$update_response" | jq -e '.changeDate' >/dev/null 2>&1; then
            echo "  $label granted"
            return
        fi

        echo "ERROR: Failed to update $label" >&2
        echo "$update_response" >&2
        exit 1
    fi

    echo "ERROR: Failed to grant $label" >&2
    echo "$org_role_response" >&2
    exit 1
}

grant_internal_instance_role() {
    local user_id="$1"
    local role="$2"
    local label="$3"

    if [ -z "$user_id" ] || [ -z "$role" ]; then
        echo "ERROR: Missing input while granting $label" >&2
        exit 1
    fi

    local role_response current_roles merged_roles update_response
    role_response=$(create_internal_instance_role "$user_id" "$role")
    if echo "$role_response" | jq -e '.creationDate' >/dev/null 2>&1; then
        echo "  $label granted"
        return
    fi

    if echo "$role_response" | is_zitadel_already_exists; then
        current_roles=$(list_internal_instance_roles "$user_id")
        merged_roles=$(merge_internal_org_role "$current_roles" "$role")
        update_response=$(update_internal_instance_roles "$user_id" "$merged_roles")
        if echo "$update_response" | jq -e '.changeDate' >/dev/null 2>&1; then
            echo "  $label granted"
            return
        fi

        echo "ERROR: Failed to update $label" >&2
        echo "$update_response" >&2
        exit 1
    fi

    echo "ERROR: Failed to grant $label" >&2
    echo "$role_response" >&2
    exit 1
}

ensure_login_client_user() {
    local user_name="login-client"
    local pat_expiry_days pat_expiry existing_user create_machine_body response

    echo ""
    echo "--- Login Client Service User: $user_name ---"

    pat_expiry_days="${ZITADEL_PAT_DEFAULT_EXPIRATION_DAYS:?ZITADEL_PAT_DEFAULT_EXPIRATION_DAYS is required}"
    pat_expiry=$(date -u -d "+${pat_expiry_days} days" +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null \
              || date -u -v"+${pat_expiry_days}d" +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null \
              || true)
    if [ -z "$pat_expiry" ]; then
        echo "ERROR: Could not compute Login Client PAT expiry timestamp." >&2
        exit 1
    fi
    PAT_BODY=$(jq -cn --arg expirationDate "$pat_expiry" '{expirationDate:$expirationDate}')

    LOGIN_CLIENT_PAT="${LOGIN_CLIENT_PAT:-$(state_var ZITADEL_LOGIN_CLIENT_TOKEN)}"
    existing_user=$(search_resource \
        "/v2/users" \
        "{\"query\":{\"limit\":1},\"queries\":[{\"userNameQuery\":{\"userName\":\"${user_name}\",\"method\":\"TEXT_QUERY_METHOD_EQUALS\"}}]}" \
        "result")

    if [ -n "$existing_user" ]; then
        LOGIN_CLIENT_USER_ID=$(echo "$existing_user" | jq -r '.userId')
        echo "  Login client user exists: $LOGIN_CLIENT_USER_ID"
    else
        echo "  Creating login client user (machine type)..."
        create_machine_body=$(jq -cn \
            --arg organizationId "$DEFAULT_ORGANIZATION_ID" \
            --arg username "$user_name" \
            '{
                organizationId: $organizationId,
                username: $username,
                machine: {
                    name: "Login Client",
                    description: "Service account for the self-hosted ZITADEL Login UI",
                    accessTokenType: "ACCESS_TOKEN_TYPE_BEARER"
                }
            }')
        response=$(zitadel_api "POST" "/v2/users/new" \
            "$create_machine_body" "$TOKEN" "$ZITADEL_URL")
        LOGIN_CLIENT_USER_ID=$(echo "$response" | jq -r '.id // empty')
        if [ -z "$LOGIN_CLIENT_USER_ID" ]; then
            echo "ERROR: Login client user creation did not return id" >&2
            echo "$response" >&2
            exit 1
        fi
        echo "  Created login client user: $LOGIN_CLIENT_USER_ID"
    fi

    grant_internal_instance_role \
        "$LOGIN_CLIENT_USER_ID" \
        "IAM_LOGIN_CLIENT" \
        "instance login-client role"

    if [ -z "$LOGIN_CLIENT_PAT" ]; then
        echo "  No saved Login Client PAT found — generating new PAT..."
        LOGIN_CLIENT_PAT=$(create_service_pat "$LOGIN_CLIENT_USER_ID")
        echo "  Login Client PAT generated"
    else
        echo "  Using saved Login Client PAT from state file"
    fi

    write_login_client_pat_file "$LOGIN_CLIENT_PAT"
    echo "  Login Client PAT written to bootstrap volume"
}

get_user_resource_owner() {
    local user_id="$1"
    local response
    response=$(zitadel_api "GET" "/v2/users/${user_id}" "" "$TOKEN" "$ZITADEL_URL")
    echo "$response" | jq -r '.user.details.resourceOwner // .details.resourceOwner // empty'
}

ensure_platform_admin_user() {
    local existing_user create_user_body user_response
    local existing_resource_owner
    local change_required
    PLATFORM_ADMIN_PASSWORD="$FM_PLATFORM_ADMIN_PASSWORD"
    change_required=$(bootstrap_password_change_required)

    echo ""
    echo "--- FM Platform Admin User: $FM_PLATFORM_ADMIN_USER ---"

    existing_user=$(search_resource \
        "/v2/users" \
        "{\"query\":{\"limit\":1},\"queries\":[{\"userNameQuery\":{\"userName\":\"${FM_PLATFORM_ADMIN_USER}\",\"method\":\"TEXT_QUERY_METHOD_EQUALS\"}}]}" \
        "result")

    if [ -n "$existing_user" ]; then
        PLATFORM_ADMIN_USER_ID=$(echo "$existing_user" | jq -r '.userId')
        echo "  Platform admin user exists: $PLATFORM_ADMIN_USER_ID"
        existing_resource_owner=$(get_user_resource_owner "$PLATFORM_ADMIN_USER_ID")
        if [ "$existing_resource_owner" != "$PLATFORM_ORGANIZATION_ID" ]; then
            echo "ERROR: Platform admin user belongs to org ${existing_resource_owner:-unknown}, expected $PLATFORM_ORGANIZATION_ID" >&2
            exit 1
        fi
        if [ "${FM_ADMIN_PASSWORD_RECONCILE:-false}" = "true" ]; then
            reconcile_user_password "$PLATFORM_ADMIN_USER_ID" \
                "$PLATFORM_ADMIN_PASSWORD" "$FM_PLATFORM_ADMIN_USER"
        else
            echo "  Existing platform admin password is not changed; env password must match Zitadel."
        fi
    else
        echo "  Creating platform admin user..."
        create_user_body=$(jq -cn \
            --arg organizationId "$PLATFORM_ORGANIZATION_ID" \
            --arg username "$FM_PLATFORM_ADMIN_USER" \
            --arg email "$FM_PLATFORM_ADMIN_EMAIL" \
            --rawfile password <(printf '%s' "$PLATFORM_ADMIN_PASSWORD") \
            --argjson changeRequired "$change_required" \
            '{
                organizationId: $organizationId,
                username: $username,
                human: {
                    profile: {givenName: "FM", familyName: "Platform Admin", displayName: "FM Platform Admin"},
                    email: {email: $email, isVerified: true},
                    password: {password: $password, changeRequired: $changeRequired}
                }
            }')
        user_response=$(zitadel_api "POST" "/v2/users/new" \
            "$create_user_body" "$TOKEN" "$ZITADEL_URL")
        PLATFORM_ADMIN_USER_ID=$(echo "$user_response" | jq -r '.id // empty')
        if [ -z "$PLATFORM_ADMIN_USER_ID" ]; then
            echo "ERROR: Platform admin user creation did not return id" >&2
            echo "$user_response" | jq 'del(.password)' >&2
            exit 1
        fi
        echo "  Created platform admin user: $PLATFORM_ADMIN_USER_ID"
    fi

    echo "  Granting ${FM_PLATFORM_ADMIN_ROLE} at instance level..."
    grant_internal_instance_role \
        "$PLATFORM_ADMIN_USER_ID" \
        "$FM_PLATFORM_ADMIN_ROLE" \
        "provider support role"

    if ! saas_runtime_permissions; then
    # Puts FM project in this user's PAT aud via the cross-org grant.
    echo "  Granting admin role on FM project (via cross-org project grant)..."
    ensure_project_authorization \
        "$PLATFORM_ADMIN_USER_ID" \
        "$PROJECT_ID" \
        "$PLATFORM_ORGANIZATION_ID" \
        "admin"
    fi

    echo "  Platform admin ready"
}

ensure_fm_admin_user() {
    local existing_user create_user_body user_response
    local change_required
    change_required=$(bootstrap_password_change_required)

    echo ""
    echo "--- FM Admin User: $TEST_USER_NAME ---"

    local TENANT_ADMIN_EMAIL
    if [ -n "${CLIENT_DOMAIN:-}" ]; then
        TENANT_ADMIN_EMAIL="admin@${CLIENT_DOMAIN}"
    else
        TENANT_ADMIN_EMAIL="$FM_ADMIN_EMAIL"
    fi

    existing_user=$(search_resource \
        "/v2/users" \
        "{\"query\":{\"limit\":1},\"queries\":[{\"userNameQuery\":{\"userName\":\"${TEST_USER_NAME}\",\"method\":\"TEXT_QUERY_METHOD_EQUALS\"}}]}" \
        "result")

    if [ -n "$existing_user" ]; then
        TEST_USER_ID=$(echo "$existing_user" | jq -r '.userId')
        echo "  FM admin user exists: $TEST_USER_ID"
        reconcile_user_password "$TEST_USER_ID" "$TEST_USER_PASSWORD" "$TEST_USER_NAME"
    else
        echo "  Creating FM admin user (CreateUser v2 — pre-verified, password-change policy applied)..."
        create_user_body=$(jq -cn \
            --arg organizationId "$ORGANIZATION_ID" \
            --arg username "$TEST_USER_NAME" \
            --arg email "$TENANT_ADMIN_EMAIL" \
            --rawfile password <(printf '%s' "$TEST_USER_PASSWORD") \
            --argjson changeRequired "$change_required" \
            '{
                organizationId: $organizationId,
                username: $username,
                human: {
                    profile: {givenName: "FM", familyName: "Admin", displayName: "FM Admin"},
                    email: {email: $email, isVerified: true},
                    password: {password: $password, changeRequired: $changeRequired}
                }
            }')
        user_response=$(zitadel_api "POST" "/v2/users/new" \
            "$create_user_body" "$TOKEN" "$ZITADEL_URL")
        TEST_USER_ID=$(echo "$user_response" | jq -r '.id // empty')
        if [ -z "$TEST_USER_ID" ]; then
            echo "ERROR: FM admin user creation did not return id" >&2
            echo "$user_response" | jq 'del(.password)' >&2
            exit 1
        fi
        echo "  Created FM admin user: $TEST_USER_ID"
    fi

    # Post-create duplicate-email guard. If a previous botched deploy left
    # a stale user with the same email, Zitadel returns "Multiple users
    # found" on the login screen and the admin can't sign in. Detect now
    # and fail loud rather than at first login.
    local email_dup_count
    email_dup_count=$(search_resource \
        "/v2/users" \
        "{\"query\":{\"limit\":10},\"queries\":[{\"emailQuery\":{\"emailAddress\":\"${TENANT_ADMIN_EMAIL}\"}}]}" \
        "result" | jq -s 'length' 2>/dev/null || echo 0)
    if [ "${email_dup_count:-1}" -gt 1 ]; then
        echo "ERROR: Multiple users found with email ${TENANT_ADMIN_EMAIL} (count=${email_dup_count})" >&2
        echo "  → login will fail with 'Multiple users found' — clean up stale users in Zitadel" >&2
        exit 1
    fi
    # No project role: rights come from the Fleet assignment the install writes
    # once Fleet runs (ensure_install_admin_assignment).
}

ensure_root_admin_user() {
    if saas_runtime_permissions; then return 0; fi
    local root_user_id root_email root_user_json existing_email email_response

    echo "  Granting root user admin role on project..."
    root_user_id=$(search_resource \
        "/v2/users" \
        "{\"query\":{\"limit\":1},\"queries\":[{\"userNameQuery\":{\"userName\":\"root\",\"method\":\"TEXT_QUERY_METHOD_STARTS_WITH\"}}]}" \
        "result" | jq -r '.userId // .id // empty')

    if [ -z "$root_user_id" ]; then
        echo "  WARNING: Could not find root user to grant admin role" >&2
        return 0
    fi

    ensure_project_authorization "$root_user_id" "$PROJECT_ID" "$ORGANIZATION_ID" "admin"
    echo "  Root user ($root_user_id) granted admin role"

    root_email="root@${ZITADEL_HOSTNAME}"
    root_user_json=$(zitadel_api "GET" "/v2/users/${root_user_id}" "" "$TOKEN" "$ZITADEL_URL")
    existing_email=$(echo "$root_user_json" | jq -r '.user.human.email.email // empty')
    if [ -z "$existing_email" ]; then
        echo "  Setting email on root user (required for Login V2)..."
        email_response=$(zitadel_api "POST" "/v2/users/${root_user_id}/email" \
            "$(jq -cn --arg email "$root_email" '{email:$email,isVerified:true}')" \
            "$TOKEN" "$ZITADEL_URL")
        if echo "$email_response" | jq -e '.details' >/dev/null 2>&1; then
            echo "  Root user email set: $root_email"
        else
            echo "  WARNING: Could not set root user email" >&2
            echo "$email_response" >&2
        fi
    else
        echo "  Root user email already set: $existing_email"
    fi
}

saas_runtime_role_keys() {
    printf '["ORG_FLEET_RUNTIME"]'
}

saas_runtime_permission_keys() {
    local artifact
    artifact="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/zitadel-role-permissions-v4.20.0.json"
    jq -ec '[.[]|select(.Role=="ORG_FLEET_RUNTIME")] | select(length==1) | .[0].Permissions |
        select(type=="array" and length>0 and all(.[]; type=="string")) |
        select(index("user.global.read")==null and index("user.membership.read")==null) | sort | unique' "$artifact"
}

assert_saas_runtime_permission_restriction() {
    local credential="$1" response expected
    local ZITADEL_ORG_HEADER="$ORGANIZATION_ID"
    expected="$(saas_runtime_permission_keys)" || return 1
    response="$(zitadel_api POST /auth/v1/permissions/zitadel/me/_search '{}' "$credential" "$ZITADEL_URL")" || return 1
    jq -e --argjson expected "$expected" '.result | select(type=="array" and all(.[]; type=="string")) | sort | unique | .==$expected' <<< "$response" >/dev/null
}

saas_runtime_permissions() {
    case "${FM_DEPLOYMENT_MODE:-oss}" in
        shared_saas|dedicated_saas) return 0 ;;
        oss)
            if [ -n "$(state_var ZITADEL_RUNTIME_PERMISSION_MODEL)" ]; then
                echo "ERROR: Tenant-scoped runtime state cannot restore instance privileges" >&2; exit 1
            fi
            return 1 ;;
        *) echo "ERROR: Invalid deployment mode for runtime identity" >&2; exit 1 ;;
    esac
}

runtime_permission_pages() {
    local path="$1" filter="$2" offset=0 total="" response rows count reported body all='[]' section collection
    section=pagination
    case "$path" in
        /zitadel.internal_permission.*) collection=administrators ;;
        */ListProjects) collection=projects ;;
        */ListProjectGrants) collection=projectGrants ;;
        */ListAuthorizations) collection=authorizations ;;
        *) section=query; collection=result ;;
    esac
    while :; do
        body="$(jq -cn --arg section "$section" --argjson offset "$offset" --argjson filter "$filter" \
            '$filter + {($section):{limit:500,offset:($offset|tostring)}}')" || return 1
        response="$(zitadel_api POST "$path" "$body" "$TOKEN" "$ZITADEL_URL")" || return 1
        rows="$(jq -ec --arg collection "$collection" 'select((has("code") or has("error"))|not) | .[$collection] // [] | select(type=="array")' <<< "$response")" || return 1
        if [ "$section" = pagination ]; then
            reported="$(jq -er '.pagination | select(type=="object" and (.appliedLimit|tostring|test("^[1-9][0-9]*$")) and (.appliedLimit|tonumber)<=500) | .totalResult // "0"' <<< "$response")" || return 1
        else
            reported="$(jq -er '.details | select(type=="object") | if .totalResult!=null then .totalResult elif (.viewTimestamp|type)=="string" then "0" else error("missing result count") end' <<< "$response")" || return 1
            if [ "$path" = /admin/v1/members/_search ]; then
                rows="$(jq -ec 'map(. + {id:.userId})' <<< "$rows")" || return 1
            fi
        fi
        [[ "$reported" =~ ^[0-9]+$ ]] && [ "${#reported}" -le 15 ] || return 1
        [ -z "$total" ] && total="$reported"
        [ "$reported" = "$total" ] || return 1
        count="$(jq length <<< "$rows")"
        [ "$count" -le 500 ] && [ $((offset + count)) -le "$total" ] || return 1
        all="$(jq -cn --argjson all "$all" --argjson rows "$rows" '$all+$rows')" || return 1
        offset=$((offset + count))
        [ "$offset" -eq "$total" ] && break
        [ "$count" -gt 0 ] || return 1
    done
    jq -ec --arg collection "$collection" '
        def valid: type=="string" and test("^[a-zA-Z0-9_-]+$");
        def resource: [.instance==true,.organization!=null,.project!=null,.projectGrant!=null]|map(select(.))|length;
        def admin: (.user.id|valid) and resource==1 and .organizationId==null and .projectId==null and .resource==null and (if .instance==true then true elif .organization!=null then (.organization.id|valid) elif .project!=null then (.project.id|valid) and (.project.organizationId|valid) else (.projectGrant.id|valid) and (.projectGrant.projectId|valid) and (.projectGrant.organizationId|valid) and (.projectGrant.grantedOrganizationId|valid) end);
        def id: if $collection=="administrators" then [.user.id,(.instance // false),(.organization.id // ""),(.project.id // ""),(.projectGrant.id // "")]|tojson elif $collection=="projects" then [.projectId,(.grantedOrganizationId // "")]|tojson elif $collection=="projectGrants" then [.projectId,.grantedOrganizationId]|tojson else .id end;
        select(all(.[]; if $collection=="administrators" then admin elif $collection=="projectGrants" then (.projectId|valid) and (.grantedOrganizationId|valid) elif $collection=="projects" then (.projectId|valid) and (.organizationId|valid) and ((.grantedOrganizationId // "")=="" or (.grantedOrganizationId|valid)) else (id|valid) end)) |
        select((map(id)|unique|length)==length)' <<< "$all"
}

runtime_instance_members() {
    local members
    members="$(runtime_permission_pages '/admin/v1/members/_search' '{}')" || return 1
    jq -ec 'select(all(.[]; (.roles|type)=="array" and all(.roles[]; type=="string"))) | map({user:{id:.id},roles:.roles})' <<< "$members"
}

runtime_operator_preflight() {
    local permitted_runtime="$1" members="$2" operator subject owner user member
    operator="$(zitadel_api GET /auth/v1/users/me '' "$TOKEN" "$ZITADEL_URL")" || return 1
    subject="$(jq -er '.user | select(.state=="USER_STATE_ACTIVE" and (.machine|type)=="object") | .id | select(type=="string" and test("^[a-zA-Z0-9_-]+$"))' <<< "$operator")" || return 1
    [ "$subject" = "$(jq -er .userId "$MACHINEKEY_PATH")" ] && [ "$subject" != "${SERVICE_USER_ID:-}" ] || return 1
    owner="$(jq -er '.user.details.resourceOwner | select(type=="string" and length>0)' <<< "$operator")" || return 1
    [ "$owner" != "$ORGANIZATION_ID" ] && { [ "$owner" = "$PLATFORM_ORGANIZATION_ID" ] || [ "$owner" = "$DEFAULT_ORGANIZATION_ID" ]; } || return 1
    jq -e --arg id "$subject" 'any(.[]; .user.id==$id and (.roles|index("IAM_OWNER"))!=null)' <<< "$members" >/dev/null || return 1
    while IFS= read -r member; do
        user="$(zitadel_api GET "/v2/users/$member" '' "$TOKEN" "$ZITADEL_URL")" || return 1
        owner="$(jq -er --arg id "$member" '.user | select((.userId // .id)==$id and (.id // $id)==$id) | .details.resourceOwner | select(type=="string" and length>0)' <<< "$user")" || return 1
        [ "$owner" != "$ORGANIZATION_ID" ] || [ "$member" = "$permitted_runtime" ] || return 1
    done < <(jq -r '.[].user.id' <<< "$members")
}

assess_saas_runtime_memberships() {
    local memberships query
    [ -n "$SERVICE_USER_ID" ] || return 0
    query="$(jq -cn --arg id "$SERVICE_USER_ID" '{filters:[{inUserIdsFilter:{ids:[$id]}}]}')" || return 1
    memberships="$(runtime_permission_pages '/zitadel.internal_permission.v2.InternalPermissionService/ListAdministrators' "$query")" || return 1
    jq -e --arg id "$SERVICE_USER_ID" --arg org "$ORGANIZATION_ID" 'all(.[]; .user.id==$id and (.roles|type)=="array" and all(.roles[]; type=="string") and ((.instance==true and .organization==null and .project==null and .projectGrant==null) or (.organization.id==$org and (.instance // false)==false and .project==null and .projectGrant==null)))' <<< "$memberships" >/dev/null
}

prepare_saas_runtime_identity() {
    local existing="$1" saved user members permitted=''
    if [ "$ZITADEL_SERVICE_KEY_FILE" = "$MACHINEKEY_PATH" ] || [ "$ZITADEL_SERVICE_KEY_FILE" -ef "$MACHINEKEY_PATH" ]; then return 1; fi
    SERVICE_USER_ID="$(jq -r '.userId // .id // empty' <<< "${existing:-null}")" || return 1
    saved="$(state_var ZITADEL_SERVICE_USER_ID)"
    [ -z "$saved" ] || [ -n "$SERVICE_USER_ID" ] || return 1
    if [ -n "$SERVICE_USER_ID" ]; then
        [[ "$SERVICE_USER_ID" =~ ^[a-zA-Z0-9_-]+$ ]] || return 1
        [ -z "$saved" ] || [ "$saved" = "$SERVICE_USER_ID" ] || return 1
        user="$(zitadel_api GET "/v2/users/$SERVICE_USER_ID" '' "$TOKEN" "$ZITADEL_URL")" || return 1
        jq -e --arg id "$SERVICE_USER_ID" --arg owner "$ORGANIZATION_ID" \
            '.user | (.userId // .id)==$id and (.id // $id)==$id and (.machine|type)=="object" and .state=="USER_STATE_ACTIVE" and .details.resourceOwner==$owner' <<< "$user" >/dev/null || return 1
        [ "$saved" != "$SERVICE_USER_ID" ] || permitted="$SERVICE_USER_ID"
    fi
    members="$(runtime_instance_members)" || return 1
    runtime_operator_preflight "$permitted" "$members" || return 1
    assess_saas_project_boundary "$permitted" "$members" || return 1
    assess_saas_runtime_memberships || return 1
}

reconcile_saas_runtime_grants() {
    local body response roles members
    local ZITADEL_ORG_HEADER="$ORGANIZATION_ID"
    roles="$(saas_runtime_role_keys)" || return 1
    body="$(jq -cn --arg id "$SERVICE_USER_ID" --arg org "$ORGANIZATION_ID" --argjson roles "$roles" '{userId:$id,resource:{organizationId:$org},roles:$roles}')"
    response="$(zitadel_api POST '/zitadel.internal_permission.v2.InternalPermissionService/CreateAdministrator' "$body" "$TOKEN" "$ZITADEL_URL")" || return 1
    if ! jq -e '.creationDate' <<< "$response" >/dev/null; then
        is_zitadel_already_exists <<< "$response" || return 1
        response="$(zitadel_api POST '/zitadel.internal_permission.v2.InternalPermissionService/UpdateAdministrator' "$body" "$TOKEN" "$ZITADEL_URL")" || return 1
        jq -e '.changeDate' <<< "$response" >/dev/null || is_zitadel_no_change <<< "$response" || return 1
    fi
    members="$(runtime_instance_members)" || return 1
    if jq -e --arg id "$SERVICE_USER_ID" 'any(.[]; .user.id==$id)' <<< "$members" >/dev/null; then
        body="$(jq -cn --arg id "$SERVICE_USER_ID" '{userId:$id,resource:{instance:true}}')"
        response="$(zitadel_api POST '/zitadel.internal_permission.v2.InternalPermissionService/DeleteAdministrator' "$body" "$TOKEN" "$ZITADEL_URL")" || return 1
        jq -e '((has("code") or has("error"))|not)' <<< "$response" >/dev/null || return 1
    fi
    assert_saas_runtime_grants
}

assert_saas_runtime_grants() {
    local members roles
    members="$(runtime_instance_members)" || return 1
    runtime_operator_preflight '' "$members" || return 1
    roles="$(runtime_permission_pages '/zitadel.internal_permission.v2.InternalPermissionService/ListAdministrators' \
        "$(jq -cn --arg org "$ORGANIZATION_ID" '{filters:[{resource:{organizationId:$org}}]}')")" || return 1
    jq -e --arg id "$SERVICE_USER_ID" --argjson expected "$(saas_runtime_role_keys)" '[.[]|select(.user.id==$id)|.roles[]]|sort == ($expected|sort)' <<< "$roles" >/dev/null || return 1
    assess_saas_runtime_memberships || return 1
}

reconcile_saas_runtime_permissions() {
    local response
    local ZITADEL_ORG_HEADER="$ORGANIZATION_ID"
    reconcile_saas_runtime_grants || return 1
    SERVICE_PAT="$(state_var ZITADEL_SERVICE_TOKEN)"
    if [ -n "$SERVICE_PAT" ]; then
        response="$(zitadel_api GET /auth/v1/users/me '' "$SERVICE_PAT" "$ZITADEL_URL")" || return 1
        if ! jq -e --arg id "$SERVICE_USER_ID" --arg org "$ORGANIZATION_ID" '.user | .id==$id and .state=="USER_STATE_ACTIVE" and (.machine|type)=="object" and .details.resourceOwner==$org' <<< "$response" >/dev/null; then
            jq -e '.code==16 or .code=="unauthenticated"' <<< "$response" >/dev/null || return 1
            SERVICE_PAT=''
        fi
    fi
    if [ -z "$SERVICE_PAT" ]; then
        SERVICE_PAT="$(create_service_pat "$SERVICE_USER_ID")" || return 1
    fi
    assert_saas_runtime_permission_restriction "$SERVICE_PAT" || return 1
    export ZITADEL_RUNTIME_PERMISSION_MODEL=tenant-runtime-v2
}

ensure_service_user() {
    local pat_expiry_days pat_expiry existing_service_user create_machine_body
    local su_response existing_user svc_key_dir svc_key_response svc_key_details
    local org_admin_body org_role_response

    SERVICE_USER_NAME="${SERVICE_USER_NAME_OVERRIDE:-${ZITADEL_PROJECT_NAME}-service}"
    echo ""
    echo "--- Service User: $SERVICE_USER_NAME ---"

    pat_expiry_days="${ZITADEL_PAT_DEFAULT_EXPIRATION_DAYS:?ZITADEL_PAT_DEFAULT_EXPIRATION_DAYS is required}"
    pat_expiry=$(date -u -d "+${pat_expiry_days} days" +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null \
              || date -u -v"+${pat_expiry_days}d" +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null \
              || true)
    if [ -z "$pat_expiry" ]; then
        echo "ERROR: Could not compute PAT expiry timestamp." >&2
        exit 1
    fi
    echo "  PAT expiry: $pat_expiry (${pat_expiry_days} days)"
    PAT_BODY=$(jq -cn --arg expirationDate "$pat_expiry" '{expirationDate:$expirationDate}')

    SERVICE_PAT=""

    existing_service_user=$(search_resource \
        "/v2/users" \
        "{\"query\":{\"limit\":1},\"queries\":[{\"userNameQuery\":{\"userName\":\"${SERVICE_USER_NAME}\",\"method\":\"TEXT_QUERY_METHOD_EQUALS\"}}]}" \
        "result")

    if saas_runtime_permissions; then
        prepare_saas_runtime_identity "$existing_service_user" || { echo "ERROR: Runtime identity operator preflight failed" >&2; return 1; }
    fi

    if [ -n "$existing_service_user" ]; then
        SERVICE_USER_ID=$(echo "$existing_service_user" | jq -r '.userId')
        echo "  Service user exists: $SERVICE_USER_ID"

        if [ -f "$STATE_FILE" ]; then
            SERVICE_PAT=$(grep -oP '^ZITADEL_SERVICE_TOKEN=\K.*' "$STATE_FILE" 2>/dev/null || true)
        fi

        if saas_runtime_permissions; then
            SERVICE_PAT=""
        elif [ -n "$SERVICE_PAT" ]; then
            echo "  Using saved PAT from state file"
        else
            echo "  No saved PAT found — generating new PAT..."
            SERVICE_PAT=$(create_service_pat "$SERVICE_USER_ID")
            echo "  PAT generated"
        fi
    else
        echo "  Creating service user (machine type)..."
        create_machine_body=$(jq -cn \
            --arg organizationId "$ORGANIZATION_ID" \
            --arg username "$SERVICE_USER_NAME" \
            '{
                organizationId: $organizationId,
                username: $username,
                machine: {
                    name: "Fleet Manager Service",
                    description: "Backend service account for Management API access",
                    accessTokenType: "ACCESS_TOKEN_TYPE_BEARER"
                }
            }')
        su_response=$(zitadel_api "POST" "/v2/users/new" \
            "$create_machine_body" "$TOKEN" "$ZITADEL_URL")
        SERVICE_USER_ID=$(echo "$su_response" | jq -r '.id // empty')
        if [ -z "$SERVICE_USER_ID" ]; then
            echo "ERROR: Service user creation did not return id" >&2
            echo "$su_response" >&2
            exit 1
        fi
        echo "  Created service user: $SERVICE_USER_ID"

        if ! saas_runtime_permissions; then
            echo "  Generating PAT..."
            SERVICE_PAT=$(create_service_pat "$SERVICE_USER_ID")
            echo "  PAT generated"
        fi
    fi

    if saas_runtime_permissions; then
        reconcile_saas_runtime_permissions || { echo "ERROR: Runtime permission reconciliation failed" >&2; return 1; }
    fi

    if saas_runtime_permissions && [ "$FM_ZITADEL_SERVICE_AUTH" = jwt-profile ] && [ -f "$ZITADEL_SERVICE_KEY_FILE" ]; then
        local installed_keys saved_key_id
        installed_keys="$(ZITADEL_ORG_HEADER="$ORGANIZATION_ID" runtime_permission_pages "/management/v1/users/$SERVICE_USER_ID/keys/_search" '{}')" || return 1
        saved_key_id="$(jq -er --arg id "$SERVICE_USER_ID" 'select(.userId==$id) | .keyId' "$ZITADEL_SERVICE_KEY_FILE")" || return 1
        if ! jq -e --arg id "$saved_key_id" 'any(.[]; .id==$id)' <<< "$installed_keys" >/dev/null; then
            rm -f "$ZITADEL_SERVICE_KEY_FILE" || return 1
        fi
    fi

    if [ "$FM_ZITADEL_SERVICE_AUTH" = "jwt-profile" ] && [ -n "$SERVICE_USER_ID" ]; then
        if [ -f "$ZITADEL_SERVICE_KEY_FILE" ]; then
            existing_user=$(jq -r '.userId // empty' \
                "$ZITADEL_SERVICE_KEY_FILE" 2>/dev/null || true)
            if [ -n "$existing_user" ] && \
               [ "$existing_user" != "$SERVICE_USER_ID" ]; then
                echo "  Service key file points at deleted user ${existing_user} (current: ${SERVICE_USER_ID}); regenerating."
                rm -f "$ZITADEL_SERVICE_KEY_FILE"
            fi
        fi
        if [ -f "$ZITADEL_SERVICE_KEY_FILE" ]; then
            echo "  Service-user key file exists: $ZITADEL_SERVICE_KEY_FILE"
        else
            echo "  Generating service-user machine key..."
            svc_key_dir="$(dirname "$ZITADEL_SERVICE_KEY_FILE")"
            mkdir -p "$svc_key_dir"
            chmod 0700 "$svc_key_dir"
            export ZITADEL_ORG_HEADER="$ORGANIZATION_ID"
            svc_key_response=$(zitadel_api "POST" \
                "/management/v1/users/${SERVICE_USER_ID}/keys" \
                '{"type":"KEY_TYPE_JSON"}' "$TOKEN" "$ZITADEL_URL")
            unset ZITADEL_ORG_HEADER
            svc_key_details=$(echo "$svc_key_response" | jq -r '.keyDetails // empty')
            if [ -z "$svc_key_details" ]; then
                echo "ERROR: machine-user key generation did not return keyDetails" >&2
                echo "$svc_key_response" >&2
                exit 1
            fi
            echo "$svc_key_details" | base64 -d > "${ZITADEL_SERVICE_KEY_FILE}.tmp"
            chmod 0600 "${ZITADEL_SERVICE_KEY_FILE}.tmp"
            mv "${ZITADEL_SERVICE_KEY_FILE}.tmp" "$ZITADEL_SERVICE_KEY_FILE"
            echo "  Saved key file: $ZITADEL_SERVICE_KEY_FILE"
        fi
    fi

    if [ -n "$SERVICE_USER_ID" ] && ! saas_runtime_permissions; then
        echo "  Granting ORG_USER_MANAGER role..."
        grant_internal_org_role \
            "$SERVICE_USER_ID" \
            "$ORGANIZATION_ID" \
            "ORG_USER_MANAGER" \
            "tenant identity-management role"
        echo "  Granting instance support-verification role..."
        grant_internal_instance_role \
            "$SERVICE_USER_ID" \
            "$FM_PLATFORM_SUPPORT_READ_ROLE" \
            "instance support-verification role"
        echo "  Granting runtime instance-management role..."
        grant_internal_instance_role \
            "$SERVICE_USER_ID" \
            "$FM_ZITADEL_SERVICE_INSTANCE_ROLE" \
            "runtime instance-management role"
    fi

    if [ -n "$SERVICE_USER_ID" ] && [ -n "$PROJECT_ID" ]; then
        echo "  Granting FM project admin role..."
        ensure_project_authorization "$SERVICE_USER_ID" "$PROJECT_ID" "$ORGANIZATION_ID" "admin"
        echo "  FM project admin granted"
    fi
}

# stdout: the operator's own permission list, or nothing. Empty means the
# Fleet Manager default (backend/src/modules/identity-access/application/utils/authn/nodeRedServicePermissions.ts).
node_red_permission_override() {
    printf '%s' "${FM_NODE_RED_PERMISSIONS:-$(state_var FM_NODE_RED_PERMISSIONS)}"
}

# Writes NODE_RED_PERMISSIONS (empty = default) into the account's metadata.
# Runs for new and existing accounts alike, so a redeploy re-applies it.
write_node_red_service_metadata() {
    local permissions_json permissions_b64 group_b64 metadata_body response
    permissions_json="$(csv_to_json_array "$NODE_RED_PERMISSIONS")"
    permissions_b64="$(printf '%s' "$permissions_json" | base64 | tr -d '\n')"
    group_b64="$(printf 'automation_service' | base64 | tr -d '\n')"
    metadata_body=$(jq -cn \
        --arg permissions "$permissions_b64" \
        --arg group "$group_b64" \
        '{metadata:[
            {key:"fleet_permissions",value:$permissions},
            {key:"fleet_group",value:$group}
        ]}')
    response=$(zitadel_api "POST" "/v2/users/${NODE_RED_SERVICE_USER_ID}/metadata" \
        "$metadata_body" "$TOKEN" "$ZITADEL_URL")
    if echo "$response" | jq -e 'has("code") or has("error")' >/dev/null 2>&1; then
        echo "ERROR: Failed to set Node-RED service metadata" >&2
        echo "$response" >&2
        exit 1
    fi
    echo "  Metadata set: ${NODE_RED_PERMISSIONS:-Fleet Manager default}"
}

ensure_node_red_service_user() {
    local enabled="${FM_NODE_RED_ADDON_ENABLED:-${FM_NODE_RED_ENABLED:-false}}"
    local existing_user create_machine_body response
    local pat_expiry_days pat_expiry

    NODE_RED_SERVICE_USER_ID="${NODE_RED_SERVICE_USER_ID:-$(state_var FM_NODE_RED_SERVICE_USER_ID)}"
    NODE_RED_SERVICE_PAT="${NODE_RED_SERVICE_PAT:-$(state_var FM_NODE_RED_SERVICE_TOKEN)}"
    NODE_RED_PROXY_SECRET="${FM_NODE_RED_PROXY_SECRET:-$(state_var FM_NODE_RED_PROXY_SECRET)}"
    NODE_RED_CREDENTIAL_SECRET="${FM_NODE_RED_CREDENTIAL_SECRET:-$(state_var FM_NODE_RED_CREDENTIAL_SECRET)}"
    NODE_RED_PERMISSIONS="$(node_red_permission_override)"

    if [ "$enabled" != "true" ]; then
        return 0
    fi

    NODE_RED_SERVICE_USER_NAME="${NODE_RED_SERVICE_USER_NAME_OVERRIDE:-fleet-nodered}"
    if [ -n "${CLIENT_ID:-}" ]; then
        NODE_RED_SERVICE_USER_NAME="${NODE_RED_SERVICE_USER_NAME_OVERRIDE:-${ZITADEL_PROJECT_NAME}-${CLIENT_ID}-nodered}"
    fi

    echo ""
    echo "--- Node-RED Service User: $NODE_RED_SERVICE_USER_NAME ---"

    if [ -z "$NODE_RED_PROXY_SECRET" ]; then
        NODE_RED_PROXY_SECRET="$(openssl rand -base64 48 | tr -d '/+=' | head -c 64)"
        echo "  Generated proxy secret"
    else
        echo "  Proxy secret exists"
    fi

    if [ -z "$NODE_RED_CREDENTIAL_SECRET" ]; then
        NODE_RED_CREDENTIAL_SECRET="$(openssl rand -base64 48 | tr -d '/+=' | head -c 64)"
        echo "  Generated credential secret"
    else
        echo "  Credential secret exists"
    fi

    pat_expiry_days="${ZITADEL_PAT_DEFAULT_EXPIRATION_DAYS:?ZITADEL_PAT_DEFAULT_EXPIRATION_DAYS is required}"
    pat_expiry=$(date -u -d "+${pat_expiry_days} days" +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null \
              || date -u -v"+${pat_expiry_days}d" +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null \
              || true)
    if [ -z "$pat_expiry" ]; then
        echo "ERROR: Could not compute Node-RED PAT expiry timestamp." >&2
        exit 1
    fi
    PAT_BODY=$(jq -cn --arg expirationDate "$pat_expiry" '{expirationDate:$expirationDate}')

    existing_user=$(search_resource \
        "/v2/users" \
        "{\"query\":{\"limit\":1},\"queries\":[{\"userNameQuery\":{\"userName\":\"${NODE_RED_SERVICE_USER_NAME}\",\"method\":\"TEXT_QUERY_METHOD_EQUALS\"}}]}" \
        "result")

    if [ -n "$existing_user" ]; then
        NODE_RED_SERVICE_USER_ID=$(echo "$existing_user" | jq -r '.userId')
        echo "  Node-RED service user exists: $NODE_RED_SERVICE_USER_ID"
        if [ -n "$NODE_RED_SERVICE_PAT" ]; then
            echo "  Using saved Node-RED PAT from state file"
        else
            echo "  No saved Node-RED PAT found — generating new PAT..."
            NODE_RED_SERVICE_PAT=$(create_service_pat "$NODE_RED_SERVICE_USER_ID")
            echo "  Node-RED PAT generated"
        fi
    else
        echo "  Creating Node-RED service user (machine type)..."
        create_machine_body=$(jq -cn \
            --arg organizationId "$ORGANIZATION_ID" \
            --arg username "$NODE_RED_SERVICE_USER_NAME" \
            '{
                organizationId: $organizationId,
                username: $username,
                machine: {
                    name: "Fleet Manager Node-RED",
                    description: "Standalone Node-RED automation runtime service account",
                    accessTokenType: "ACCESS_TOKEN_TYPE_BEARER"
                }
            }')
        response=$(zitadel_api "POST" "/v2/users/new" \
            "$create_machine_body" "$TOKEN" "$ZITADEL_URL")
        NODE_RED_SERVICE_USER_ID=$(echo "$response" | jq -r '.id // empty')
        if [ -z "$NODE_RED_SERVICE_USER_ID" ]; then
            echo "ERROR: Node-RED service user creation did not return id" >&2
            echo "$response" >&2
            exit 1
        fi
        echo "  Created Node-RED service user: $NODE_RED_SERVICE_USER_ID"

        echo "  Generating Node-RED PAT..."
        NODE_RED_SERVICE_PAT=$(create_service_pat "$NODE_RED_SERVICE_USER_ID")
        echo "  Node-RED PAT generated"
    fi

    write_node_red_service_metadata
}

ensure_grafana_service_user() {
    local enabled="${FM_GRAFANA_ADDON_ENABLED:-false}"
    local existing_user create_machine_body response metadata_body
    local permissions_json permissions_b64 group_b64
    local pat_expiry_days pat_expiry

    GRAFANA_SERVICE_USER_ID="${GRAFANA_SERVICE_USER_ID:-$(state_var FM_GRAFANA_SERVICE_USER_ID)}"
    GRAFANA_SERVICE_PAT="${GRAFANA_SERVICE_PAT:-$(state_var FM_GRAFANA_SERVICE_TOKEN)}"
    GRAFANA_PROXY_SECRET="${FM_GRAFANA_PROXY_SECRET:-$(state_var FM_GRAFANA_PROXY_SECRET)}"
    GRAFANA_PERMISSIONS="${FM_GRAFANA_PERMISSIONS:-$(state_var FM_GRAFANA_PERMISSIONS)}"
    GRAFANA_PERMISSIONS="${GRAFANA_PERMISSIONS:-grafana:read}"

    if [ "$enabled" != "true" ]; then
        return 0
    fi

    GRAFANA_SERVICE_USER_NAME="${GRAFANA_SERVICE_USER_NAME_OVERRIDE:-fleet-grafana}"
    if [ -n "${CLIENT_ID:-}" ]; then
        GRAFANA_SERVICE_USER_NAME="${GRAFANA_SERVICE_USER_NAME_OVERRIDE:-${ZITADEL_PROJECT_NAME}-${CLIENT_ID}-grafana}"
    fi

    echo ""
    echo "--- Grafana Service User: $GRAFANA_SERVICE_USER_NAME ---"

    if [ -z "$GRAFANA_PROXY_SECRET" ]; then
        GRAFANA_PROXY_SECRET="$(openssl rand -base64 48 | tr -d '/+=' | head -c 64)"
        echo "  Generated proxy secret"
    else
        echo "  Proxy secret exists"
    fi

    pat_expiry_days="${ZITADEL_PAT_DEFAULT_EXPIRATION_DAYS:?ZITADEL_PAT_DEFAULT_EXPIRATION_DAYS is required}"
    pat_expiry=$(date -u -d "+${pat_expiry_days} days" +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null \
              || date -u -v"+${pat_expiry_days}d" +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null \
              || true)
    if [ -z "$pat_expiry" ]; then
        echo "ERROR: Could not compute Grafana PAT expiry timestamp." >&2
        exit 1
    fi
    PAT_BODY=$(jq -cn --arg expirationDate "$pat_expiry" '{expirationDate:$expirationDate}')

    existing_user=$(search_resource \
        "/v2/users" \
        "{\"query\":{\"limit\":1},\"queries\":[{\"userNameQuery\":{\"userName\":\"${GRAFANA_SERVICE_USER_NAME}\",\"method\":\"TEXT_QUERY_METHOD_EQUALS\"}}]}" \
        "result")

    if [ -n "$existing_user" ]; then
        GRAFANA_SERVICE_USER_ID=$(echo "$existing_user" | jq -r '.userId')
        echo "  Grafana service user exists: $GRAFANA_SERVICE_USER_ID"
        if [ -n "$GRAFANA_SERVICE_PAT" ]; then
            echo "  Using saved Grafana PAT from state file"
        else
            echo "  No saved Grafana PAT found — generating new PAT..."
            GRAFANA_SERVICE_PAT=$(create_service_pat "$GRAFANA_SERVICE_USER_ID")
            echo "  Grafana PAT generated"
        fi
    else
        echo "  Creating Grafana service user (machine type)..."
        create_machine_body=$(jq -cn \
            --arg organizationId "$ORGANIZATION_ID" \
            --arg username "$GRAFANA_SERVICE_USER_NAME" \
            '{
                organizationId: $organizationId,
                username: $username,
                machine: {
                    name: "Fleet Manager Grafana",
                    description: "Grafana datasource service account for Fleet Manager callbacks",
                    accessTokenType: "ACCESS_TOKEN_TYPE_BEARER"
                }
            }')
        response=$(zitadel_api "POST" "/v2/users/new" \
            "$create_machine_body" "$TOKEN" "$ZITADEL_URL")
        GRAFANA_SERVICE_USER_ID=$(echo "$response" | jq -r '.id // empty')
        if [ -z "$GRAFANA_SERVICE_USER_ID" ]; then
            echo "ERROR: Grafana service user creation did not return id" >&2
            echo "$response" >&2
            exit 1
        fi
        echo "  Created Grafana service user: $GRAFANA_SERVICE_USER_ID"

        echo "  Generating Grafana PAT..."
        GRAFANA_SERVICE_PAT=$(create_service_pat "$GRAFANA_SERVICE_USER_ID")
        echo "  Grafana PAT generated"
    fi

    permissions_json="$(csv_to_json_array "$GRAFANA_PERMISSIONS")"
    permissions_b64="$(printf '%s' "$permissions_json" | base64 | tr -d '\n')"
    group_b64="$(printf 'automation_service' | base64 | tr -d '\n')"
    metadata_body=$(jq -cn \
        --arg permissions "$permissions_b64" \
        --arg group "$group_b64" \
        '{metadata:[
            {key:"fleet_permissions",value:$permissions},
            {key:"fleet_group",value:$group}
        ]}')
    response=$(zitadel_api "POST" "/v2/users/${GRAFANA_SERVICE_USER_ID}/metadata" \
        "$metadata_body" "$TOKEN" "$ZITADEL_URL")
    if echo "$response" | jq -e 'has("code") or has("error")' >/dev/null 2>&1; then
        echo "ERROR: Failed to set Grafana service metadata" >&2
        echo "$response" >&2
        exit 1
    fi
    echo "  Metadata set: $GRAFANA_PERMISSIONS"
}
