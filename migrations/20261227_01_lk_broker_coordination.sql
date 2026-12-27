-- Apply through the managed migration executor or a disposable SQL Server test.
-- No startup DDL, automatic migration, public listing or billing changes.
SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.lk_broker_profiles',N'U') IS NULL
 CREATE TABLE dbo.lk_broker_profiles(
  actor_id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY REFERENCES dbo.app_users(id),
  public_id UNIQUEIDENTIFIER NOT NULL UNIQUE DEFAULT NEWID(),
  display_name NVARCHAR(80) NOT NULL, district NVARCHAR(60) NOT NULL,
  review_status VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK(review_status IN ('pending','approved','paused','rejected')),
  reviewed_by UNIQUEIDENTIFIER NULL REFERENCES dbo.app_users(id),
  reviewed_at DATETIME2 NULL, submitted_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  CHECK(review_status<>'approved' OR (reviewed_by IS NOT NULL AND reviewed_by<>actor_id AND reviewed_at IS NOT NULL))
 );
IF COL_LENGTH('dbo.lk_broker_profiles','review_revision') IS NULL
 ALTER TABLE dbo.lk_broker_profiles ADD review_revision INT NOT NULL DEFAULT 1;
IF OBJECT_ID(N'dbo.lk_broker_reviews',N'U') IS NULL
 CREATE TABLE dbo.lk_broker_reviews(
  broker_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.lk_broker_profiles(actor_id),
  review_revision INT NOT NULL, reviewer UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.app_users(id),
  reviewed_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  previous_status VARCHAR(12) NOT NULL,new_status VARCHAR(12) NOT NULL,
  identity_checked BIT NOT NULL,district_checked BIT NOT NULL,
  CHECK(reviewer<>broker_id),
  CHECK(new_status<>'approved' OR (identity_checked=1 AND district_checked=1)),
  PRIMARY KEY(broker_id,review_revision)
 );
IF OBJECT_ID(N'dbo.lk_broker_cases',N'U') IS NULL
 CREATE TABLE dbo.lk_broker_cases(
  enquiry_id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY REFERENCES dbo.property_enquiries(id),
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.tenants(id),
  property_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.properties(id),
  principal UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.app_users(id),
  broker_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.lk_broker_profiles(actor_id),
  revision INT NOT NULL CHECK(revision>=1),
  details NVARCHAR(MAX) NOT NULL CHECK(ISJSON(details)=1),
  updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  CHECK(principal<>broker_id)
 );
IF NOT EXISTS(SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID('dbo.lk_broker_cases') AND name='IX_lk_broker_desk')
 CREATE INDEX IX_lk_broker_desk ON dbo.lk_broker_cases(broker_id,updated_at DESC,enquiry_id);
IF OBJECT_ID(N'dbo.lk_broker_history',N'U') IS NULL
 CREATE TABLE dbo.lk_broker_history(
  enquiry_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.lk_broker_cases(enquiry_id),
  revision INT NOT NULL, actor_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.app_users(id),
  broker_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.lk_broker_profiles(actor_id),
  event_kind VARCHAR(32) NOT NULL, event_time DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  summary NVARCHAR(1000) NOT NULL CHECK(ISJSON(summary)=1),
  PRIMARY KEY(enquiry_id,revision)
 );
-- Public media permission is part of handover. It never grants access to a
-- renter, the owner's workspace, payments or signing. Codes rotate on replacement.
IF OBJECT_ID(N'dbo.lk_broker_adverts',N'U') IS NULL
BEGIN
 CREATE TABLE dbo.lk_broker_adverts(
  code CHAR(24) NOT NULL PRIMARY KEY,
  listing UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.public_listing_preferences(public_id),
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.tenants(id),
  principal UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.app_users(id),
  broker_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.lk_broker_profiles(actor_id),
  profile_id UNIQUEIDENTIFIER NOT NULL,
  enquiry_id UNIQUEIDENTIFIER NULL REFERENCES dbo.property_enquiries(id),
  issued DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  starts DATETIME2 NOT NULL, expires DATETIME2 NOT NULL,
  accepted DATETIME2 NULL, stopped DATETIME2 NULL,
  CHECK(principal<>broker_id AND expires>starts)
 );
 CREATE UNIQUE INDEX UX_lk_current_advert ON dbo.lk_broker_adverts(listing,broker_id) WHERE stopped IS NULL;
 CREATE INDEX IX_lk_broker_adverts_by_actor ON dbo.lk_broker_adverts(broker_id,issued);
 CREATE INDEX IX_lk_broker_adverts_by_owner ON dbo.lk_broker_adverts(tenant_id,principal,issued);
END;
COMMIT TRANSACTION;
