ALTER TABLE amu_user_preferences
  DROP CONSTRAINT IF EXISTS amu_user_preferences_theme_check,
  ADD CONSTRAINT amu_user_preferences_theme_check CHECK (theme IN ('light', 'dark', 'system'));
