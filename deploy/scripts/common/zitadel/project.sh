# shellcheck shell=bash
# shellcheck disable=SC2153  # TOKEN, PROJECT_NAME, ZITADEL_URL set in bootstrap-zitadel.sh
search_resource() {
    local path="$1"
    local body="$2"
    local result_key="$3"

    local response
    response=$(zitadel_api "POST" "$path" "$body" "$TOKEN" "$ZITADEL_URL")

    # Extract first result from the result array
    echo "$response" | jq -r "(.${result_key} // []) | .[0] // empty"
}

search_project_by_name_in_org() {
    local name="$1"
    local organization_id="$2"
    local body response
    body=$(jq -cn --arg name "$name" \
        '{pagination:{limit:1000},filters:[{projectNameFilter:{projectName:$name,method:"TEXT_FILTER_METHOD_EQUALS"}}]}')
    response=$(zitadel_api "POST" "/zitadel.project.v2.ProjectService/ListProjects" \
        "$body" "$TOKEN" "$ZITADEL_URL")
    echo "$response" | jq -r \
        --arg organizationId "$organization_id" \
        '(.projects // []) | map(select(.organizationId == $organizationId)) | .[0] // empty'
}

find_named_organization_id() {
    local org_name="$1"

    if [ -z "$org_name" ]; then
        echo "ERROR: organization name is required" >&2
        return 1
    fi
    local body response org_id
    body=$(jq -cn --arg name "$org_name" \
        '{query:{limit:1},queries:[{nameQuery:{name:$name,method:"TEXT_QUERY_METHOD_EQUALS"}}]}')
    response=$(zitadel_api "POST" "/v2/organizations/_search" "$body" "$TOKEN" "$ZITADEL_URL")
    org_id=$(echo "$response" | jq -r '(.result // []) | .[0].id // empty')
    echo "$org_id"
}

find_named_organization_id_case_insensitive() {
    local org_name="$1"

    if [ -z "$org_name" ]; then
        echo "ERROR: organization name is required" >&2
        return 1
    fi
    local body response org_id
    body='{"query":{"limit":1000}}'
    response=$(zitadel_api "POST" "/v2/organizations/_search" "$body" "$TOKEN" "$ZITADEL_URL")
    org_id=$(echo "$response" | jq -r \
        --arg name_lc "$(printf '%s' "$org_name" | tr '[:upper:]' '[:lower:]')" \
        '(.result // []) | map(select((.name // "" | ascii_downcase) == $name_lc)) | .[0].id // empty')
    echo "$org_id"
}

# Resolve or create a named org.
resolve_named_organization_id() {
    local org_name="$1"
    local stable_prefix="${2:-fm}"
    local org_id

    org_id=$(find_named_organization_id "$org_name")
    if [ -n "$org_id" ]; then
        echo "$org_id"
        return
    fi
    echo "  Creating organization: $org_name..." >&2
    local create_body
    if [ -n "${CLIENT_ID:-}" ]; then
        local stable_id
        stable_id=$(printf '%s-%s' "$stable_prefix" "$CLIENT_ID" | tr '[:upper:]' '[:lower:]' \
            | tr -c 'a-z0-9-' '-' | sed -E 's/-+/-/g; s/-+$//' | head -c 64)
        create_body=$(jq -cn --arg name "$org_name" --arg id "$stable_id" \
            '{name:$name, organizationId:$id}')
    else
        create_body=$(jq -cn --arg name "$org_name" '{name:$name}')
    fi
    response=$(zitadel_api "POST" "/v2/organizations" \
        "$create_body" "$TOKEN" "$ZITADEL_URL")
    org_id=$(echo "$response" | jq -r '.organizationId // empty')
    if [ -z "$org_id" ]; then
        echo "ERROR: Failed to create organization '$org_name'" >&2
        echo "$response" >&2
        return 1
    fi
    echo "  Organization created: $org_id" >&2
    echo "$org_id"
}

