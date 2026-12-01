export type shelly_event_t =
    | 'config_changed'
    | 'component_added'
    | 'component_removed'
    | 'device_discovered' // bthome discovery result
    // bthome discovery finished
    | 'discovery_done'
    | 'scan_complete' // dali bus scan finished
    // dali ping finished
    | 'ping_complete'
    | 'single_push'
    | 'double_push'
    | 'triple_push'
    | 'long_push'
    | 'long_double_push'
    | 'long_triple_push'
    | 'rotate_left'
    | 'rotate_right'
    | 'hold_press' // BLU Wall EU/US 4-button devices, fw 1.0.23+
    // presence sensor live tracking object detected
    | 'track'
    | 'no_track' // presence sensor live tracking: no objects
    // forwarded only: NotifyStatus also carries zone readings
    | 'presence'
    | 'counter'
    | 'ota_begin' // firmware update started
    // firmware update progress (has progress_percent)
    | 'ota_progress'
    | 'ota_success' // firmware update completed, device will reboot
    // firmware update failed
    | 'ota_error'
    | 'sleep' // battery device about to sleep; ts marker for read paths
    // camera: image/video finalized on device
    | 'media_ready'
    | 'upload_complete' // camera: media uploaded to cloud
    // camera: media upload to cloud failed
    | 'upload_failed'
    | 'data';

export type t_intermid_1 = {
    p_ts: number[];
    p_id: number[];
    p_field: string[];
    p_field_group: string[];
    p_value: number[];
    p_prev_value: number[];
};
