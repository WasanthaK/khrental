SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF OBJECT_ID('dbo.management_sandbox_annual_proofs','U') IS NULL
BEGIN
  CREATE TABLE dbo.management_sandbox_annual_proofs (
    id UNIQUEIDENTIFIER PRIMARY KEY,
    invoice_id UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.management_sandbox_annual_invoices(id),
    submitted_by UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.app_users(id),
    submitted_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    media_type VARCHAR(20) NOT NULL CHECK(media_type IN ('application/pdf','image/png','image/jpeg')),
    file_hash CHAR(64) NOT NULL,
    file_bytes VARBINARY(MAX) NOT NULL CHECK(DATALENGTH(file_bytes) BETWEEN 5 AND 5242880),
    status VARCHAR(12) NOT NULL DEFAULT 'pending',
    receipt_id UNIQUEIDENTIFIER NULL REFERENCES dbo.management_sandbox_annual_receipts(id),
    review_note NVARCHAR(500) NULL,
    reviewed_by UNIQUEIDENTIFIER NULL REFERENCES dbo.app_users(id),
    reviewed_at DATETIME2 NULL,
    CONSTRAINT CK_management_annual_proof_decision CHECK(
      (status='pending' AND receipt_id IS NULL AND reviewed_by IS NULL AND reviewed_at IS NULL AND review_note IS NULL)
      OR (status='matched' AND receipt_id IS NOT NULL AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND review_note IS NULL)
      OR (status='returned' AND receipt_id IS NULL AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND review_note IS NOT NULL))
  );
  CREATE UNIQUE INDEX UX_management_annual_proof_pending ON dbo.management_sandbox_annual_proofs(invoice_id) WHERE status='pending';
  CREATE UNIQUE INDEX UX_management_annual_proof_receipt ON dbo.management_sandbox_annual_proofs(receipt_id) WHERE receipt_id IS NOT NULL;
END;
EXEC(N'CREATE OR ALTER TRIGGER dbo.management_annual_proof_history ON dbo.management_sandbox_annual_proofs AFTER UPDATE,DELETE AS
BEGIN
  IF UPDATE(id) OR UPDATE(invoice_id) OR UPDATE(submitted_by) OR UPDATE(submitted_at) OR UPDATE(media_type) OR UPDATE(file_hash) OR UPDATE(file_bytes)
    OR EXISTS(SELECT 1 FROM deleted d LEFT JOIN inserted i ON i.id=d.id WHERE i.id IS NULL OR d.status<>''pending'' OR i.status=''pending'')
    THROW 51324, ''Submitted transfer evidence and completed reviews are retained.'', 1;
END');
COMMIT;
