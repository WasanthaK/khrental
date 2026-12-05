SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.management_customer_comps',N'U') IS NULL
  CREATE TABLE dbo.management_customer_comps (
    tenant_id UNIQUEIDENTIFIER PRIMARY KEY REFERENCES dbo.tenants(id),
    mode VARCHAR(8) NOT NULL,
    expires_at DATETIME2 NULL,
    version INT NOT NULL CHECK (version > 1),
    CONSTRAINT CK_management_customer_comps_term CHECK (
      (mode='fixed' AND expires_at IS NOT NULL) OR (mode IN ('ongoing','revoke') AND expires_at IS NULL))
  );
COMMIT;
