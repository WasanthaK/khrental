SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF COL_LENGTH('dbo.management_billing_accounts','annual_bank_transfer') IS NULL
  ALTER TABLE dbo.management_billing_accounts ADD annual_bank_transfer BIT NOT NULL
    CONSTRAINT DF_management_annual_bank_transfer DEFAULT 0;

IF OBJECT_ID('dbo.management_sandbox_annual_prices','U') IS NULL
  CREATE TABLE dbo.management_sandbox_annual_prices (
    id UNIQUEIDENTIFIER PRIMARY KEY, market CHAR(2) NOT NULL CHECK(market IN ('LK','BN')),
    version INT NOT NULL CHECK(version>0), base_minor INT NOT NULL CHECK(base_minor>0),
    threshold_minor INT NULL, rate_bps INT NOT NULL,
    issuer NVARCHAR(160) NOT NULL, collector NVARCHAR(160) NOT NULL, account_ref VARCHAR(80) NOT NULL,
    published_by UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.app_users(id),
    published_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_management_annual_price UNIQUE(market,version),
    CONSTRAINT CK_management_annual_surcharge CHECK((rate_bps=0 AND threshold_minor IS NULL)
      OR (rate_bps BETWEEN 1 AND 10000 AND threshold_minor IS NOT NULL AND threshold_minor>=0))
  );

IF OBJECT_ID('dbo.management_sandbox_annual_invoices','U') IS NULL
BEGIN
  CREATE TABLE dbo.management_sandbox_annual_invoices (
    id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY,
    tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.management_billing_accounts(tenant_id),
    market CHAR(2) NOT NULL,
    currency CHAR(3) NOT NULL,
    issuer NVARCHAR(160) NOT NULL,
    collector NVARCHAR(160) NOT NULL,
    receiving_account_ref VARCHAR(80) NOT NULL,
    invoice_reference VARCHAR(80) NOT NULL,
    price_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.management_sandbox_annual_prices(id),
    base_minor INT NOT NULL,
    surcharge_minor INT NOT NULL,
    quote_json NVARCHAR(MAX) NOT NULL CHECK(ISJSON(quote_json)=1),
    document_ref NVARCHAR(200) NOT NULL,
    quantity INT NOT NULL CHECK(quantity > 0),
    total_minor INT NOT NULL CHECK(total_minor > 0),
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    recorded_by UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.app_users(id),
    recorded_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_management_annual_currency CHECK((market='BN' AND currency='BND') OR (market='LK' AND currency='LKR')),
    CONSTRAINT CK_management_annual_term CHECK(period_end=DATEADD(year,1,period_start)),
    CONSTRAINT UQ_management_annual_invoice_ref UNIQUE(issuer,invoice_reference),
    CONSTRAINT UQ_management_annual_term UNIQUE(tenant_id,period_start)
  );
END;
IF OBJECT_ID('dbo.management_sandbox_annual_receipts','U') IS NULL
BEGIN
  CREATE TABLE dbo.management_sandbox_annual_receipts (
    id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY DEFAULT NEWID(),
    invoice_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.management_sandbox_annual_invoices(id),
    receiving_account_ref VARCHAR(80) NOT NULL,
    bank_reference VARCHAR(100) NOT NULL,
    amount_minor INT NOT NULL CHECK(amount_minor > 0),
    settled_on DATE NOT NULL,
    evidence_ref NVARCHAR(200) NOT NULL,
    verified_by UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.app_users(id),
    verified_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_management_annual_bank_credit UNIQUE(receiving_account_ref,bank_reference)
  );
  CREATE INDEX IX_management_annual_receipts_invoice ON dbo.management_sandbox_annual_receipts(invoice_id);
END;
EXEC(N'CREATE OR ALTER TRIGGER dbo.management_annual_price_history ON dbo.management_sandbox_annual_prices
AFTER UPDATE,DELETE AS BEGIN THROW 51321, ''Published annual prices are retained. Publish a new version.'', 1; END');
EXEC(N'CREATE OR ALTER TRIGGER dbo.management_annual_invoice_history ON dbo.management_sandbox_annual_invoices
AFTER UPDATE,DELETE AS BEGIN THROW 51322, ''Annual invoices are retained as issued.'', 1; END');
EXEC(N'CREATE OR ALTER TRIGGER dbo.management_annual_receipt_history ON dbo.management_sandbox_annual_receipts
AFTER UPDATE,DELETE AS BEGIN THROW 51323, ''Verified bank receipts are retained as recorded.'', 1; END');
COMMIT;