resolve_default_organization_id() {
    local org_id
    org_id=$(find_named_organization_id "$ZITADEL_DEFAULT_ORG_NAME")
    if [ -z "$org_id" ]; then
        org_id=$(find_named_organization_id_case_insensitive "$ZITADEL_DEFAULT_ORG_NAME")
    fi
    if [ -z "$org_id" ]; then
        echo "ERROR: Could not resolve default Zitadel organization '$ZITADEL_DEFAULT_ORG_NAME'" >&2
        return 1
    fi
    echo "$org_id"
}

resolve_tenant_organization_id() {
    resolve_named_organization_id "$FM_CLIENT_ORG_NAME" "fm-tenant"
}

resolve_platform_organization_id() {
    resolve_named_organization_id "$FM_PLATFORM_ORG_NAME" "fm-platform"
}

ensure_project() {
    local existing_project create_response project_update_response

    echo ""
    echo "--- Project: $PROJECT_NAME ---"

    DEFAULT_ORGANIZATION_ID=$(resolve_default_organization_id)
    if [ -z "$DEFAULT_ORGANIZATION_ID" ]; then
        exit 1
    fi

    ORGANIZATION_ID=$(resolve_tenant_organization_id)
    if [ -z "$ORGANIZATION_ID" ]; then
        echo "ERROR: Could not resolve tenant organization for project creation" >&2
        exit 1
    fi

    PLATFORM_ORGANIZATION_ID=$(resolve_platform_organization_id)
    if [ -z "$PLATFORM_ORGANIZATION_ID" ]; then
        echo "ERROR: Could not resolve platform organization for provider support authority" >&2
        exit 1
    fi

    existing_project=$(search_project_by_name_in_org "$PROJECT_NAME" "$ORGANIZATION_ID")

    if [ -n "$existing_project" ]; then
        PROJECT_ID=$(echo "$existing_project" | jq -r '.projectId // empty')
        if [ -z "$PROJECT_ID" ]; then
            echo "ERROR: Existing project lookup did not return projectId" >&2
            echo "$existing_project" >&2
            exit 1
        fi
        echo "  Project exists: $PROJECT_ID (org: $ORGANIZATION_ID)"
    else
        echo "  Creating project..."
        create_response=$(zitadel_api "POST" "/zitadel.project.v2.ProjectService/CreateProject" \
            "$(jq -cn --arg organizationId "$ORGANIZATION_ID" --arg name "$PROJECT_NAME" \
                '{organizationId:$organizationId,name:$name,projectRoleAssertion:true,authorizationRequired:false,projectAccessRequired:true,privateLabelingSetting:"PRIVATE_LABELING_SETTING_ALLOW_LOGIN_USER_RESOURCE_OWNER_POLICY"}')" \
            "$TOKEN" "$ZITADEL_URL")
        PROJECT_ID=$(echo "$create_response" | jq -r '.projectId // empty')
        if [ -z "$PROJECT_ID" ]; then
            echo "ERROR: Project creation did not return projectId" >&2
            echo "$create_response" >&2
            exit 1
        fi
        echo "  Created project: $PROJECT_ID (org: $ORGANIZATION_ID)"
    fi

    if saas_runtime_permissions; then
        local runtime_candidate
        SERVICE_USER_NAME="${SERVICE_USER_NAME_OVERRIDE:-${ZITADEL_PROJECT_NAME}-service}"
        runtime_candidate="$(search_resource /v2/users "$(jq -cn --arg name "$SERVICE_USER_NAME" '{query:{limit:1},queries:[{userNameQuery:{userName:$name,method:"TEXT_QUERY_METHOD_EQUALS"}}]}')" result)" || return 1
        prepare_saas_runtime_identity "$runtime_candidate" || { echo "ERROR: SaaS identity boundary requires operator remediation" >&2; return 1; }
    fi
    echo "  Updating project settings (Fleet Manager owns authorization)..."
    project_update_response=$(zitadel_api "POST" "/zitadel.project.v2.ProjectService/UpdateProject" \
        "$(jq -cn --arg projectId "$PROJECT_ID" --arg name "$PROJECT_NAME" \
            '{projectId:$projectId,name:$name,projectRoleAssertion:true,authorizationRequired:false,projectAccessRequired:true,privateLabelingSetting:"PRIVATE_LABELING_SETTING_ALLOW_LOGIN_USER_RESOURCE_OWNER_POLICY"}')" \
        "$TOKEN" "$ZITADEL_URL")
    if ! echo "$project_update_response" | jq -e '.changeDate' >/dev/null 2>&1 && \
       ! echo "$project_update_response" | is_zitadel_no_change; then
        echo "ERROR: Failed to update project settings" >&2
        echo "$project_update_response" >&2
        exit 1
    fi
}

