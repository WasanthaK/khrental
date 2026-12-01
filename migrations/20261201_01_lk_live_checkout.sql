SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.management_live_release',N'U') IS NULL
  CREATE TABLE dbo.management_live_release (
    tenant_id UNIQUEIDENTIFIER PRIMARY KEY REFERENCES dbo.tenants(id),
    checkout_open BIT NOT NULL DEFAULT 0
  );

IF OBJECT_ID(N'dbo.management_live_orders',N'U') IS NULL
BEGIN
  CREATE TABLE dbo.management_live_orders (
    id UNIQUEIDENTIFIER PRIMARY KEY,
    tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.tenants(id),
    actor_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.app_users(id),
    merchant_id VARCHAR(100) NOT NULL,
    product_id VARCHAR(100) NOT NULL,
    price_id VARCHAR(100) NOT NULL,
    quantity INT NOT NULL CHECK(quantity>0),
    inventory_hash CHAR(64) NOT NULL,
    promo_id VARCHAR(100) NULL,
    discount_minor BIGINT NOT NULL DEFAULT 0 CHECK(discount_minor>=0),
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    session_id VARCHAR(150) NULL,
    customer_id VARCHAR(100) NULL,
    subscription_id VARCHAR(100) NULL,
    paid_through DATETIME2 NULL,
    grace_started_at DATETIME2 NULL,
    grace_invoice_id VARCHAR(100) NULL,
    risk_hold BIT NOT NULL DEFAULT 0,
    closed_at DATETIME2 NULL
  );
  CREATE UNIQUE INDEX UX_management_live_order_active ON dbo.management_live_orders(tenant_id) WHERE closed_at IS NULL;
  CREATE UNIQUE INDEX UX_management_live_session ON dbo.management_live_orders(session_id) WHERE session_id IS NOT NULL;
  CREATE UNIQUE INDEX UX_management_live_subscription ON dbo.management_live_orders(subscription_id) WHERE subscription_id IS NOT NULL;
END;
IF OBJECT_ID(N'dbo.management_live_invoices',N'U') IS NULL
  CREATE TABLE dbo.management_live_invoices (
    invoice_id VARCHAR(100) PRIMARY KEY, order_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.management_live_orders(id),
    currency CHAR(3) NOT NULL CHECK(currency='lkr'), subtotal_minor BIGINT NOT NULL, discount_minor BIGINT NOT NULL,
    paid_minor BIGINT NOT NULL CHECK(paid_minor>0), payment_intent_id VARCHAR(100) NOT NULL UNIQUE,
    period_end DATETIME2 NOT NULL, recorded_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
  );
IF OBJECT_ID(N'dbo.management_live_events',N'U') IS NULL
  CREATE TABLE dbo.management_live_events (
    event_id VARCHAR(100) PRIMARY KEY, order_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.management_live_orders(id),
    event_type VARCHAR(120) NOT NULL, recorded_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
  );
COMMIT;
