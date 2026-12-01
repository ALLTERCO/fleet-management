--------------UP
-- The access rebuild joins these tables. After a bulk load the planner has no
-- row counts until autoanalyze runs, and it picks a nested loop. Analyze
-- sooner than the 10 percent default; device.list takes snapshot updates all
-- day, so it gets a looser value.
ALTER TABLE device.list SET (
    autovacuum_analyze_scale_factor = 0.05,
    autovacuum_analyze_threshold = 50
);
ALTER TABLE organization.group_members SET (
    autovacuum_analyze_scale_factor = 0.02,
    autovacuum_analyze_threshold = 50
);
ALTER TABLE organization.location_assignments SET (
    autovacuum_analyze_scale_factor = 0.02,
    autovacuum_analyze_threshold = 50
);
ALTER TABLE organization.locations SET (
    autovacuum_analyze_scale_factor = 0.02,
    autovacuum_analyze_threshold = 50
);
ALTER TABLE organization.tag_assignments SET (
    autovacuum_analyze_scale_factor = 0.02,
    autovacuum_analyze_threshold = 50
);
ALTER TABLE organization.tags SET (
    autovacuum_analyze_scale_factor = 0.02,
    autovacuum_analyze_threshold = 50
);

--------------DOWN
ALTER TABLE device.list RESET (
    autovacuum_analyze_scale_factor,
    autovacuum_analyze_threshold
);
ALTER TABLE organization.group_members RESET (
    autovacuum_analyze_scale_factor,
    autovacuum_analyze_threshold
);
ALTER TABLE organization.location_assignments RESET (
    autovacuum_analyze_scale_factor,
    autovacuum_analyze_threshold
);
ALTER TABLE organization.locations RESET (
    autovacuum_analyze_scale_factor,
    autovacuum_analyze_threshold
);
ALTER TABLE organization.tag_assignments RESET (
    autovacuum_analyze_scale_factor,
    autovacuum_analyze_threshold
);
ALTER TABLE organization.tags RESET (
    autovacuum_analyze_scale_factor,
    autovacuum_analyze_threshold
);