# Cross-org grant so platform-org PATs carry the FM project in aud.
ensure_platform_project_grant() {
    if saas_runtime_permissions; then return 0; fi
    local response

    if [ "$ORGANIZATION_ID" = "$PLATFORM_ORGANIZATION_ID" ]; then
        return 0
    fi

    echo ""
    echo "--- Cross-org Project Grant: FM project -> platform org ---"

    response=$(zitadel_api "POST" \
        "/zitadel.project.v2.ProjectService/CreateProjectGrant" \
        "$(jq -cn --arg projectId "$PROJECT_ID" \
            --arg grantedOrgId "$PLATFORM_ORGANIZATION_ID" \
            '{projectId:$projectId,grantedOrganizationId:$grantedOrgId,roleKeys:["admin"]}')" \
        "$TOKEN" "$ZITADEL_URL")
    # V2 returns {creationDate, details}; V1 returned {grantId}.
    if echo "$response" | jq -e 'has("creationDate") or has("details") or has("grantId")' >/dev/null 2>&1; then
        echo "  Created project grant"
    elif echo "$response" | jq -e '.code == "already_exists"' >/dev/null 2>&1; then
        echo "  Project grant already exists (idempotent)"
    else
        echo "ERROR: Failed to create cross-org project grant" >&2
        echo "$response" >&2
        exit 1
    fi
}


assess_saas_admin_owners() {
    local input="$1" trusted="$2" member user owner id roles
    while IFS= read -r member; do
        id="$(jq -er '.user.id' <<< "$member")" || return 1
        roles="$(jq -ec '.roles | select(type=="array" and all(.[]; type=="string"))' <<< "$member")" || return 1
        if jq -e 'all(.[]; .=="ORG_FLEET_RUNTIME" or .=="ORG_SETTINGS_MANAGER")' <<< "$roles" >/dev/null; then continue; fi
        user="$(zitadel_api GET "/v2/users/$id" '' "$TOKEN" "$ZITADEL_URL")" || return 1
        owner="$(jq -er --arg id "$id" '.user | select((.userId // .id)==$id and (.id // $id)==$id) | .details.resourceOwner | select(type=="string" and length>0)' <<< "$user")" || return 1
        { [ "$owner" = "$DEFAULT_ORGANIZATION_ID" ] || [ "$owner" = "$PLATFORM_ORGANIZATION_ID" ]; } &&
            jq -e --arg id "$id" 'any(.[]; .user.id==$id and (.roles|index("IAM_OWNER"))!=null)' <<< "$trusted" >/dev/null || return 1
    done < <(jq -c '.[]' <<< "$input")
}

