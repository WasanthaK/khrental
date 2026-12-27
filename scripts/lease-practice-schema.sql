-- Disposable application integration only. No production migration or startup DDL.
-- Provisioning a marked practice agreement and its reviewers is a host operation.
CREATE TABLE dbo.lease_practice_cases (
 tenant_id UNIQUEIDENTIFIER NOT NULL,
 enquiry_id UNIQUEIDENTIFIER NOT NULL,
 agreement_id UNIQUEIDENTIFIER NOT NULL,
 profile NVARCHAR(MAX) NOT NULL CHECK (ISJSON(profile)=1),
 broker_journey NVARCHAR(MAX) NULL CHECK (ISJSON(broker_journey)=1),
 state NVARCHAR(MAX) NULL CHECK (ISJSON(state)=1),
 sealed BIT NOT NULL DEFAULT 0,
 serial BIGINT NOT NULL DEFAULT 0,
 PRIMARY KEY(tenant_id,agreement_id),
 UNIQUE(enquiry_id,agreement_id)
);
CREATE TABLE dbo.lease_practice_assignments (
 tenant_id UNIQUEIDENTIFIER NOT NULL,
 agreement_id UNIQUEIDENTIFIER NOT NULL,
 actor_id UNIQUEIDENTIFIER NOT NULL,
 session_id UNIQUEIDENTIFIER NOT NULL,
 alias VARCHAR(48) NOT NULL,
 duty VARCHAR(24) NOT NULL CHECK (duty IN ('reviewer','checker','finance','lawyer','notary','witness','operations','broker','relief')),
 expires_at DATETIME2 NOT NULL,
 revoked_at DATETIME2 NULL,
 PRIMARY KEY(tenant_id,agreement_id,actor_id),
 UNIQUE(tenant_id,agreement_id,alias),
 FOREIGN KEY(tenant_id,agreement_id) REFERENCES dbo.lease_practice_cases(tenant_id,agreement_id)
);
