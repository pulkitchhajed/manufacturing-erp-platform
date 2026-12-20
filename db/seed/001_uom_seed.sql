-- =============================================================================
-- 001_uom_seed.sql — Pre-seeded 29 standard manufacturing units + Free Launch plan
-- =============================================================================
INSERT INTO uom_master (code, label, category, base_factor, decimal_prec, is_system) VALUES
  ('kg',     'Kilogram',     'WEIGHT',    1,        3, true),
  ('g',      'Gram',         'WEIGHT',    0.001,    2, true),
  ('mg',     'Milligram',    'WEIGHT',    0.000001, 2, true),
  ('MT',     'Metric Tonne', 'WEIGHT',    1000,     4, true),
  ('m',      'Meter',        'LENGTH',    1,        3, true),
  ('cm',     'Centimeter',   'LENGTH',    0.01,     2, true),
  ('mm',     'Millimeter',   'LENGTH',    0.001,    2, true),
  ('ft',     'Foot',         'LENGTH',    0.3048,   3, true),
  ('in',     'Inch',         'LENGTH',    0.0254,   3, true),
  ('sqm',    'Square Meter', 'AREA',      1,        3, true),
  ('sqft',   'Square Foot',  'AREA',      0.092903, 3, true),
  ('cum',    'Cubic Meter',  'VOLUME',    1,        4, true),
  ('L',      'Litre',        'VOLUME',    1,        3, true),
  ('ml',     'Millilitre',   'VOLUME',    0.001,    1, true),
  ('pcs',    'Pieces',       'COUNT',     1,        0, true),
  ('nos',    'Numbers',      'COUNT',     1,        0, true),
  ('sheet',  'Sheet',        'COUNT',     1,        0, true),
  ('roll',   'Roll',         'PACKAGING', 1,        0, true),
  ('coil',   'Coil',         'PACKAGING', 1,        0, true),
  ('box',    'Box',          'PACKAGING', 1,        0, true),
  ('carton', 'Carton',       'PACKAGING', 1,        0, true),
  ('drum',   'Drum',         'PACKAGING', 1,        0, true),
  ('bag',    'Bag',          'PACKAGING', 1,        0, true),
  ('pallet', 'Pallet',       'PACKAGING', 1,        0, true),
  ('bundle', 'Bundle',       'PACKAGING', 1,        0, true),
  ('set',    'Set',          'PACKAGING', 1,        0, true),
  ('pair',   'Pair',         'PACKAGING', 1,        0, true),
  ('hr',     'Hour',         'TIME',      1,        2, true),
  ('min',    'Minute',       'TIME',      0.016667, 1, true)
ON CONFLICT DO NOTHING;

INSERT INTO saas_plan_versions (
  plan_code, version, display_name, billing_interval, base_fee_inr,
  seat_limit, storage_gb_limit, monthly_doc_limit, monthly_gsp_limit, monthly_pdf_limit,
  entitlements_json, is_public
) VALUES (
  'FREE_LAUNCH', 1, 'Free (Launch)', 'FREE_LAUNCH', 0,
  NULL, NULL, NULL, NULL, NULL,
  '{"flow_designer_full":true,"job_work_itc04":true,"qr_mandatory_gate":true,"fixed_assets":true,"budgets_cost_centres":true,"consolidation":true,"report_builder":true,"form_pdf_designer":true}'::jsonb,
  true
) ON CONFLICT DO NOTHING;
