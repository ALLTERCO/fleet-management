## Authorization and permissions

![How access is granted: persona plus assignment plus scope becomes effective permissions, enforced on every call](diagrams/authorization.svg)

Every operation declares the permission it needs, and the server enforces it
before the call runs. A signed-in caller who lacks the permission gets
`PermissionDenied` (403 over HTTP); a caller with no identity gets `Unauthorized`
(401).

### Finding what an operation requires

Each operation carries an `x-fm-permission` field in this reference (and in the
OpenAPI spec), with up to three keys:
- `component`: the resource area, e.g. `devices`.
- `operation`: one of `create`, `read`, `update`, `delete`, `execute`.
- `note`: a label for special cases, e.g. `authenticated` or `public`.

For example, reading a device advertises `{ component: "devices", operation:
"read" }`. Operations marked `{ note: "public" }` need no permission. Every
namespace also answers a `Describe` call that lists its methods and their
permissions.

### How access is granted

Permissions follow an IAM-style model:
- A **persona** is a reusable bundle of allow/deny statements: actions,
  resource types, and optional conditions. Think of it as a policy.
- An **assignment** attaches a persona to a user or user group, optionally
  narrowed by a **scope**.

Your permissions are your assignments, direct or through a group, inherited
up the group tree. Signing in gives no permissions by itself, and a role in
the identity provider gives none, with one exception: a platform administrator
(provider support) is admitted with full tenant rights unless a Deny applies.
That access is recorded in the audit log and shown there as "Support". A Deny
removes only what it names. With no assignment you can sign in but see
nothing.

There are eight built-in system personas: `admin`, `manager`, `editor`,
`installer`, `operator`, `automation_admin`, `auditor`, and `viewer`. A
deployment can define its own tenant personas on top of these.

### Scope

An assignment can be limited to a subset of the fleet: all, or specific
`device_ids`, `location_ids`, `device_group_ids`, `device_tags`,
`dashboard_ids`, `plugin_keys`, `waiting_room_ids`, `configuration_keys`,
`report_ids`, `organization_ids`, `alert_ids`, `notification_ids`,
`integration_keys`, or `automation_ids`. An explicit `Deny` wins over an
`Allow` for the actions it names. An org-wide (`all`) grant of the `admin` or `manager` persona needs a
reason. When the subject is a service user, it also needs an expiry.

### Scoped tokens

A scoped token carries a permission boundary that can only *narrow* what its
owner may do: it can never grant more. The token also keeps every `Deny` its
owner has, on any scope: the boundary never removes or edits a `Deny`. If the
boundary leaves no `Allow`, the token has no access. A token can therefore be
weaker than its owner, never stronger. See [Authentication](#authentication)
for creating and using tokens.
