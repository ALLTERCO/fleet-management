// Exact content pins preserve shipped history without exempting future edits.
export const HISTORICAL_REMOVAL_EXCEPTIONS = [
    {
        path: 'device/em/6001_fn_append_stats.sql',
        sha256: 'd1de7384b697b587e5ca196d22df986b22d66714a453be8d1cf7da33173f2f3f',
        functions: ['device_em.fn_append_stats']
    },
    {
        path: 'device/em/6007_drop_fn_report_ranges.sql',
        sha256: 'eb4b1ce39d7c665f1746d58a8afa83efcd24f5c783f41658b764a376202ceeab',
        functions: ['device_em.fn_report_ranges']
    },
    {
        path: 'device/em/6710_drop_fn_reconcile_lifetime.sql',
        sha256: '02549a9a94077c363c4417a087c75000655e959c2622e506dd3f1eba68ee13e2',
        functions: ['device_em.fn_reconcile_lifetime']
    },
    {
        path: 'device/em/6730_drop_report_diff_fns.sql',
        sha256: '11d2f2f04888c3967b54d6c302b7f62c2f43ff1f322bd40bc9b43964e63424ce',
        functions: [
            'device_em.fn_report_mount_diff',
            'device_em.fn_report_diff'
        ]
    },
    {
        path: 'device/em/6763_drop_fn_energy_summary.sql',
        sha256: '7eaa8a7fde77ecff03b63570ee4f6c12cf76aff61361cad07de154ece5a053f6',
        functions: ['device_em.fn_energy_summary']
    }
] as const;

// Shipped before nested folders were linted; exact pins keep any edit checked.
export const HISTORICAL_INDEX_LINT_EXCEPTIONS = [
    {
        path: 'device/em/6746_stats_unique_dedup.sql',
        sha256: '39b364a814c39747b3b2d78e8cecf5d9c60ea14697e8ab09366e547426933d60',
        checks: ['concurrent-index']
    },
    {
        path: 'device/em/6767_stats_dedup_domain.sql',
        sha256: 'fbe3445bbcac5a53b040563b4aa6fb967aee5031334b1e9c7509aa5c3048e268',
        checks: ['idempotency', 'concurrent-index']
    },
    {
        path: 'device/em/6771_stats_append_only.sql',
        sha256: '04ade20db7f3462c941b6e5dba0e3f79dd6146caf1050b042ae5c3e85e6cc94a',
        checks: ['idempotency', 'concurrent-index']
    },
    {
        path: 'device/em/20032_durable_rollup_queue.sql',
        sha256: '5092bd4851c1a59d48b079f1245eb87ab85e58902ab8b803cf5721b2149d6ec2',
        checks: ['idempotency']
    },
    {
        path: 'device/em/20033_fn_sync_status.sql',
        sha256: 'b00efde6993e4871fec2469506a7cbb44d66d8e473babd41e69c80f96224e981',
        checks: ['idempotency']
    },
    {
        path: 'device/em/20035_sync_bookmark_current_state.sql',
        sha256: '1c9149e20ff537780a6ba07321dda29cd90bacbd1fa039eaf565b54ce11ead1d',
        checks: ['idempotency']
    },
    {
        path: 'device/em/20038_stats_device_ts_rollup_index.sql',
        sha256: 'e28f1176679ddeb5eb42f9808420bd5d91ba201a992456359b2480eb90e70ecb',
        checks: ['concurrent-index']
    },
    {
        path: 'device/sensor/7000_alarm_observations.sql',
        sha256: '0680ea538eda732575521c74a16ae3058fad146c45a32cddaeba10d8a7446dcc',
        checks: ['idempotency']
    }
] as const;