assess_saas_project_boundary() {
    local permitted="$1" trusted="$2" projects grants admins authorizations iam_orgs id member user owner grant scope
    [[ "$PROJECT_ID" =~ ^[a-zA-Z0-9_-]+$ ]] || return 1
    iam_orgs="$(jq -cn --arg root "$DEFAULT_ORGANIZATION_ID" --arg platform "$PLATFORM_ORGANIZATION_ID" '[$root,$platform]|unique')" || return 1
    for member in $(jq -r --arg permitted "$permitted" '.[].user.id|select(.!=$permitted)' <<< "$trusted"); do
        user="$(zitadel_api GET "/v2/users/$member" '' "$TOKEN" "$ZITADEL_URL")" || return 1
        owner="$(jq -er '.user.details.resourceOwner | select(type=="string" and length>0)' <<< "$user")" || return 1
        iam_orgs="$(jq -cn --argjson orgs "$iam_orgs" --arg owner "$owner" '$orgs+[$owner]|unique')" || return 1
    done
    projects="$(runtime_permission_pages '/zitadel.project.v2.ProjectService/ListProjects' '{}')" || return 1
    projects="$(jq -ec --arg org "$ORGANIZATION_ID" '[.[]|select(.organizationId==$org and (.grantedOrganizationId // "")=="")]' <<< "$projects")" || return 1
    jq -e --arg id "$PROJECT_ID" 'any(.[]; .projectId==$id) and all(.[]; .projectAccessRequired==true)' <<< "$projects" >/dev/null || return 1
    grants="$(runtime_permission_pages '/zitadel.project.v2.ProjectService/ListProjectGrants' '{}')" || return 1
    grants="$(jq -ec --arg org "$ORGANIZATION_ID" 'select(all(.[]; (.organizationId|type)=="string" and (.organizationId|length)>0)) | [.[]|select(.organizationId==$org)]' <<< "$grants")" || return 1
    jq -e --argjson orgs "$iam_orgs" --arg root "$DEFAULT_ORGANIZATION_ID" --arg platform "$PLATFORM_ORGANIZATION_ID" 'all(.[]; .grantedOrganizationId as $org | $org!=$root and $org!=$platform and ($orgs|index($org))==null)' <<< "$grants" >/dev/null || return 1
    admins="$(runtime_permission_pages '/zitadel.internal_permission.v2.InternalPermissionService/ListAdministrators' "$(jq -cn --arg org "$ORGANIZATION_ID" '{filters:[{resource:{organizationId:$org}}]}')")" || return 1
    admins="$(jq -ec --arg permitted "$permitted" 'map(select(.user.id!=$permitted))' <<< "$admins")" || return 1
    assess_saas_admin_owners "$admins" "$trusted" || return 1
    while IFS= read -r id; do
        scope="$(jq -cn --arg id "$id" '{filters:[{resource:{projectId:$id}}]}')" || return 1
        admins="$(runtime_permission_pages '/zitadel.internal_permission.v2.InternalPermissionService/ListAdministrators' "$scope")" || return 1
        assess_saas_admin_owners "$admins" "$trusted" || return 1
    done < <(jq -r '.[].projectId' <<< "$projects")
    while IFS= read -r grant; do
        scope="$(jq -cn --argjson grant "$grant" '{filters:[{resource:{projectGrant:{projectId:$grant.projectId,organizationId:$grant.grantedOrganizationId}}}]}')" || return 1
        admins="$(runtime_permission_pages '/zitadel.internal_permission.v2.InternalPermissionService/ListAdministrators' "$scope")" || return 1
        assess_saas_admin_owners "$admins" "$trusted" || return 1
    done < <(jq -c '.[]' <<< "$grants")
    authorizations="$(runtime_permission_pages '/zitadel.authorization.v2.AuthorizationService/ListAuthorizations' '{}')" || return 1
    authorizations="$(jq -ec --argjson projects "$projects" 'select(all(.[]; (.project.id|type)=="string" and (.user.id|type)=="string" and (.user.id|test("^[a-zA-Z0-9_-]+$")))) | [.[]|select(.project.id as $id | any($projects[]; .projectId==$id))|.user.id] | unique' <<< "$authorizations")" || return 1
    while IFS= read -r id; do
        user="$(zitadel_api GET "/v2/users/$id" '' "$TOKEN" "$ZITADEL_URL")" || return 1
        owner="$(jq -er --arg id "$id" '.user | select((.userId // .id)==$id and (.id // $id)==$id) | .details.resourceOwner | select(type=="string" and length>0)' <<< "$user")" || return 1
        jq -e --arg owner "$owner" --argjson orgs "$iam_orgs" '($orgs|index($owner))==null' <<< '{}' >/dev/null || return 1
    done < <(jq -r '.[]' <<< "$authorizations")
    if [ -n "$(state_var ZITADEL_CLIENT_FRONTEND_CLIENT_ID)" ] && [ "$(state_var ZITADEL_RUNTIME_PERMISSION_MODEL)" != tenant-runtime-v2 ]; then
        echo "ERROR: Legacy tenant admission scope provenance requires verified operator migration before identity completion" >&2
        return 1
    fi
}
