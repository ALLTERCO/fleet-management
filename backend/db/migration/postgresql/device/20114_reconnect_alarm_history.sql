--------------UP
SET search_path TO public;
SET LOCAL timescaledb.max_tuples_decompressed_per_dml_transaction TO '0';

-- Keep reported native alarm observations after the troubleshooting journal expires.
INSERT INTO device_sensor.events (ts, device, source, kind, channel, state, observation)
SELECT reported.ts, reported.device, 'builtin', reported.kind, 0, reported.state, 'reconnect'
FROM (
    SELECT DISTINCT e.ts, e.device_id AS device,
           split_part(e.component, ':', 1) AS kind,
           CASE WHEN e.next = 'true'::JSONB THEN 1 ELSE 0 END AS state
      FROM device.event_log e
      JOIN device.list d ON d.id = e.device_id
       AND d.external_id = e.shelly_id
       AND d.organization_id = e.organization_id
       AND d.kind = 'physical'
     WHERE e.source = 'reconnect'
       AND e.kind = 'state_change'
       AND e.component IN ('flood:0', 'smoke:0')
       AND e.field = 'alarm'
       AND jsonb_typeof(e.next) = 'boolean'
) reported
WHERE NOT EXISTS (
    SELECT 1 FROM device_sensor.events saved
     WHERE saved.ts = reported.ts
       AND saved.device = reported.device
       AND saved.source = 'builtin'
       AND saved.kind = reported.kind
       AND saved.channel = 0
       AND saved.state = reported.state
       AND saved.observation = 'reconnect'
);

--------------DOWN
-- Preserve recovered history when the application rolls back.
SET search_path TO public;
