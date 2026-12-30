-- Existing media permissions never grant access to enquiries.
SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.lk_broker_placements',N'U') IS NULL
BEGIN
 CREATE TABLE dbo.lk_broker_placements(
  id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY DEFAULT NEWID(),
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.tenants(id),
  property_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.properties(id),
  principal UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.app_users(id),
  broker_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.lk_broker_profiles(actor_id),
  profile_id UNIQUEIDENTIFIER NOT NULL,
  fee INT NOT NULL CHECK(fee BETWEEN 1 AND 99999999),
  starts DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), expires DATETIME2 NOT NULL,
  proposed_headline NVARCHAR(150) NULL, proposed_area NVARCHAR(120) NULL,
  accepted DATETIME2 NULL, published DATETIME2 NULL, stopped DATETIME2 NULL,
  code CHAR(24) NULL REFERENCES dbo.lk_broker_adverts(code),
  CHECK(principal<>broker_id AND expires>starts),
  CHECK((published IS NULL AND code IS NULL) OR (published IS NOT NULL AND accepted IS NOT NULL AND code IS NOT NULL))
 );
 CREATE UNIQUE INDEX UX_lk_current_home_broker ON dbo.lk_broker_placements(tenant_id,property_id) WHERE stopped IS NULL;
 CREATE INDEX IX_lk_assigned_homes ON dbo.lk_broker_placements(broker_id,expires);
END;
COMMIT TRANSACTION;
