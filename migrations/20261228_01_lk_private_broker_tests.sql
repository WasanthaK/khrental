-- Empty, separate test records. Never an approval in the public directory.
SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.lk_private_broker_tests',N'U') IS NULL
BEGIN
 CREATE TABLE dbo.lk_private_broker_tests(
  broker_id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY REFERENCES dbo.lk_broker_profiles(actor_id),
  owner_id UNIQUEIDENTIFIER NOT NULL UNIQUE REFERENCES dbo.app_users(id),
  renter_id UNIQUEIDENTIFIER NOT NULL UNIQUE REFERENCES dbo.app_users(id),
  binding CHAR(64) NOT NULL,
  approved_run VARCHAR(24) NOT NULL,
  approved_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  expires_at DATETIME2 NOT NULL,
  stopped_at DATETIME2 NULL,
  version INT NOT NULL DEFAULT 1,
  progress NVARCHAR(MAX) NOT NULL,
  CONSTRAINT CK_lk_private_roles CHECK(broker_id<>owner_id AND owner_id<>renter_id AND broker_id<>renter_id),
  CONSTRAINT CK_lk_private_time CHECK(expires_at>approved_at AND expires_at<=DATEADD(day,8,approved_at)),
  CONSTRAINT CK_lk_private_progress CHECK(ISJSON(progress)=1 AND version>0)
 );
END;
COMMIT TRANSACTION;
