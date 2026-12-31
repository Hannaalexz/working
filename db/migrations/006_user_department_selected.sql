-- Persist initial department setup completion so users are not looped back
-- into the Department Setup modal after selecting their department group.

ALTER TABLE amu_user_assignments
  ADD COLUMN IF NOT EXISTS department_selected BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE amu_user_assignments
   SET department_selected = TRUE
 WHERE department_selected = FALSE
   AND updated_by_uid IS NOT NULL
   AND updated_by_uid <> 'auto-provision-auditor';
