ALTER TABLE simulation_settings DROP CONSTRAINT simulation_settings_scenario_check;
ALTER TABLE simulation_settings ADD CONSTRAINT simulation_settings_scenario_check CHECK (scenario IN ('mixed', 'clean', 'power_cut', 'late_delivery', 'ring_change', 'unresolved'));
