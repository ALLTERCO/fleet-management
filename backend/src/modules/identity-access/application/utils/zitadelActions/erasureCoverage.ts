// Which person columns user.removed erases, which are exempt and why, and which
// are known gaps still to be decided. The drift guard test scans the schema
// against these lists, so a new column cannot be forgotten.

export const ERASED_USER_COLUMNS: readonly string[] = [
    'logging.audit_export_tickets.user_id',
    'logging.audit_exports.owner_id',
    'logging.audit_log.actor_user_id',
    'notifications.alert_annotations.author_user_id',
    'notifications.alert_instances.acknowledged_by_user_id',
    'notifications.alert_instances.resolved_by_user_id',
    'notifications.alert_instances.silenced_by_user_id',
    'notifications.alert_rule_templates.author_user_id',
    'notifications.alert_rules.owner_user_id',
    'notifications.alert_transitions.actor_user_id',
    'notifications.destination_group_members.member_id',
    'notifications.inbox_items.user_id',
    'notifications.notification_digest_items.user_id',
    'notifications.push_tokens.user_id',
    'notifications.tokens.user_id',
    'notifications.user_notification_preferences.user_id',
    'organization.assignments.created_by',
    'organization.authz_audit.actor_id',
    'organization.fm_scoped_pats.created_by',
    'organization.fm_scoped_pats.user_id',
    'organization.pat_revoke_schedule.user_id',
    'organization.scoped_token.issued_by',
    'organization.service_user_token_meta.user_id',
    'organization.tenant_admin_removal.user_id',
    'organization.user_group_memberships.added_by',
    'organization.user_group_memberships.user_id',
    'ui.dashboard.owner_user_id',
    'ui.dashboard_activity_log.actor_user_id',
    'ui.dashboard_order_user.user_id',
    'ui.dashboard_pin.user_id'
];

// Files user.removed deletes. The flat `<username>.png` goes only when no other user holds the name.
export const ERASED_USER_FILES: readonly string[] = [
    'uploads/profilePics/<userId>.png'
];

export const EXEMPT_USER_COLUMNS: Readonly<Record<string, string>> = {
    'device.connection_epoch.owner_id':
        'The Fleet process that holds the device socket, not a person.',
    'notifications.alert_rules.group_by':
        'Names the label an alert groups by; it holds no person.',
    'organization.certificates.superseded_by':
        'Points at the replacing certificate, not a person.',
    'organization.zitadel_action_inbox.user_id':
        'The erasure job itself; the row is removed by the inbox retention after the job is done.'
};

// Columns whose table user.removed does not touch yet. Each needs a decision:
// erase or anonymize it, or move it to the exempt list with a reason. Not read
// column by column; the list only records that the erasure skips them.
export const PENDING_USER_COLUMNS: readonly string[] = [
    'device.blu_key_event.actor_id',
    'device.hardware_replacement_audit.confirmed_by',
    'device.virtual_device_binding.created_by',
    'device.virtual_device_binding.retired_by',
    'device.virtual_device_binding_event.actor_id',
    'device.visual_asset.uploaded_by',
    'fm.baseline_exclusion.created_by',
    'fm.energy_classification.declared_by',
    'fm.energy_preset.created_by',
    'fm.event_journal.user_id',
    'fm.event_journal_device_debug.set_by',
    'fm.ir_library.created_by',
    'fm.logical_meter_meaning_history.changed_by',
    'fm.logical_meter_meaning_review.applied_by',
    'fm.logical_meter_meaning_review.requested_by',
    'fm.mcp_operation.principal_user_id',
    'fm.scoped_automation.owner_user_id',
    'notifications.maintenance_windows.created_by',
    'organization.backup_jobs.created_by',
    'organization.certificate_device_groups.created_by',
    'organization.certificate_jobs.created_by',
    'organization.certificates.created_by',
    'organization.credential_jobs.created_by',
    'organization.credential_pushes.requested_by',
    'organization.credential_reveal_audit.actor_id',
    'organization.deletion_operation.requested_by',
    'organization.deletion_owner.assigned_by',
    'organization.deletion_request.cancelled_by',
    'organization.deletion_request.requested_by',
    'organization.deletion_request_event.actor_id',
    'organization.export_job.requested_by',
    'organization.device_credentials.rotated_by',
    'organization.device_ingress_enrollment_token.created_by',
    'organization.device_ingress_rejection.resolved_by',
    'organization.device_ingress_rotation_job.created_by',
    'organization.firmware_jobs.created_by',
    'organization.group_type_policy.updated_by',
    'organization.italia_pool_register_entry.accepted_by',
    'organization.pending_admission.created_by',
    'organization.report_templates.created_by',
    'organization.scoped_token.consumed_by',
    'organization.service_user_token_fence.user_id',
    'organization.system_runtime_config.updated_by',
    'user.list_permissions_rewrite_log.user_id'
];
