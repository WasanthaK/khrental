SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF OBJECT_ID('dbo.management_commercial_annual_rates','U') IS NULL
BEGIN
  CREATE TABLE dbo.management_commercial_annual_rates (
    market CHAR(2) NOT NULL CHECK (market IN ('LK','BN')),
    version INT NOT NULL CHECK (version > 0),
    base_minor INT NOT NULL CHECK (base_minor > 0),
    threshold_minor INT NOT NULL CHECK (threshold_minor >= 0),
    rate_bps INT NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
    published_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    published_by UNIQUEIDENTIFIER NULL REFERENCES dbo.app_users(id),
    PRIMARY KEY (market,version)
  );
END;
INSERT INTO dbo.management_commercial_annual_rates (market,version,base_minor,threshold_minor,rate_bps)
SELECT initial.market,1,initial.base_minor,initial.threshold_minor,200
FROM (VALUES ('LK',1800000,2500000),('BN',12000,50000)) AS initial(market,base_minor,threshold_minor)
WHERE NOT EXISTS (SELECT 1 FROM dbo.management_commercial_annual_rates r WHERE r.market=initial.market AND r.version=1);
COMMIT;
