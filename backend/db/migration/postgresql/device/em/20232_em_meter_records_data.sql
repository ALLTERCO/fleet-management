-- One-time data steps for 20231, safe to repeat: the stored channel period, the close cursor, plain missing time.
-- Decision record: em-ingest-close-in-write-call (maintainers, accepted 2026-10-18).
--------------UP
SET search_path TO device_em, public;

-- Seeded once from raw, as the lookup it replaces.
UPDATE device_em.sync s
   SET period = p.sample_period, period_at = p.ts
  FROM device_em.sync k
 CROSS JOIN LATERAL (
     SELECT st.sample_period, st.ts
       FROM device_em.stats st
      WHERE st.device = k.device
        AND st.channel = k.channel
        AND st.tag = 'total_act_energy'
        AND st.source = 'em_sync'
        AND st.sample_period IS NOT NULL
      ORDER BY st.ts DESC
      LIMIT 1
 ) p
 WHERE s.device = k.device AND s.channel = k.channel
   AND s.period IS NULL;

-- The rollup built every block before now except the keys still queued, so the cursor starts at the oldest queued one.
UPDATE device_em.sync s
   SET closed_to = LEAST(
           (SELECT min(r.bucket) FROM device_em.rollup_dirty r
             WHERE r.device = s.device AND r.channel = s.channel
               AND r.blocked_at IS NULL AND r.abandoned_at IS NULL),
           time_bucket(INTERVAL '15 min', now()))
 WHERE s.closed_to IS NULL;

-- Old open ranges once marked beyond retention are plain missing time, asked for while the meter holds it.
UPDATE device_em.em_incomplete_range
   SET reason = NULL
 WHERE kind = 'missing_records' AND resolved_at IS NULL AND reason = 'beyond_retention';

--------------DOWN
-- The columns go with 20231's DOWN; cleared reasons stay cleared.
SELECT 1;
