SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF OBJECT_ID('dbo.management_owner_enrollment_preferences','U') IS NULL
  CREATE TABLE dbo.management_owner_enrollment_preferences (
    tenant_id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY REFERENCES dbo.tenants(id),
    market CHAR(2) NOT NULL CHECK (market IN ('LK','BN')),
    payment_plan VARCHAR(20) NOT NULL CHECK (payment_plan IN ('monthly_card','annual_transfer')),
    version INT NOT NULL CHECK (version > 0),
    updated_by UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.app_users(id),
    updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
  );
COMMIT;
