-- One ordinary handover per linked lease. No subscription or entitlement is created by migration.
SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.lk_home_handovers',N'U') IS NULL
BEGIN
 CREATE TABLE dbo.lk_home_handovers(
  agreement_id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY REFERENCES dbo.agreements(id),
  enquiry_id UNIQUEIDENTIFIER NOT NULL UNIQUE REFERENCES dbo.property_enquiries(id),
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.tenants(id),
  property_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.properties(id),
  principal UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.app_users(id),
  renter UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.app_users(id),
  broker_id UNIQUEIDENTIFIER NULL REFERENCES dbo.lk_broker_profiles(actor_id),
  fee INT NULL, revision INT NOT NULL CHECK(revision>0),
  handed_at DATETIME2(3) NULL, trial_at DATETIME2(3) NULL,
  details NVARCHAR(MAX) NOT NULL CHECK(ISJSON(details)=1),
  CHECK(principal<>renter AND (broker_id IS NULL OR (broker_id<>principal AND broker_id<>renter))),
  CHECK(fee IS NULL OR (broker_id IS NOT NULL AND fee>0 AND handed_at IS NOT NULL)),
  CHECK(trial_at IS NULL OR (handed_at IS NOT NULL AND trial_at>=handed_at AND trial_at<DATEADD(day,7,handed_at)))
 );
 CREATE UNIQUE INDEX UX_lk_home_trial ON dbo.lk_home_handovers(tenant_id,property_id) WHERE trial_at IS NOT NULL;
END;
IF OBJECT_ID(N'dbo.lk_fee_slips',N'U') IS NULL
BEGIN
 CREATE TABLE dbo.lk_fee_slips(
  agreement_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.lk_home_handovers(agreement_id),
  revision INT NOT NULL, broker_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.lk_broker_profiles(actor_id),
  reference VARCHAR(64) NOT NULL, method VARCHAR(8) NOT NULL CHECK(method IN ('transfer','deposit')),
  image VARBINARY(MAX) NOT NULL CHECK(DATALENGTH(image) BETWEEN 1 AND 180000),
  submitted_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  PRIMARY KEY(agreement_id,revision), UNIQUE(broker_id,reference)
 );
END;
-- One bank reference identifies one fee. Corrections preserve the original slip.
IF OBJECT_ID(N'dbo.lk_fee_corrections',N'U') IS NULL
BEGIN
 CREATE TABLE dbo.lk_fee_corrections(
  agreement_id UNIQUEIDENTIFIER NOT NULL, revision INT NOT NULL, original_revision INT NOT NULL,
  image VARBINARY(MAX) NOT NULL CHECK(DATALENGTH(image) BETWEEN 1 AND 180000),
  submitted_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  PRIMARY KEY(agreement_id,revision), CHECK(revision>original_revision),
  FOREIGN KEY(agreement_id,original_revision) REFERENCES dbo.lk_fee_slips(agreement_id,revision)
 );
END;
IF OBJECT_ID(N'dbo.lk_move_in_slips',N'U') IS NULL
BEGIN
 CREATE TABLE dbo.lk_move_in_slips(
  agreement_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.lk_home_handovers(agreement_id),
  revision INT NOT NULL, kind VARCHAR(8) NOT NULL CHECK(kind IN ('deposit','rent','combined')),
  method VARCHAR(8) NOT NULL CHECK(method IN ('transfer','deposit')),
  reference NVARCHAR(255) NOT NULL, amount DECIMAL(18,2) NOT NULL CHECK(amount>0),
  image VARBINARY(MAX) NOT NULL CHECK(DATALENGTH(image) BETWEEN 1 AND 180000),
  submitted_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  checked_at DATETIME2 NULL, matched BIT NULL,
  PRIMARY KEY(agreement_id,revision)
 );
END;
COMMIT TRANSACTION;