// Shipped before the lock-safety rule; exact pins keep any edit checked.
export const HISTORICAL_LOCK_SAFETY_EXCEPTIONS: ReadonlyArray<{
    path: string;
    sha256: string;
}> = [
    {
        path: 'device/20017_device_trust_fields.sql',
        sha256: '0c6a67083f6f6e065913074e361238b616ea12c3a9f05fec3c9ff19600c23726'
    },
    {
        path: 'device/2007_list_organization_id_fk.sql',
        sha256: '6a5e0164712f9eb2147253ae0c727f0e666e85ce1db9e50c3a044e63c4986c72'
    },
    {
        path: 'device/2009_list_kind.sql',
        sha256: '12cffb9ffaee2004a7dc6d703e88aac4853a6a23dfb9186019c237bf0b37d934'
    },
    {
        path: 'device/6576_virtual_device_binding_semantics.sql',
        sha256: '9b31f428677f2d0f5ab9ec4daa922c676e79393685e2be41b5b89c3a89f93005'
    },
    {
        path: 'device/6580_visual_asset_fks.sql',
        sha256: 'a4a62bd8b3f4bef9043649337026ad30775e542f21fa48c857267d0c2c107ed8'
    },
    {
        path: 'device/6582_virtual_metadata_image_fk.sql',
        sha256: 'd16a00165e462e43ba448ee292c42ef54b07c6be55acb00e25e5c1863ed43cea'
    },
    {
        path: 'device/6584_blu_key_event_promote.sql',
        sha256: '054bbab9515a9fe34cc6297293c4563d1736eca48866298adf497c035c9a5621'
    },
    {
        path: 'device/7000_widen_name_to_128.sql',
        sha256: 'c9d8c37fb00fceba47cddd86add42a47b719a338a6e04f47a65d7095f7afc88b'
    },
    {
        path: 'device/7020_virtual_device_profile_system_fk.sql',
        sha256: '853046b13fd3f859dec86baeb8fe74ae8a056e4a16336aeaa69b09b2c8467736'
    },
    {
        path: 'device/7036_device_list_allowed_has_org.sql',
        sha256: 'be2e6922327d7732c0f143e437519baed5995cb0d444767a9ac324d38ca50eca'
    },
    {
        path: 'device/7242_event_log_logical_device.sql',
        sha256: '8be211dbad0e0ce52096ddac715c13b1f5b9b47b1bf80f051c35230871eaf983'
    },
    {
        path: 'device/7243_virtual_metadata_logical_device.sql',
        sha256: 'b49cc3ff4f722cd1a47c76c3aeb3e6644d1d724e1d1ba73fe19261c3ff4dcd7c'
    },
    {
        path: 'device/em/2101_lifetime_counters.sql',
        sha256: 'aa11e2dbcea3c4abbded912f172f018ea1fb0fbb2ecb1dcd27b631ecab8d4557'
    },
    {
        path: 'device/em/2102_lifetime_counters.sql',
        sha256: '2a83a15777d37e4927663e8be55321f5fea5237e88ef7f173fb01bfbf3091544'
    },
    {
        path: 'fm/20094_mcp_operation_reconciliation.sql',
        sha256: '9d83393756f8019fc1bdbbc7c68cbce61dcb3742dff76b458c4f2173103c9682'
    },
    {
        path: 'fm/20099_event_journal_coverage.sql',
        sha256: 'c8026e482e37893c30fcde3b986b421a76b39ccc860556072014c91fd7145c39'
    },
    {
        path: 'fm/6930_energy_classification_resource_tags.sql',
        sha256: 'cc9d127c5b0538b18189d6c708688875ec8ef731fe68e01b5bff3f26802437ea'
    },
    {
        path: 'fm/6931_energy_preset_resource_tags.sql',
        sha256: '6010635f6196916b4f2d4b40d5116bbe25c7ff50494a60d510e404f673727158'
    },
    {
        path: 'fm/6947_energy_gas_domain.sql',
        sha256: 'ae6702d280ed6d4ea0762fa663d1d95e37a0a541d7cb97f79b21885c93431854'
    },
    {
        path: 'fm/6950_returned_volume_tag.sql',
        sha256: '2cc6f1dbf7350f36d858989b326c2e32205f4b1707bee557c605f8aaedd0d450'
    },
    {
        path: 'logging/7244_audit_log_logical_devices.sql',
        sha256: 'cb164b0405ef4b991cf948658d1d7bb86c8d8dd74baa576d2cc0b8158152eb6d'
    },
    {
        path: 'notifications/20011_alert_kind_entity_state.sql',
        sha256: 'ff90d12ea17140bd14d28148ff012ad15bf9a6f3982768ac8e9fdf3434c8a32a'
    },
    {
        path: 'notifications/20016_alert_component_kind.sql',
        sha256: '631e206fd5bc9b0ba25b919e64638355d5051bcfaea4c5981fe8ce40d92e418f'
    },
    {
        path: 'notifications/20019_alert_kind_energy_consumption.sql',
        sha256: 'ee8a9c06650fa9d42fcc27512041283b5bec806c8226c060c78f9083757f780e'
    },
    {
        path: 'notifications/20022_notification_channel_contract_cleanup.sql',
        sha256: 'd0a7f2b04ea230bd75c0df1ade01635170bbd04186d2190f838603b4b3ce021b'
    },
    {
        path: 'notifications/20029_channel_secret_timestamp_precision.sql',
        sha256: '331fab266b2963f5edde586ceb04961d0e7b8ddb3f98d34b3945977a09336c66'
    },
    {
        path: 'notifications/20032_alert_instance_open_is_one_definition.sql',
        sha256: '06535713552a82b33a4ec8fb6756abd0629ba755fea48b611d79a791cada9d6d'
    },
    {
        path: 'notifications/20036_alert_operational_history_kinds.sql',
        sha256: 'b6440a6e47ef13e42016eddb7b9a5e2854aac71a0c13cd2347bc456bb1a1e825'
    },
    {
        path: 'notifications/20041_cost_budget_threshold.sql',
        sha256: 'befa54a57ea2316bdded8d37c21fb57cd6165040172e2632280032b2e7cabd77'
    },
    {
        path: 'notifications/20042_channel_quiet_hours_all_day.sql',
        sha256: 'd7300d9d714016fd6875678fc3940e6113542f0b9f1eeeba6227d21d6a689ab4'
    },
    {
        path: 'notifications/20084_alert_kind_credential_expiring.sql',
        sha256: 'efe19fa13cefcaedfa42da1f0628c67b009a77dcbb0c1fb61421392973dd3a44'
    },
    {
        path: 'notifications/20103_alert_kind_system_health.sql',
        sha256: 'fd1b40372e5ee05db4463e626c9aefb5368aaee8e1e490afcfc0e69f099f81e3'
    },
    {
        path: 'notifications/20121_alert_external_subject.sql',
        sha256: '6bdd67526b1c60c606345e81336d76f1fe66ac7720596ec43da2b7940f120cb9'
    },
    {
        path: 'notifications/20122_alert_system_subject.sql',
        sha256: '256a451f04eecbd9cfdc20a227c8eeb740ef6773d3208017f95aef0f239da583'
    },
    {
        path: 'notifications/6200_endpoint_health_columns.sql',
        sha256: 'f3419213ec77c0dcdb247c2aeaf8a21ad46e7b7fd9b4b1509ca1c1d6c13b9554'
    },
    {
        path: 'notifications/6412_delivery_job_superseded_state.sql',
        sha256: '5b26c1c8e37838e9e7cfbea685f681b6741c1f04f0b48dabce8afdda34698288'
    },
    {
        path: 'notifications/6511_delivery_job_dead_letter_state.sql',
        sha256: '3ed9dab4c8a9343756dac9a5d8488cb96592cfada7ef532ce6f41a121a5db34c'
    },
    {
        path: 'notifications/6512_notification_digest_queue.sql',
        sha256: 'ddca32eb6f97bffae0ccf745f0bc30106acdad9dfb6835aef07e04b5aeafb235'
    },
    {
        path: 'notifications/6520_alert_instance_cleared_states_ack_comment.sql',
        sha256: '816ce0a213c272873561d18cfe4bcc0a83658c4646b9acd2aafd432efcef3278'
    },
    {
        path: 'notifications/6527_alert_kind_heartbeat.sql',
        sha256: 'b53a382719fb53fa66fbad973d125d4ec29e81d8fc7db01d74d3abbec481d58b'
    },
    {
        path: 'notifications/6528_alert_kind_delta_family.sql',
        sha256: 'a649473165faef61692c11d98bf766318af01e1a011e08321df2cc1d7f0fd101'
    },
    {
        path: 'notifications/6535_alert_kind_advanced.sql',
        sha256: 'cbdbe47f9106ab1e59b6e894acf99358ebfbff541b5bc3217db8f055937ad005'
    },
    {
        path: 'notifications/6569_alert_transitions_log_clear_and_resolve.sql',
        sha256: '0849a4cc3d5bc841c9bd0815058a7edcfea4251c0f9720d7b9afdc9b7a021cc2'
    },
    {
        path: 'notifications/6570_alert_kind_device_event.sql',
        sha256: '454ceafe8e470aec8d93db0d1fdccc5860bafe73acb282b8d406d8b90474187a'
    },
    {
        path: 'notifications/6910_integration_provider_check_sync.sql',
        sha256: 'f94e295edf25a1f99f81b98e5f131fe9a3e5cf532635ef08f9bcc9fbabe8a105'
    },
    {
        path: 'notifications/6920_widen_name_to_128.sql',
        sha256: 'fc941f9de8d2d68081283a3a7c12804424aeb9d30b22e059f8dc1f45cc507bb0'
    },
    {
        path: 'notifications/6930_alert_kind_grafana_alert.sql',
        sha256: 'a8fade230624d27947c8198b1cc622819bbb1e0699bd34c158d834b80f68fddb'
    },
    {
        path: 'notifications/6934_alert_instance_evaluation_lifecycle.sql',
        sha256: 'eacc90219e649638203cdd1fcb2b3299427e91b93e4772b1eb8966269705863e'
    },
    {
        path: 'organization/20159_gas_energy_tariff_units.sql',
        sha256: 'e1c7d8d89ff276b9284c7dc7806417272d156d4ba5ed21dcc66f0dc64abfea44'
    },
    {
        path: 'organization/6085_groups_policy_metadata_check.sql',
        sha256: '7d2b510af52fed59515712c41edc87330ebaacdd834cb9c8a2db8f5e212e32d4'
    },
    {
        path: 'organization/6090_groups_policy_audit_retention_check.sql',
        sha256: 'd4543f42e1008b8c90905d8157cb4a17135a4d10c6c3067307ff03adcfdec11a'
    },
    {
        path: 'organization/6113_authz_text_subject_ids.sql',
        sha256: 'b6b8889cec772a038194ee079eb362c7680cf1ba5d739fadb8a0c063fcfc6fd4'
    },
    {
        path: 'organization/6124_personas_tenant_check.sql',
        sha256: 'd1dc27fb86ab41e05cc499e7bf69703a37ab0df7b838637141452a0ccdd57580'
    },
    {
        path: 'organization/6156_tag_subject_script.sql',
        sha256: 'a45d3bac318fcb475feb04042b54e6457c1582141c21ebe706ea6a716a81440f'
    },
    {
        path: 'organization/6161_fn_credential_helpers_v2.sql',
        sha256: '60e4be524642878eb537354251e0857a6413b71ae39e23516d379c66b3bc939b'
    },
    {
        path: 'organization/6581_groups_image_asset_fk.sql',
        sha256: '56fc2f7d9a0238f27737d8ce0624ef3f6d7cb152406c62c05c8ac10ed3e9c0ab'
    },
    {
        path: 'organization/6582_group_kind.sql',
        sha256: '5b3a3b9d11f7a01ae51fcb8cc062d5f7f1209fb5c283cde42ac1b977c44fcbc4'
    },
    {
        path: 'organization/6900_unify_kind_catalog.sql',
        sha256: '699661c9a7f02a08dcda30833566242ce966dacfcb6952e2f4835864405cdbbd'
    },
    {
        path: 'organization/6990_report_template_kind_energy_only.sql',
        sha256: 'e7a6c4fada02b63db471c48ee91a85fbdb96b5a3cc1c716978921725baeca231'
    },
    {
        path: 'organization/7000_report_template_kind_three.sql',
        sha256: '0671b6803b3fc2ba323043e2e6707daad2a8fe5bdef0afe2b7d200aa5d2938c9'
    },
    {
        path: 'organization/7020_location_assignment_group.sql',
        sha256: '353c61e9b5ddcedcdecf9b44adf1c6ade237b7a539ad08d1bd3afb10cbed1b18'
    },
    {
        path: 'organization/7060_device_ingress_identity_scope.sql',
        sha256: '75a31ade35bb41c6143a60e52e1d03edbf9165adeb0a95a076a084ec315bd73a'
    },
    {
        path: 'organization/7090_device_catalog_kind_on_delete.sql',
        sha256: 'd525166096680abd830c4f4d771d9ee433c37c48659a7e254c54ac59d721a08b'
    },
    {
        path: 'organization/7130_tag_color_token.sql',
        sha256: '2fb55ad9df632f63d16f3ceee91740eac74e68d72981e761f6e73c4228ae81f0'
    },
    {
        path: 'organization/7140_widen_name_to_128.sql',
        sha256: 'bc3a8f01e6495ad5f81bcdf6a98ef3831636767064eb6256ae4e1689aa031e0a'
    },
    {
        path: 'organization/7180_policy_retention_int4_bound.sql',
        sha256: '048949a75a57feba3fae8bf2fea35ed530581df7526e46d7cabc3db465068ee4'
    },
    {
        path: 'organization/7222_logical_device_membership_storage.sql',
        sha256: 'd42446b4b1900812b843aeafd96dad0a0553bdd5fb82c8f2d06f2759515df918'
    },
    {
        path: 'organization/7225_tariff_logical_device.sql',
        sha256: '3c0ada3b8d0311d0e0844e05929f036a16343fba9b427b4d8385e71ec19b1052'
    },
    {
        path: 'organization/7240_durable_device_ownership.sql',
        sha256: '9ec040120154584d6528239166aac72955688a0ca1926e174ef7cf865aa1e5d0'
    },
    {
        path: 'organization/7354_tariff_assignment_hierarchy.sql',
        sha256: '42ac3b589a207e36538b59a0002e78ad0da21aefee5417f5ac58910cb1778ad9'
    },
    {
        path: 'organization/7355_tariff_assignment_scope_levels.sql',
        sha256: '5f5d83a3347e565faae54c00662cb68bd25bbc0274b83eb745557765e5b74c67'
    },
    {
        path: 'organization/7356_tariff_consumption_blocks.sql',
        sha256: '8819517e4f46e2fe43b5796abafb1cfb91e134f5130ab83c6bfbea854cde074f'
    },
    {
        path: 'organization/7358_tariff_commodity.sql',
        sha256: '3268048275d5c4597eb20deba29312eb6a4a16369be29f2b200900f038a89140'
    },
    {
        path: 'organization/7367_location_device_assignment_profile.sql',
        sha256: '2abbb42a32d1266782c2d67ae7ca2a9b825d146a33b20e3893a0c1dcbec9b1fc'
    },
    {
        path: 'ui/2102_dashboard_type_extension.sql',
        sha256: '387f413ddd7723bd184b497becd99cfd18f11b44e893394e79918ac896e70a0d'
    },
    {
        path: 'ui/6300_dashboard_scope_columns.sql',
        sha256: '07f0e58b0f5d51db4565a9bb36831a511f930758f4597a5f666215e038ce67ab'
    },
    {
        path: 'ui/6503_dashboard_item_size_check.sql',
        sha256: 'aded0401f68e1c48f3a1212bcbd7f2785e3f7f7878ba0838783ae420b1b5cd75'
    },
    {
        path: 'ui/6504_dashboard_item_kind.sql',
        sha256: '4eddd9c1547dadd24b16b2a9b0a1edd70aa7cbd5229bbfa1ba6d77b1df5f3ee8'
    },
    {
        path: 'ui/6539_dashboard_item_kind_additive.sql',
        sha256: 'c5f07cc9c2278a6703e0da9057e5d308779ccff4a1713f768db3c2905d9e7a83'
    },
    {
        path: 'ui/6551_kind_widget_and_check.sql',
        sha256: 'adaae6b7ad89fe710309047fe7b7909007ce4289417333b53648a40f2bd33ea3'
    },
    {
        path: 'ui/6559_dashboard_settings_tariff_extension.sql',
        sha256: 'a299115964b55e244cc90036babda53541af8880bb977e6af91144554ae33cfb'
    },
    {
        path: 'ui/6567_dashboard_type_map.sql',
        sha256: 'a578c494e38032e9f23154fc01abfaf4f459c298b59cb748a06caeced420ee17'
    },
    // Shipped before the SET NOT NULL, inline column constraint, UNIQUE,
    // DO-block and high-write INSERT ... SELECT rules; each comment names the rule hit.
    // inline column check/FK
    {
        path: 'device/6579_visual_asset.sql',
        sha256: 'f1d34ef47fc2a9076275873dc34dc14f8d34355a78dd0fb0a62043d2183ae89f'
    },
    // check/FK in DO block
    {
        path: 'device/7045_device_serves_logical_ids.sql',
        sha256: 'fac8010e311a38a136de5c8c5fcfe18885a022820cc99d8e062e6a273b69d3df'
    },
    // inline column check/FK
    {
        path: 'device/em/20053_em_rollup_retention_and_sync.sql',
        sha256: '63fe19daf63be4d80ab792679803e00a9a71239f11c47ba4351243e21cb25029'
    },
    // inline column check/FK
    {
        path: 'device/em/20170_em_held_rollup_exit.sql',
        sha256: '5839800f96b2df7be5ea740c316022b76182bcc8c9321fefc78640c24a969f90'
    },
    // inline column check/FK
    {
        path: 'device/sensor/7000_alarm_observations.sql',
        sha256: '0680ea538eda732575521c74a16ae3058fad146c45a32cddaeba10d8a7446dcc'
    },
    // check/FK in DO block
    {
        path: 'fm/6948_energy_axis_split.sql',
        sha256: '7e4d4bb43adc711a1cd9bbb89d467439e4ba7406967f41c212458db5521feae2'
    },
    // inline column check/FK
    {
        path: 'notifications/20008_alert_rule_template_id.sql',
        sha256: '967d52f23557444bab8aa52faea8fa33c8229b10ecc1ab511eafaf046991d8b8'
    },
    // unique constraint
    {
        path: 'notifications/2001_tokens_user_id.sql',
        sha256: 'b9d23ef3c833034f7c9f9851413189ceba41caf8cafd4c62e40e5979014824e4'
    },
    // check/FK in DO block
    {
        path: 'notifications/20072_alert_rule_template_recipe_state.sql',
        sha256: 'be2ce2897db93487e49933e36a048173855006b93a343d60df8e8b79f513b425'
    },
    // check/FK in DO block
    {
        path: 'notifications/6500_notification_channel_routing_models.sql',
        sha256: '9c49f81faa31f88e02ac72b159a92a5ce48355a5dbaa84d196cdd02bc1a212d0'
    },
    // check/FK in DO block
    {
        path: 'notifications/6517_alert_rule_delivery_mode.sql',
        sha256: '520a644abecc1c3f285130b2975e2a26ffcf39a6fd88a8d24e766a20d20f78de'
    },
    // check/FK in DO block
    {
        path: 'notifications/6518_alert_rule_runbook_url.sql',
        sha256: '7804be57cb7d44ded9421b8ac7d5ea6d3b724fb13e19cc7c072aefdc1b635e40'
    },
    // check/FK in DO block
    {
        path: 'notifications/6525_alert_rule_condition_family.sql',
        sha256: '069816980b7ad59141bb4ecafad69ab9e3b0ce638210572657acb1318be261da'
    },
    // check/FK in DO block
    {
        path: 'notifications/6531_user_prefs_vacation_min_severity.sql',
        sha256: '4bf5a6d23d102dbbdef33c4d90628ec5c0638c409f646f7b56e89b12c4752034'
    },
    // inline column check/FK
    {
        path: 'notifications/6532_alert_rule_templates_org_authored.sql',
        sha256: '77652c9e342cb819bc4a6d5aacbe0269ccacae207f7f2a44ca1bde1643dc0b5d'
    },
    // SET NOT NULL
    {
        path: 'notifications/6536_alert_fingerprint_v2_cutover_prep.sql',
        sha256: 'afbcdc062c0f90fc9458f94edbb95c923287d28ebb021489a83870121af4b152'
    },
    // check/FK in DO block
    {
        path: 'notifications/7228_alert_logical_device_refs.sql',
        sha256: 'd2f6886ea8f49c8b7d0afd41425bc9caab75b84c45c06661700bf0394f328c20'
    },
    // check/FK in DO block
    {
        path: 'organization/20071_gas_divisor_matches_unit.sql',
        sha256: 'd4e1d81f35ab76c466c79a6ac47bac7068375887004e75cf75e178fd4c3bab23'
    },
    // SET NOT NULL, check/FK in DO block
    {
        path: 'organization/6120_certificate_credential_review_fixes.sql',
        sha256: '88c3baa2eb87b774866783f34f1b064b71cd86b495240ef61d2a7d91f1e2078b'
    },
    // check/FK in DO block
    {
        path: 'organization/6870_profile_currency_units.sql',
        sha256: '64c69dd3ab80d22e3cbb4d418c8ffb78639f3e2a0419656f511c2e2a4178028a'
    },
    // inline column check/FK
    {
        path: 'organization/7080_device_ingress_enrollment_token.sql',
        sha256: 'c076931217f84afc07d3056762d698782d4e01a40c01b4b27ac142aed9741afc'
    },
    // check/FK in DO block
    {
        path: 'organization/7220_profile_brand.sql',
        sha256: '993d3f2bc14458b2e8ff78d708530cee5a54df14196ccb901fb145a09de0a3c4'
    },
    // check/FK in DO block
    {
        path: 'organization/7353_tariff_demand_contract.sql',
        sha256: '2959f7edc955bef3458b513e128e3a809845b60961f8a26d219838bf802d3539'
    },
    // check/FK in DO block
    {
        path: 'organization/7357_tariff_taxes.sql',
        sha256: 'ebd870063329aba94540251bc7e11826d6eeecf87ccf668d91a7828aa1b67d8c'
    },
    // check/FK in DO block
    {
        path: 'organization/7364_bill_actual_identity.sql',
        sha256: 'd62c20699851ccddbd3a624710c8091ea76424b9791fd8309e93d4051f424c39'
    },
    // check/FK in DO block
    {
        path: 'organization/7374_tariff_window_band.sql',
        sha256: '5e2432e4de25a13cfb06d3df7f6d0821235290432d090577e99061d13583f218'
    },
    // inline column check/FK
    {
        path: 'ui/2100_dashboard_analytics.sql',
        sha256: '0a5096d2d6a43780a1532750057c91b7a589dc7f8dd121d21bf20b378ece1400'
    },
    // SET NOT NULL
    {
        path: 'ui/6301_dashboard_organization_not_null.sql',
        sha256: '076e637b3aa9ca87aecaa29b0e80d35184761b96cef8a93b441b1eb14830c8cc'
    },
    // inline column check/FK
    {
        path: 'ui/6538_dashboard_item_action_org_id.sql',
        sha256: 'dc42fb150b9dcd78a51fc05c3b7da9745a6127577744a5d3e1339dd1714a44c6'
    },
    // inline column check/FK
    {
        path: 'ui/6540_dashboard_item_typed_columns.sql',
        sha256: 'a026258c96a4e183e2c6a63b1bc479c54704c09f058c805e2635ba3622c46f40'
    },
    // SET NOT NULL
    {
        path: 'ui/6548_fn_dashboard_item_action_org.sql',
        sha256: 'bb0c460720b92716e6d28655891dc72938e65d026e5df6f07e55585338b43b4c'
    }
];

