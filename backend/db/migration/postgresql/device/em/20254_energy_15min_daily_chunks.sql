--------------UP
-- Daily chunks so the 7-day compression policy reaches each day a week after it
-- ends; 30-day chunks kept up to 37 days uncompressed. Applies to new chunks only.
SET search_path TO device_em, public;

SELECT set_chunk_time_interval('device_em.energy_15min', INTERVAL '1 day');
--------------DOWN
SET search_path TO device_em, public;

SELECT set_chunk_time_interval('device_em.energy_15min', INTERVAL '30 days');
