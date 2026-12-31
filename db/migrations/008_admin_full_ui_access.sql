-- Grant the built-in administrator group full UI, assistant, permission,
-- and cross-department access across existing databases.

UPDATE amu_groups
   SET description = 'Full system administration and commercial workspace access across all departments, assistants, permissions, integrations, and audit logs.',
       allowed_agents = ARRAY['sales', 'product', 'customer', 'inventory', 'assets', 'executive']::text[],
       allow_all_branches = TRUE,
       permissions = jsonb_build_object(
         'viewCostsAndMargins', true,
         'viewCustomerPii', true,
         'approveQuotations', true,
         'approvePurchaseOrders', true,
         'manageInventory', true,
         'createQuotations', true,
         'approveOutreach', true,
         'manageAssetsAndService', true,
         'manageUsersAndIntegrations', true,
         'viewAuditLogs', true,
         'exportReports', true
       ),
       updated_at = NOW(),
       updated_by_uid = 'migration-008-admin-full-access'
 WHERE id = 'group_amu_admin';

UPDATE amu_user_assignments
   SET department_selected = TRUE
 WHERE role = 'System Administrator'
   AND department_selected = FALSE;