// Shipped before the data-change rule; exact pins keep any edit checked.
export const HISTORICAL_DATA_CHANGE_EXCEPTIONS: ReadonlyArray<{
    path: string;
    sha256: string;
}> = [
    {
        path: 'device/2006_list_organization_id.sql',
        sha256: 'b43f942e321fa4f963ec199df7d3604446bdcfdd1483aa845f42a08d85ae9537'
    },
    {
        path: 'device/2007_list_organization_id_fk.sql',
        sha256: '6a5e0164712f9eb2147253ae0c727f0e666e85ce1db9e50c3a044e63c4986c72'
    },
    {
        path: 'organization/6081_groups_is_legacy.sql',
        sha256: 'd206289aa83b5c0399a8949e5094f6d320be6b53ed263fbe2a284eda52378a7a'
    },
    {
        path: 'organization/6100_location_typed_columns.sql',
        sha256: '0cfe2937f131ec02d63c5407ca519027d031a7b14d2a3c55a4f5584d2105c308'
    },
    {
        path: 'logging/6102_audit_log_organization_id.sql',
        sha256: '4849aa68e6979aaf2039cc3f038981ed395983aa64c39568bc062adf0d41aa37'
    },
    {
        path: 'ui/6301_dashboard_organization_not_null.sql',
        sha256: '076e637b3aa9ca87aecaa29b0e80d35184761b96cef8a93b441b1eb14830c8cc'
    },
    {
        path: 'ui/6503_dashboard_item_size_check.sql',
        sha256: 'aded0401f68e1c48f3a1212bcbd7f2785e3f7f7878ba0838783ae420b1b5cd75'
    },
    {
        path: 'ui/6504_dashboard_item_kind.sql',
        sha256: '4eddd9c1547dadd24b16b2a9b0a1edd70aa7cbd5229bbfa1ba6d77b1df5f3ee8'
    },
    {
        path: 'notifications/6523_alert_instance_fingerprint_v2.sql',
        sha256: '7bd7302352f518a5f8e9f7cd2a85b1ce7fb683fc944a192a527a8a7a20139438'
    },
    {
        path: 'notifications/6525_alert_rule_condition_family.sql',
        sha256: '069816980b7ad59141bb4ecafad69ab9e3b0ce638210572657acb1318be261da'
    },
    {
        path: 'ui/6538_dashboard_item_action_org_id.sql',
        sha256: 'dc42fb150b9dcd78a51fc05c3b7da9745a6127577744a5d3e1339dd1714a44c6'
    },
    {
        path: 'ui/6548_fn_dashboard_item_action_org.sql',
        sha256: 'bb0c460720b92716e6d28655891dc72938e65d026e5df6f07e55585338b43b4c'
    },
    {
        path: 'ui/6551_kind_widget_and_check.sql',
        sha256: 'adaae6b7ad89fe710309047fe7b7909007ce4289417333b53648a40f2bd33ea3'
    },
    {
        path: 'notifications/6572_alert_fingerprint_v2_cutover.sql',
        sha256: '95d724291c8379841fbae3a9b52d80fa8507567d07bf219993389092922f9f4f'
    },
    {
        path: 'device/6576_virtual_device_binding_semantics.sql',
        sha256: '9b31f428677f2d0f5ab9ec4daa922c676e79393685e2be41b5b89c3a89f93005'
    },
    {
        path: 'device/em/6779_commodity_electrical_source_add.sql',
        sha256: '47b8c37041b9570a385a56850463be8a25749e3eb3212c79669d74cdc7b41faf'
    },
    {
        path: 'device/6840_device_cost_center.sql',
        sha256: '762d88c62c1af9228a5d429a12f76ea501931d13433821ce1f5cc1827da33a56'
    },
    {
        path: 'organization/6900_unify_kind_catalog.sql',
        sha256: '699661c9a7f02a08dcda30833566242ce966dacfcb6952e2f4835864405cdbbd'
    },
    {
        path: 'fm/6948_energy_axis_split.sql',
        sha256: '7e4d4bb43adc711a1cd9bbb89d467439e4ba7406967f41c212458db5521feae2'
    },
    {
        path: 'device/7036_device_list_allowed_has_org.sql',
        sha256: 'be2e6922327d7732c0f143e437519baed5995cb0d444767a9ac324d38ca50eca'
    },
    {
        path: 'device/7045_device_serves_logical_ids.sql',
        sha256: 'fac8010e311a38a136de5c8c5fcfe18885a022820cc99d8e062e6a273b69d3df'
    },
    {
        path: 'organization/7222_logical_device_membership_storage.sql',
        sha256: 'd42446b4b1900812b843aeafd96dad0a0553bdd5fb82c8f2d06f2759515df918'
    },
    {
        path: 'organization/7225_tariff_logical_device.sql',
        sha256: '3c0ada3b8d0311d0e0844e05929f036a16343fba9b427b4d8385e71ec19b1052'
    },
    {
        path: 'notifications/7228_alert_logical_device_refs.sql',
        sha256: 'd2f6886ea8f49c8b7d0afd41425bc9caab75b84c45c06661700bf0394f328c20'
    },
    {
        path: 'organization/7240_durable_device_ownership.sql',
        sha256: '9ec040120154584d6528239166aac72955688a0ca1926e174ef7cf865aa1e5d0'
    },
    {
        path: 'device/7242_event_log_logical_device.sql',
        sha256: '8be211dbad0e0ce52096ddac715c13b1f5b9b47b1bf80f051c35230871eaf983'
    },
    {
        path: 'device/7243_virtual_metadata_logical_device.sql',
        sha256: 'b49cc3ff4f722cd1a47c76c3aeb3e6644d1d724e1d1ba73fe19261c3ff4dcd7c'
    },
    {
        path: 'logging/7244_audit_log_logical_devices.sql',
        sha256: 'cb164b0405ef4b991cf948658d1d7bb86c8d8dd74baa576d2cc0b8158152eb6d'
    },
    {
        path: 'notifications/7312_alert_entity_logical_identity.sql',
        sha256: '2a4a1901411f4b62ac56d473b158355cd38d822df0bc19c30897785c20421147'
    },
    {
        path: 'notifications/20009_message_template_from_email.sql',
        sha256: '874d669b6ca1022c71f1987bfe82305327c12e2bc83a4250ec42783a254a68db'
    },
    {
        path: 'notifications/20016_alert_component_kind.sql',
        sha256: '631e206fd5bc9b0ba25b919e64638355d5051bcfaea4c5981fe8ce40d92e418f'
    },
    {
        path: 'device/20017_device_trust_fields.sql',
        sha256: '0c6a67083f6f6e065913074e361238b616ea12c3a9f05fec3c9ff19600c23726'
    },
    {
        path: 'ui/20021_dashboard_item_grid_position.sql',
        sha256: '0076e826871c08ecc133c3c23f7e64a72d2836f142805242af483f43f6312128'
    },
    {
        path: 'notifications/20022_notification_channel_contract_cleanup.sql',
        sha256: 'd0a7f2b04ea230bd75c0df1ade01635170bbd04186d2190f838603b4b3ce021b'
    },
    {
        path: 'notifications/20032_alert_instance_open_is_one_definition.sql',
        sha256: '06535713552a82b33a4ec8fb6756abd0629ba755fea48b611d79a791cada9d6d'
    },
    {
        path: 'notifications/20039_alert_instance_source_location.sql',
        sha256: '4c9fd5c8e08c78a97b55d2cc255c3bfbd0ae0e6fdd16cf2fa0a95d24cb050430'
    },
    {
        path: 'fm/20095_job_control.sql',
        sha256: '7852764b2df3711e0c66ef43e6751118df842c1c2a6e45538e472a25b399429f'
    },
    {
        path: 'fm/20097_extended_job_control.sql',
        sha256: 'f0d0f7165dcec8616a763cd7b4a0afcfb26509f931680bd6d3284055b56a8ce5'
    },
    {
        path: 'notifications/20122_alert_system_subject.sql',
        sha256: '256a451f04eecbd9cfdc20a227c8eeb740ef6773d3208017f95aef0f239da583'
    }
];
