--------------UP
-- Stored dashboards still name the live light metric 'luminance'; rename it
-- to 'illuminance' in settings, widget configs and saved template seeds.
-- Widget configs match any "metric" key at any depth (chart, heatmap, stats
-- entries[]); jsonb text output always writes `"key": "value"`.
UPDATE ui.dashboard_settings
   SET enabled_metrics = replace(enabled_metrics::text, '"luminance"', '"illuminance"')::jsonb
 WHERE enabled_metrics @> '["luminance"]'::jsonb;

UPDATE ui.dashboard_item
   SET widget_config = replace(widget_config::text, '"metric": "luminance"', '"metric": "illuminance"')::jsonb
 WHERE widget_config::text LIKE '%"metric": "luminance"%';

UPDATE ui.dashboard_template
   SET seed = jsonb_set(
           seed, '{settings,enabledMetrics}',
           replace((seed #> '{settings,enabledMetrics}')::text, '"luminance"', '"illuminance"')::jsonb)
 WHERE seed #> '{settings,enabledMetrics}' @> '["luminance"]'::jsonb;

UPDATE ui.dashboard_template
   SET seed = jsonb_set(
           seed, '{staticItems}',
           replace((seed -> 'staticItems')::text, '"metric": "luminance"', '"metric": "illuminance"')::jsonb)
 WHERE (seed -> 'staticItems')::text LIKE '%"metric": "luminance"%';
--------------DOWN
-- Also renames 'illuminance' rows saved after UP, which the old code reads as 'luminance'.
UPDATE ui.dashboard_settings
   SET enabled_metrics = replace(enabled_metrics::text, '"illuminance"', '"luminance"')::jsonb
 WHERE enabled_metrics @> '["illuminance"]'::jsonb;

UPDATE ui.dashboard_item
   SET widget_config = replace(widget_config::text, '"metric": "illuminance"', '"metric": "luminance"')::jsonb
 WHERE widget_config::text LIKE '%"metric": "illuminance"%';

UPDATE ui.dashboard_template
   SET seed = jsonb_set(
           seed, '{settings,enabledMetrics}',
           replace((seed #> '{settings,enabledMetrics}')::text, '"illuminance"', '"luminance"')::jsonb)
 WHERE seed #> '{settings,enabledMetrics}' @> '["illuminance"]'::jsonb;

UPDATE ui.dashboard_template
   SET seed = jsonb_set(
           seed, '{staticItems}',
           replace((seed -> 'staticItems')::text, '"metric": "illuminance"', '"metric": "luminance"')::jsonb)
 WHERE (seed -> 'staticItems')::text LIKE '%"metric": "illuminance"%';
