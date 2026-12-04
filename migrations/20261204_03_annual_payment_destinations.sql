SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF OBJECT_ID('dbo.management_sandbox_annual_destinations','U') IS NULL
  CREATE TABLE dbo.management_sandbox_annual_destinations (
    id UNIQUEIDENTIFIER PRIMARY KEY,
    market CHAR(2) NOT NULL CHECK (market IN ('LK','BN')),
    version INT NOT NULL CHECK (version > 0),
    enabled BIT NOT NULL DEFAULT 1,
    account_ref VARCHAR(80) NOT NULL,
    payee NVARCHAR(160) NOT NULL,
    bank_name NVARCHAR(160) NULL,
    account_number NVARCHAR(80) NULL,
    qr_png VARBINARY(MAX) NULL,
    published_by UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.app_users(id),
    published_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_management_annual_destination UNIQUE(market,version),
    CONSTRAINT CK_management_annual_destination_methods CHECK (
      ((bank_name IS NULL AND account_number IS NULL) OR (bank_name IS NOT NULL AND account_number IS NOT NULL))
      AND ((enabled=1 AND (account_number IS NOT NULL OR qr_png IS NOT NULL)) OR (enabled=0 AND account_number IS NULL AND qr_png IS NULL)))
  );
EXEC(N'CREATE OR ALTER TRIGGER dbo.management_annual_destination_history ON dbo.management_sandbox_annual_destinations
AFTER UPDATE,DELETE AS BEGIN THROW 51326, ''Issued payment instructions are retained. Save a new version.'', 1; END');
COMMIT;
