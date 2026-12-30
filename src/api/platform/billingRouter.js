import { assertManagementWrite, withManagementWrite } from '../managementBilling/store.js';
import {reconcileFirstRent} from './firstRentCredit.js';
import crypto from 'node:crypto';
import express from 'express';
import { getMssqlPool, sql } from '../mssql/pool.js';
import { runQuery, runSingleQuery } from '../mssql/query.js';
import { createTenantContextMiddleware } from '../tenant/context.js';
import { authorizePermission } from './authorization.js';
import { PERMISSIONS, isAdminRole, isTenantRole } from './permissionEngine.js';
import { sendBillingReminderEmail, getBillingReminderPortalUrl } from './billingReminderEmail.js';
import { getStorageDriver } from '../storage/index.js';
import { verifyStoredPaymentProof } from './paymentProofAccess.js';
import { DELIVERY_EVENTS, classifyInvoiceDeliveryAttemptError, deliveryOutcome } from './invoiceDeliveryState.js';
import { createIssuedInvoicePdfAttachment } from './issuedInvoicePdf.js';
import { captureInvoiceIssuanceSnapshotCandidate } from './invoiceIssuanceSnapshotCandidate.js';
import { prepareImmutableIssuedInvoiceAttachment } from './immutableInvoiceEmailAttachment.js';
import { createInvoiceArchiveSqlCandidateAdapters } from './invoiceArchiveSqlCandidateAdapters.js';
import { createIssuedInvoiceR2ArchiveStore } from './issuedInvoiceR2ArchiveStore.js';
import { isImmutableInvoiceArchiveEnabledForTenant } from './immutableInvoiceArchiveRollout.js';
import { loadVerifiedIssuedInvoiceDocument } from './issuedInvoiceDocumentRead.js';
import { allocateInvoicePaymentReference, isLegacyInvoiceReferenceEligible } from './invoicePaymentReference.js';
import { captureInvoiceBankDetails, readIssuedInvoiceBankDetails, buildInvoiceBankEmailSections } from './invoicePaymentInstructions.js';
import {
  PAYMENT_STATUS,
  calculateOutstandingBalance,
  getInvoiceStatusAfterVerification,
  canSubmitPaymentProof
} from './billingLifecycle.js';

const createRequestError = (status, message, code, details = null) => {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  if (details) {error.details = details;}
  return error;
};

const queryTransaction = async (transaction, queryText, params = {}) => {
  return runQuery(queryText,params,transaction);
};

const singleTransaction = async (transaction, queryText, params = {}) => {
  const rows = await queryTransaction(transaction, queryText, params);
  return rows[0] || null;
};

const requireInvoiceRead = (req) => {
  authorizePermission({ user: req.user, membership: req.membership }, PERMISSIONS.INVOICES_READ);
};

const requirePaymentManage = (req) => {
  authorizePermission({ user: req.user, membership: req.membership }, PERMISSIONS.PAYMENTS_MANAGE);
};

const requireInvoiceManage = (req) => {
  authorizePermission({ user: req.user, membership: req.membership }, PERMISSIONS.INVOICES_MANAGE);
};

const requirePropertyScope = (req, propertyId) => {
  if (isAdminRole({ user: req.user, membership: req.membership })) {return;}
  const assigned = new Set((req.membership?.assignedPropertyIds || []).map(String));
  if (!propertyId || !assigned.has(String(propertyId))) {
    throw createRequestError(403, 'The invoice property is not assigned to the current staff account.', 'RESOURCE_ACCESS_DENIED');
  }
};

const loadInvoice = async (tenantId, invoiceId) => {
  const invoice = await runSingleQuery(
    `SELECT TOP 1 i.*, a.status AS agreement_status, a.unitid, a.rentamount,
            p.name AS property_name, au.name AS rentee_name, au.email AS rentee_email,
            refs.payment_reference
     FROM invoices i
     LEFT JOIN agreements a
       ON a.id = i.agreementid
      AND a.tenant_id = i.tenant_id
     LEFT JOIN properties p
       ON p.id = i.propertyid
      AND p.tenant_id = i.tenant_id
     -- The tenant-scoped invoice owns the renter relationship; app_users is
     -- global and its legacy tenant_id may name another organization. Keep
     -- historical identity readback even after that renter leaves.
     LEFT JOIN app_users au
       ON au.id = i.renteeid
     LEFT JOIN invoice_payment_references refs
       ON refs.invoice_id = i.id AND refs.tenant_id = i.tenant_id
     WHERE i.tenant_id = @tenantId AND i.id = @invoiceId`,
    { tenantId, invoiceId }
  );

  if (!invoice) {throw createRequestError(404, 'Invoice not found.', 'INVOICE_NOT_FOUND');}
  return invoice;
};

const loadPayments = async (tenantId, invoiceId) => runQuery(
  `SELECT * FROM payments
   WHERE tenant_id = @tenantId AND invoiceid = @invoiceId
   ORDER BY createdat DESC`,
  { tenantId, invoiceId }
);

const loadReceipts = async (tenantId, invoiceId) => runQuery(
  `SELECT r.*, p.paymentmethod, p.transactionreference, p.paymentdate
   FROM payment_receipts r
   INNER JOIN payments p ON p.id = r.payment_id AND p.tenant_id = r.tenant_id
   WHERE r.tenant_id = @tenantId AND r.invoice_id = @invoiceId
   ORDER BY r.issued_at DESC`,
  { tenantId, invoiceId }
);

const assertInvoiceAccess = (req, invoice, manage = false) => {
  if (isTenantRole({ user: req.user, membership: req.membership })) {
    if (String(invoice.renteeid || '') !== String(req.user?.id || '')) {
      throw createRequestError(403, 'This invoice does not belong to the current tenant account.', 'RESOURCE_ACCESS_DENIED');
    }
    if (String(invoice.status || '').toLowerCase() === 'draft') {
      throw createRequestError(404, 'Invoice not found.', 'INVOICE_NOT_FOUND');
    }
    return;
  }

  if (manage) {requirePaymentManage(req);}
  else {requireInvoiceRead(req);}
  requirePropertyScope(req, invoice.propertyid);
};

const loadIssuedPaymentInstructions = async (tenantId, invoiceId) => {
  const recorded = await runSingleQuery(
    `SELECT TOP 1 metadata FROM billing_lifecycle_events
     WHERE tenant_id=@tenantId AND invoice_id=@invoiceId AND event_type='invoice_issued'
     ORDER BY createdat DESC, id DESC`, {tenantId, invoiceId});
  return readIssuedInvoiceBankDetails(recorded?.metadata);
};

const buildAccountProjection = async (req, invoice) => {
  const [payments, receipts, components, paymentInstructions] = await Promise.all([
    loadPayments(req.tenantId, invoice.id),
    loadReceipts(req.tenantId, invoice.id),
    runQuery(
      `SELECT * FROM invoice_components
       WHERE tenant_id = @tenantId AND invoice_id = @invoiceId
       ORDER BY createdat, component_type`,
      { tenantId: req.tenantId, invoiceId: invoice.id }
    ),
    loadIssuedPaymentInstructions(req.tenantId, invoice.id)
  ]);
  const outstandingBalance = calculateOutstandingBalance(invoice.totalamount, payments);
  return { invoice, components, payments, receipts, paymentInstructions, outstandingBalance };
};

const loadInvoiceComponents = async (tenantId, invoiceId) => runQuery(
  `SELECT * FROM invoice_components
   WHERE tenant_id = @tenantId AND invoice_id = @invoiceId
   ORDER BY createdat, component_type`,
  { tenantId, invoiceId }
);

const recalculateDraftInvoice = async (transaction, tenantId, invoiceId) => {
  const rows = await queryTransaction(
    transaction,
    `SELECT component_type, amount
     FROM invoice_components
     WHERE tenant_id = @tenantId AND invoice_id = @invoiceId`,
    { tenantId, invoiceId }
  );
  const totalAmount = Math.round(rows.reduce((sum, row) => sum + Number(row.amount || 0), 0) * 100) / 100;
  const draft=await singleTransaction(transaction,
    "SELECT * FROM invoices WHERE tenant_id=@tenantId AND id=@invoiceId AND status='draft'",{tenantId,invoiceId});
  if(!draft){throw createRequestError(409,'Refresh this draft before editing.','INVOICE_STATE_CHANGED');}
  await reconcileFirstRent(transaction,queryTransaction,draft,rows,totalAmount);
  const legacyKeyByType = {
    rent: 'rent',
    electricity: 'electricity',
    water: 'water',
    arrears: 'pastDues',
    tax: 'taxes',
    adjustment: 'adjustments',
    other: 'other',
    utility: 'other'
  };
  const legacyComponents = rows.reduce((components, row) => {
    const type = String(row.component_type || '').toLowerCase();
    const legacyKey = legacyKeyByType[type] || 'other';
    components[legacyKey] += Number(row.amount || 0);
    return components;
  }, { rent: 0, electricity: 0, water: 0, pastDues: 0, taxes: 0, adjustments: 0, other: 0 });

  const updated = await singleTransaction(
    transaction,
    `UPDATE invoices
     SET totalamount = @totalAmount,
         components = @components,
         updatedat = SYSUTCDATETIME()
     OUTPUT INSERTED.*
     WHERE tenant_id = @tenantId AND id = @invoiceId AND status = 'draft'`,
    { tenantId, invoiceId, totalAmount, components: JSON.stringify(legacyComponents) }
  );

  return updated;
};

const assertDraftInvoice = (invoice) => {
  if (String(invoice?.status || '').toLowerCase() !== 'draft') {
    throw createRequestError(409, 'Only draft invoices can be edited before issue.', 'INVOICE_NOT_DRAFT');
  }
};

const assertInvoiceIssued = (invoice) => {
  if (String(invoice?.status || '').toLowerCase() === 'draft') {
    throw createRequestError(409, 'Draft invoices must be issued before payment or reminders.', 'INVOICE_NOT_ISSUED');
  }
};

const validDraftComponentTypes = new Set(['rent', 'electricity', 'water', 'utility', 'arrears', 'tax', 'adjustment', 'other']);

const makeReceiptNumber = () => {
  const date = new Date();
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `KHR-${y}${m}-${crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
};

const insertLifecycleEvent = async (transaction, {
  tenantId,
  invoiceId,
  paymentId = null,
  eventType,
  fromStatus = null,
  toStatus = null,
  actorUserId = null,
  metadata = null
}) => {
  // SQL Server defaults can assign the same createdat to rapid successive
  // email events. Since their IDs are random GUIDs, sorting by (createdat,id)
  // otherwise mistakes an earlier 'attempted' for a later accepted outcome,
  // or an earlier failure for an in-flight retry. Assign a strictly increasing
  // timestamp to each invoice email event while holding the invoice row lock.
  // All other lifecycle events retain their existing database default.
  const emailEvent = Object.values(DELIVERY_EVENTS).includes(eventType);
  const emailEventTimestampSql = emailEvent ? `
    DECLARE @eventAt DATETIMEOFFSET(7) = TODATETIMEOFFSET(SYSUTCDATETIME(), '+00:00');
    DECLARE @previousEventAt DATETIMEOFFSET(7);
    DECLARE @lockedInvoice UNIQUEIDENTIFIER;
    SELECT @lockedInvoice = id FROM invoices WITH (UPDLOCK, HOLDLOCK)
    WHERE tenant_id = @tenantId AND id = @invoiceId;
    IF @lockedInvoice IS NULL THROW 51000, 'Invoice is not available for email ledger event.', 1;
    SELECT @previousEventAt = MAX(createdat)
    FROM billing_lifecycle_events WITH (UPDLOCK, HOLDLOCK)
    WHERE tenant_id = @tenantId AND invoice_id = @invoiceId
      AND event_type IN ('invoice_email_attempted','invoice_email_accepted',
                         'invoice_email_failed','invoice_email_unknown');
    IF @previousEventAt IS NOT NULL AND @eventAt <= @previousEventAt
      SET @eventAt = DATEADD(NANOSECOND, 100, @previousEventAt);
  ` : '';
  await queryTransaction(
    transaction,
    `${emailEventTimestampSql} INSERT INTO billing_lifecycle_events (
       tenant_id, invoice_id, payment_id, event_type, from_status, to_status, actor_user_id, metadata
       ${emailEvent ? ', createdat' : ''}
     ) VALUES (
       @tenantId, @invoiceId, @paymentId, @eventType, @fromStatus, @toStatus, @actorUserId, @metadata
       ${emailEvent ? ', @eventAt' : ''}
     )`,
    {
      tenantId,
      invoiceId,
      paymentId,
      eventType,
      fromStatus,
      toStatus,
      actorUserId,
      metadata: metadata ? JSON.stringify(metadata) : null
    }
  );
};

const issueReceipt = async (transaction, { tenantId, invoice, payment, actorUserId }) => {
  const existing = await singleTransaction(
    transaction,
    `SELECT TOP 1 * FROM payment_receipts
     WHERE tenant_id = @tenantId AND payment_id = @paymentId`,
    { tenantId, paymentId: payment.id }
  );
  if (existing) {return existing;}

  const snapshot = {
    invoiceId: invoice.id,
    billingPeriod: invoice.billingperiod,
    propertyId: invoice.propertyid,
    renteeId: invoice.renteeid,
    amount: Number(payment.amount),
    paymentMethod: payment.paymentmethod || null,
    transactionReference: payment.transactionreference || null
  };

  return singleTransaction(
    transaction,
    `INSERT INTO payment_receipts (
       tenant_id, payment_id, invoice_id, receipt_number, amount, issued_by, snapshot
     ) OUTPUT INSERTED.*
     VALUES (@tenantId, @paymentId, @invoiceId, @receiptNumber, @amount, @issuedBy, @snapshot)`,
    {
      tenantId,
      paymentId: payment.id,
      invoiceId: invoice.id,
      receiptNumber: makeReceiptNumber(),
      amount: payment.amount,
      issuedBy: actorUserId,
      snapshot: JSON.stringify(snapshot)
    }
  );
};

const loadInvoiceDelivery = async (tenantId, invoiceId) => {
  const row = await runSingleQuery(
    `SELECT TOP 1 event_type, createdat, metadata
     FROM billing_lifecycle_events
     WHERE tenant_id = @tenantId AND invoice_id = @invoiceId
       AND event_type IN ('invoice_email_attempted','invoice_email_accepted',
          'invoice_email_failed','invoice_email_unknown')
     ORDER BY createdat DESC, id DESC`,
    { tenantId, invoiceId }
  );
  return {
    status: deliveryOutcome(row?.event_type),
    lastEventAt: row?.createdat || null,
    canRetry: row?.event_type === DELIVERY_EVENTS.failed
  };
};

const appendInvoiceDeliveryEvent = async ({ tenantId, invoiceId, eventType, actorUserId, metadata }) => {
  const pool = await getMssqlPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin();
  try {
    await insertLifecycleEvent(transaction, {
      tenantId, invoiceId, eventType, actorUserId, metadata
    });
    await transaction.commit();
  } catch (error) {
    await transaction.rollback().catch(() => {});
    throw error;
  }
};

const makeInvoiceEmail = invoice => {
  const total = Math.max(0,Number(invoice.totalamount || 0)-(invoice.firstRentPaid||0));
  const payment = !total ? {text:'Paid in full. No payment is due.',html:'<p>Paid in full. No payment is due.</p>'} : buildInvoiceBankEmailSections(invoice.paymentInstructions, invoice.payment_reference);
  const portalUrl = getBillingReminderPortalUrl();
  const billingPeriod = invoice.billingperiod || 'your tenancy';
  return {
    to: invoice.rentee_email,
    subject: `Quixo.Homes invoice for ${billingPeriod}`,
    text: [
      `Your Quixo.Homes invoice for ${billingPeriod} is ready.`,
      `Amount due: ${total.toFixed(2)}.`,
      total && invoice.duedate ? `Due date: ${new Date(invoice.duedate).toLocaleDateString('en-GB')}.` : null,
      portalUrl ? `View your invoice: ${portalUrl}` : null,
      payment.text
    ].filter(Boolean).join('\n'),
    html: `<p>Your Quixo.Homes invoice is ready.</p><p>Amount due: ${total.toFixed(2)}.</p>${payment.html}${portalUrl ? `<p><a href="${portalUrl}">View your invoice</a></p>` : ''}`
  };
};

export const createBillingRouter = ({ sendInvoiceEmail = sendBillingReminderEmail } = {}) => {
  const router = express.Router();

  router.use(createTenantContextMiddleware({
    requireUser: true,
    requireTenant: true,
    auditLabel: 'billing-lifecycle'
  }));

  // Renter invoice list is a dedicated read-only, membership-scoped billing
  // projection. The caller cannot supply a rentee ID or a different tenant ID.
  router.get('/rentee/invoices', async (req, res, next) => {
    try {
      if (!isTenantRole({ user: req.user, membership: req.membership })) {
        throw createRequestError(403, 'Renter access is required.', 'RENTEE_ACCESS_REQUIRED');
      }

      const rows = await runQuery(
        `SELECT i.*, refs.payment_reference, p.id AS joined_property_id,
                p.name AS joined_property_name, p.address AS joined_property_address
         FROM invoices i
         LEFT JOIN properties p ON p.id = i.propertyid AND p.tenant_id = i.tenant_id
         LEFT JOIN invoice_payment_references refs
           ON refs.invoice_id = i.id AND refs.tenant_id = i.tenant_id
         WHERE i.tenant_id = @tenantId AND i.renteeid = @renteeId
           AND LOWER(i.status) <> 'draft'
         ORDER BY i.createdat DESC, i.id DESC`,
        { tenantId: req.tenantId, renteeId: req.user.id }
      );

      res.json({
        data: rows.map((row) => {
          const { joined_property_id, joined_property_name, joined_property_address, ...invoice } = row;
          return {
            ...invoice,
            properties: joined_property_id
              ? { id: joined_property_id, name: joined_property_name, address: joined_property_address }
              : null
          };
        }),
        error: null
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/invoices/:invoiceId/account', async (req, res, next) => {
    try {
      const invoice = await loadInvoice(req.tenantId, req.params.invoiceId);
      assertInvoiceAccess(req, invoice, false);
      const projection = await buildAccountProjection(req, invoice);
      const delivery = await loadInvoiceDelivery(req.tenantId, invoice.id);
      let issuedDocument = { available: false };
      if (isImmutableInvoiceArchiveEnabledForTenant(req.tenantId) &&
          String(invoice.status || '').toLowerCase() !== 'draft') {
        const pool = await getMssqlPool();
        const {archiveLedger} = createInvoiceArchiveSqlCandidateAdapters({pool,sql});
        const committed = await archiveLedger.loadCommitted({
          tenantId:req.tenantId,invoiceId:invoice.id
        });
        issuedDocument = {
          available: Boolean(committed),
          ...(committed ? {sha256:committed.pdfSha256} : {})
        };
      }
      res.json({
        data: { ...projection, issuedDocument,
          delivery: isTenantRole({ user: req.user, membership: req.membership })
          ? { status: delivery.status } : delivery },
        error: null
      });
    } catch (error) {
      next(error);
    }
  });


  // This is the ONLY customer-facing issued-PDF read entrypoint. Generic
  // storage access rejects /invoices/{id}/issued, and the caller cannot choose
  // a storage path. Distinct from the editable account-summary export.
  router.get('/invoices/:invoiceId/issued-document', async (req, res, next) => {
    try {
      if (!isImmutableInvoiceArchiveEnabledForTenant(req.tenantId)) {
        throw createRequestError(404,
          'Issued PDF archives are not enabled for this workspace.',
          'ISSUED_INVOICE_PDF_NOT_AVAILABLE');
      }
      const invoice = await loadInvoice(req.tenantId, req.params.invoiceId);
      assertInvoiceAccess(req, invoice, false);
      assertInvoiceIssued(invoice);
      const pool = await getMssqlPool();
      const {archiveLedger} = createInvoiceArchiveSqlCandidateAdapters({pool,sql});
      const objectStorage = createIssuedInvoiceR2ArchiveStore();
      const data = await loadVerifiedIssuedInvoiceDocument({
        tenantId:req.tenantId,invoiceId:invoice.id,archiveLedger,objectStorage
      });
      res.set('Cache-Control','private, no-store');
      res.set('X-Content-Type-Options','nosniff');
      res.json({data,error:null});
    } catch (error) { next(error); }
  });

  router.patch('/invoices/:invoiceId/draft', async (req, res, next) => {
    try {
      requireInvoiceManage(req);
      const invoice = await loadInvoice(req.tenantId, req.params.invoiceId);
      requirePropertyScope(req, invoice.propertyid);
      assertDraftInvoice(invoice);

      const dueDate = req.body?.dueDate === undefined ? invoice.duedate : req.body?.dueDate;
      const notes = req.body?.notes === undefined ? invoice.notes : String(req.body?.notes || '').trim() || null;

      const updated = await withManagementWrite({tenantId: req.tenantId, action: async transaction => {
        const updated = await singleTransaction(transaction,
          `UPDATE invoices
           SET duedate = @dueDate,
               notes = @notes,
               updatedat = SYSUTCDATETIME()
           OUTPUT INSERTED.*
           WHERE tenant_id = @tenantId AND id = @invoiceId AND status = 'draft'`,
          {
            tenantId: req.tenantId,
            invoiceId: invoice.id,
            dueDate: dueDate || null,
            notes
          }
        );

        if (!updated) {throw createRequestError(409, 'Invoice changed before the draft could be updated.', 'INVOICE_STATE_CHANGED');}
        await insertLifecycleEvent(transaction, {
          tenantId: req.tenantId, invoiceId: invoice.id, eventType: 'invoice_draft_updated',
          fromStatus: 'draft', toStatus: 'draft', actorUserId: req.user.id
        });
        return updated;
      }});
      res.json({ data: updated, error: null });
    } catch (error) {
      next(error);
    }
  });

  router.post('/invoices/:invoiceId/draft/components', async (req, res, next) => {
    try {
      requireInvoiceManage(req);
      const invoice = await loadInvoice(req.tenantId, req.params.invoiceId);
      requirePropertyScope(req, invoice.propertyid);
      assertDraftInvoice(invoice);

      const componentType = String(req.body?.componentType || 'other').trim().toLowerCase();
      const description = String(req.body?.description || '').trim();
      const amount = Number(req.body?.amount);

      if (!validDraftComponentTypes.has(componentType)) {
        throw createRequestError(400, 'Invalid invoice component type.', 'INVALID_COMPONENT_TYPE');
      }
      if (!description) {
        throw createRequestError(400, 'A description is required.', 'COMPONENT_DESCRIPTION_REQUIRED');
      }
      if (!Number.isFinite(amount) || amount === 0) {
        throw createRequestError(400, 'Amount must be a non-zero number.', 'INVALID_COMPONENT_AMOUNT');
      }
      if (componentType !== 'adjustment' && amount < 0) {
        throw createRequestError(400, 'Only adjustment lines may be negative.', 'INVALID_COMPONENT_AMOUNT');
      }

      const pool = await getMssqlPool();
      const transaction = new sql.Transaction(pool);
      await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      try {
        await assertManagementWrite({tenantId: req.tenantId, transaction});
        const lockedInvoice = await singleTransaction(
          transaction,
          `SELECT TOP 1 * FROM invoices WITH (UPDLOCK, HOLDLOCK)
           WHERE tenant_id = @tenantId AND id = @invoiceId`,
          { tenantId: req.tenantId, invoiceId: invoice.id }
        );
        assertDraftInvoice(lockedInvoice);

        const component = await singleTransaction(
          transaction,
          `INSERT INTO invoice_components (
             tenant_id, invoice_id, component_type, description, amount,
             source_type, source_id, metadata
           ) OUTPUT INSERTED.*
           VALUES (
             @tenantId, @invoiceId, @componentType, @description, @amount,
             'manual_draft', NULL, @metadata
           )`,
          {
            tenantId: req.tenantId,
            invoiceId: invoice.id,
            componentType,
            description,
            amount,
            metadata: JSON.stringify({ addedBy: req.user.id, source: 'draft_review' })
          }
        );

        const updatedInvoice = await recalculateDraftInvoice(transaction, req.tenantId, invoice.id);
        await insertLifecycleEvent(transaction, {
          tenantId: req.tenantId,
          invoiceId: invoice.id,
          eventType: 'invoice_draft_component_added',
          fromStatus: 'draft',
          toStatus: 'draft',
          actorUserId: req.user.id,
          metadata: { componentId: component.id, componentType, amount, description }
        });

        await transaction.commit();
        res.status(201).json({ data: { invoice: updatedInvoice, component }, error: null });
      } catch (error) {
        await transaction.rollback().catch(() => {});
        throw error;
      }
    } catch (error) {
      next(error);
    }
  });

  router.patch('/invoices/:invoiceId/draft/components/:componentId', async (req, res, next) => {
    try {
      requireInvoiceManage(req);
      const invoice = await loadInvoice(req.tenantId, req.params.invoiceId);
      requirePropertyScope(req, invoice.propertyid);
      assertDraftInvoice(invoice);

      const pool = await getMssqlPool();
      const transaction = new sql.Transaction(pool);
      await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      try {
        await assertManagementWrite({tenantId: req.tenantId, transaction});
        const component = await singleTransaction(
          transaction,
          `SELECT TOP 1 * FROM invoice_components WITH (UPDLOCK, HOLDLOCK)
           WHERE tenant_id = @tenantId AND invoice_id = @invoiceId AND id = @componentId`,
          { tenantId: req.tenantId, invoiceId: invoice.id, componentId: req.params.componentId }
        );
        if (!component) {throw createRequestError(404, 'Invoice component not found.', 'COMPONENT_NOT_FOUND');}

        const description = req.body?.description === undefined
          ? component.description
          : String(req.body.description || '').trim();
        const amount = req.body?.amount === undefined ? Number(component.amount) : Number(req.body.amount);

        if (!description) {throw createRequestError(400, 'A description is required.', 'COMPONENT_DESCRIPTION_REQUIRED');}
        if (!Number.isFinite(amount) || amount === 0) {throw createRequestError(400, 'Amount must be a non-zero number.', 'INVALID_COMPONENT_AMOUNT');}
        if (String(component.component_type).toLowerCase() !== 'adjustment' && amount < 0) {
          throw createRequestError(400, 'Only adjustment lines may be negative.', 'INVALID_COMPONENT_AMOUNT');
        }

        const updatedComponent = await singleTransaction(
          transaction,
          `UPDATE invoice_components
           SET description = @description,
               amount = @amount
           OUTPUT INSERTED.*
           WHERE tenant_id = @tenantId AND invoice_id = @invoiceId AND id = @componentId`,
          {
            tenantId: req.tenantId,
            invoiceId: invoice.id,
            componentId: component.id,
            description,
            amount
          }
        );

        const updatedInvoice = await recalculateDraftInvoice(transaction, req.tenantId, invoice.id);
        await insertLifecycleEvent(transaction, {
          tenantId: req.tenantId,
          invoiceId: invoice.id,
          eventType: 'invoice_draft_component_updated',
          fromStatus: 'draft',
          toStatus: 'draft',
          actorUserId: req.user.id,
          metadata: {
            componentId: component.id,
            sourceType: component.source_type || null,
            previousAmount: Number(component.amount),
            amount,
            description
          }
        });

        await transaction.commit();
        res.json({ data: { invoice: updatedInvoice, component: updatedComponent }, error: null });
      } catch (error) {
        await transaction.rollback().catch(() => {});
        throw error;
      }
    } catch (error) {
      next(error);
    }
  });

  router.delete('/invoices/:invoiceId/draft/components/:componentId', async (req, res, next) => {
    try {
      requireInvoiceManage(req);
      const invoice = await loadInvoice(req.tenantId, req.params.invoiceId);
      requirePropertyScope(req, invoice.propertyid);
      assertDraftInvoice(invoice);

      const pool = await getMssqlPool();
      const transaction = new sql.Transaction(pool);
      await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      try {
        await assertManagementWrite({tenantId: req.tenantId, transaction});
        const component = await singleTransaction(
          transaction,
          `SELECT TOP 1 * FROM invoice_components WITH (UPDLOCK, HOLDLOCK)
           WHERE tenant_id = @tenantId AND invoice_id = @invoiceId AND id = @componentId`,
          { tenantId: req.tenantId, invoiceId: invoice.id, componentId: req.params.componentId }
        );
        if (!component) {throw createRequestError(404, 'Invoice component not found.', 'COMPONENT_NOT_FOUND');}

        if (String(component.source_type || '').toLowerCase() === 'utility_reading' && component.source_id) {
          await queryTransaction(
            transaction,
            `UPDATE utility_readings
             SET invoice_id = NULL,
                 billing_status = 'pending_invoice',
                 invoiced_date = NULL,
                 updatedat = SYSUTCDATETIME()
             WHERE tenant_id = @tenantId AND id = @sourceId AND invoice_id = @invoiceId`,
            { tenantId: req.tenantId, sourceId: component.source_id, invoiceId: invoice.id }
          );
        }

        if (String(component.source_type || '').toLowerCase() === 'tenancy_billing_adjustment' && component.source_id) {
          await queryTransaction(
            transaction,
            `UPDATE tenancy_billing_adjustments
             SET invoice_id = NULL
             WHERE tenant_id = @tenantId AND id = @sourceId AND invoice_id = @invoiceId`,
            { tenantId: req.tenantId, sourceId: component.source_id, invoiceId: invoice.id }
          );
        }

        await queryTransaction(
          transaction,
          `DELETE FROM invoice_components
           WHERE tenant_id = @tenantId AND invoice_id = @invoiceId AND id = @componentId`,
          { tenantId: req.tenantId, invoiceId: invoice.id, componentId: component.id }
        );

        const updatedInvoice = await recalculateDraftInvoice(transaction, req.tenantId, invoice.id);
        await insertLifecycleEvent(transaction, {
          tenantId: req.tenantId,
          invoiceId: invoice.id,
          eventType: 'invoice_draft_component_removed',
          fromStatus: 'draft',
          toStatus: 'draft',
          actorUserId: req.user.id,
          metadata: {
            componentId: component.id,
            sourceType: component.source_type || null,
            sourceId: component.source_id || null,
            amount: Number(component.amount)
          }
        });

        await transaction.commit();
        res.json({ data: { invoice: updatedInvoice, removedComponentId: component.id }, error: null });
      } catch (error) {
        await transaction.rollback().catch(() => {});
        throw error;
      }
    } catch (error) {
      next(error);
    }
  });

  // Durable attempt records precede all external mail requests. A crash after
  // committing an attempted event leaves an UNKNOWN outcome, not a retryable
  // draft or an automatic duplicate invitation.
  const deliverIssuedInvoice = async (req, invoice) => {
    let outcome, provider = null, providerRequestStarted = false;
    try {
      // Re-read the authoritative invoice and only its own components.
      // One PDF per controlled delivery attempt; failure happens before the
      // external provider request and never sends an attachment-less invoice.
      const [paymentInstructions, components, issuedInvoice] = await Promise.all([
        loadIssuedPaymentInstructions(req.tenantId, invoice.id),
        loadInvoiceComponents(req.tenantId, invoice.id),
        loadInvoice(req.tenantId, invoice.id)
      ]);
      if (String(issuedInvoice.status).toLowerCase() === 'draft') {
        throw createRequestError(409, 'Cannot attach a draft invoice.', 'INVOICE_PDF_GENERATION_FAILED');
      }
      const issuedEvent=await runSingleQuery(
        "SELECT TOP 1 metadata FROM billing_lifecycle_events WHERE tenant_id=@tenantId AND invoice_id=@invoiceId AND event_type='invoice_issued' ORDER BY createdat DESC,id DESC",
        {tenantId:req.tenantId,invoiceId:invoice.id});
      issuedInvoice.firstRentPaid=Number(JSON.parse(issuedEvent?.metadata||'{}')?.firstRentPaid||0);
      const attachment = isImmutableInvoiceArchiveEnabledForTenant(req.tenantId)
        ? await prepareImmutableIssuedInvoiceAttachment({
            tenantId:req.tenantId, invoiceId:issuedInvoice.id,
            actorUserId:req.user.id, pool:await getMssqlPool(), sql
          })
        : await createIssuedInvoicePdfAttachment({
            invoice: issuedInvoice, components, paymentInstructions
          });
      // The server-selected issue-time recipient must survive the fresh
      // invoice read. Otherwise an operator-approved historical resend could
      // silently target an edited renter email instead.
      const recipientEmail = String(invoice.rentee_email || issuedInvoice.rentee_email || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
        throw createRequestError(409, 'No valid recipient for this issued invoice.', 'EMAIL_RECIPIENT_MISSING');
      }
      // Finish every local operation before crossing the email provider
      // boundary. A definite pre-send failure can be retried safely; a
      // failed call after this point can have reached the recipient.
      const emailPayload = {
        ...makeInvoiceEmail({ ...issuedInvoice, rentee_email: recipientEmail, paymentInstructions }),
        attachments: [attachment]
      };
      providerRequestStarted = true;
      const result = await sendInvoiceEmail(emailPayload);
      if (result?.accepted === false || result?.success === false) {
        throw createRequestError(502, 'Email provider did not accept this invoice.', 'EMAIL_PROVIDER_REJECTED');
      }
      provider = result?.provider || null;
      outcome = 'accepted';
    } catch (error) {
      outcome = classifyInvoiceDeliveryAttemptError(error, providerRequestStarted);
    }
    await appendInvoiceDeliveryEvent({
      tenantId: req.tenantId, invoiceId: invoice.id,
      actorUserId: req.user.id,
      eventType: outcome === 'accepted' ? DELIVERY_EVENTS.accepted :
        outcome === 'failed' ? DELIVERY_EVENTS.failed : DELIVERY_EVENTS.unknown,
      metadata: { provider, result: outcome }
    });
    return { status: outcome, canRetry: outcome === 'failed' };
  };

  router.post('/invoices/:invoiceId/issue', async (req, res, next) => {
    try {
      requireInvoiceManage(req);
      const invoice = await loadInvoice(req.tenantId, req.params.invoiceId);
      requirePropertyScope(req, invoice.propertyid);
      assertDraftInvoice(invoice);
      const components = await loadInvoiceComponents(req.tenantId, invoice.id);
      const totalAmount = Math.round(components.reduce(
        (sum, item) => sum + Number(item.amount || 0), 0
      ) * 100) / 100;
      if (!components.length || totalAmount <= 0) {
        throw createRequestError(409, 'A draft must contain a positive billable total.', 'EMPTY_DRAFT_INVOICE');
      }
      if (!invoice.rentee_email) {
        throw createRequestError(409, 'A renter email is required.', 'INVOICE_RECIPIENT_EMAIL_REQUIRED');
      }
      // Fail before any invoice change if durable write-once R2 is absent.
      // The schema gate remains independently controlled by production rollout.
      const immutableArchive = isImmutableInvoiceArchiveEnabledForTenant(req.tenantId);
      if (immutableArchive) {createIssuedInvoiceR2ArchiveStore();}
      const pool = await getMssqlPool();
      const tx = new sql.Transaction(pool);
      await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      let issued;
      let paymentReference;
      try {
        await assertManagementWrite({tenantId: req.tenantId, transaction: tx});
        const locked = await singleTransaction(tx,
          'SELECT TOP 1 * FROM invoices WITH (UPDLOCK, HOLDLOCK) WHERE tenant_id=@tenantId AND id=@invoiceId',
          { tenantId: req.tenantId, invoiceId: invoice.id });
        assertDraftInvoice(locked);
        const chargeRows=await queryTransaction(tx,
          'SELECT * FROM invoice_components WITH(HOLDLOCK) WHERE tenant_id=@tenantId AND invoice_id=@invoiceId ORDER BY createdat,component_type,id',
          {tenantId:req.tenantId,invoiceId:invoice.id});
        // A draft header may lag behind its editable components. Compare the
        // actual charges reviewed above, then issue their recomputed total.
        const byId=rows=>[...rows].sort((a,b)=>String(a.id).localeCompare(String(b.id)));
        if (JSON.stringify(byId(chargeRows))!==JSON.stringify(byId(components))) {
          throw createRequestError(409,'Review the updated charges before issuing.','INVOICE_STATE_CHANGED');
        }
        const credit=await reconcileFirstRent(tx,queryTransaction,locked,chargeRows,totalAmount);
        const firstRentPaid=Number(credit?.amount||0);
        const status=firstRentPaid===totalAmount?'paid':'pending';
        paymentReference = await allocateInvoicePaymentReference({
          transaction: tx, sql, tenantId: req.tenantId, invoiceId: invoice.id,
          actorUserId: req.user.id, source: 'invoice_issue'
        });
        issued = await singleTransaction(tx,
          `UPDATE invoices
           SET status=@status, totalamount=@totalAmount,
               paymentdate=CASE WHEN @status='paid' THEN @paidAt ELSE paymentdate END,
               issued_at=SYSUTCDATETIME(), issued_by=@issuedBy,
               updatedat=SYSUTCDATETIME()
           OUTPUT INSERTED.*
           WHERE tenant_id=@tenantId AND id=@invoiceId AND status='draft'`,
          { tenantId: req.tenantId, invoiceId: invoice.id, totalAmount, issuedBy: req.user.id, status,paidAt:credit?.paymentdate||null });
        if (!issued) {throw createRequestError(409,'Invoice changed before issue.','INVOICE_STATE_CHANGED');}
        if (credit) {
          await issueReceipt(tx,{tenantId:req.tenantId,invoice:issued,payment:credit,actorUserId:req.user.id});
        }
        const configuredBank = await singleTransaction(tx,
          `SELECT p.bank_name AS property_bank_name, p.bank_branch AS property_bank_branch,
                  p.bank_account_number AS property_bank_account_number,
                  u.bank_name AS unit_bank_name, u.bank_branch AS unit_bank_branch,
                  u.bank_account_number AS unit_bank_account_number
           FROM properties p
           LEFT JOIN agreements a ON a.id=@agreementId AND a.tenant_id=p.tenant_id
           LEFT JOIN property_units u ON u.id=a.unitid AND u.tenant_id=p.tenant_id AND u.propertyid=p.id
           WHERE p.id=@propertyId AND p.tenant_id=@tenantId`,
          {tenantId:req.tenantId, propertyId:invoice.propertyid, agreementId:invoice.agreementid});
        const paymentInstructions = captureInvoiceBankDetails(configuredBank);
        // Capture the full verified legal issuer, payee, charges and design
        // within the same SERIALIZABLE invoice-issue transaction. Missing or
        // inconsistent master data rolls the entire invoice issue back.
        const documentEvidence = immutableArchive
          ? await captureInvoiceIssuanceSnapshotCandidate({
              transaction:tx,sql,tenantId:req.tenantId,
              invoiceId:invoice.id,paymentReference,firstRentPaid
            })
          : null;
        await insertLifecycleEvent(tx, {
          tenantId: req.tenantId, invoiceId: invoice.id,
          eventType: 'invoice_issued', fromStatus:'draft', toStatus:status,
          actorUserId: req.user.id, metadata: { componentCount: components.length, totalAmount,
            firstRentPaid, paymentInstructions, paymentReference,
            invoiceRecipientEmail: invoice.rentee_email,
            ...(documentEvidence || {}) }
        });
        await insertLifecycleEvent(tx, {
          tenantId: req.tenantId, invoiceId: invoice.id,
          eventType: DELIVERY_EVENTS.attempted, actorUserId:req.user.id
        });
        await tx.commit();
      } catch (error) {
        await tx.rollback().catch(() => {});
        throw error;
      }
      const completeInvoice = { ...issued, payment_reference: paymentReference, rentee_email: invoice.rentee_email,
        billingperiod: invoice.billingperiod, duedate: invoice.duedate };
      const delivery = await deliverIssuedInvoice(req, completeInvoice);
      res.json({ data: { invoice: { ...issued, payment_reference: paymentReference }, delivery }, error: null });
    } catch (error) { next(error); }
  });

  // A retry is permitted only after an unambiguous provider rejection. An
  // attempted-but-unresolved request can already have reached the mailbox:
  // never automatically send it a second time.
  router.post('/invoices/:invoiceId/retry-delivery', async (req, res, next) => {
    try {
      requireInvoiceManage(req);
      const invoice = await loadInvoice(req.tenantId, req.params.invoiceId);
      requirePropertyScope(req, invoice.propertyid);
      assertInvoiceIssued(invoice);
      const tx = new sql.Transaction(await getMssqlPool());
      await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      try {
        await assertManagementWrite({tenantId: req.tenantId, transaction: tx});
        await singleTransaction(tx,
          'SELECT TOP 1 id FROM invoices WITH (UPDLOCK, HOLDLOCK) WHERE tenant_id=@tenantId AND id=@invoiceId',
          { tenantId: req.tenantId, invoiceId: invoice.id });
        const last = await singleTransaction(tx,
          `SELECT TOP 1 event_type FROM billing_lifecycle_events
           WHERE tenant_id=@tenantId AND invoice_id=@invoiceId
           AND event_type IN ('invoice_email_attempted','invoice_email_accepted',
             'invoice_email_failed','invoice_email_unknown')
           ORDER BY createdat DESC, id DESC`,
          { tenantId: req.tenantId, invoiceId: invoice.id });
        if (last?.event_type !== DELIVERY_EVENTS.failed) {
          throw createRequestError(409, 'The email outcome is not eligible for retry.', 'INVOICE_EMAIL_RETRY_BLOCKED');
        }
        await insertLifecycleEvent(tx, {
          tenantId: req.tenantId, invoiceId: invoice.id,
          eventType: DELIVERY_EVENTS.attempted, actorUserId: req.user.id
        });
        await tx.commit();
      } catch (error) {
        await tx.rollback().catch(() => {});
        throw error;
      }
      const delivery = await deliverIssuedInvoice(req, invoice);
      res.json({ data: { invoice, delivery }, error: null });
    } catch (error) { next(error); }
  });

  // A manually requested second email for an already issued invoice, never
  // a second invoice. Explicit action and per-command key prevent accidental
  // double clicks; tenant/invoice authorization is server-side.
  router.post('/invoices/:invoiceId/resend', async (req, res, next) => {
    try {
      requireInvoiceManage(req);
      const invoice = await loadInvoice(req.tenantId, req.params.invoiceId);
      requirePropertyScope(req, invoice.propertyid);
      assertInvoiceIssued(invoice);
      const confirmation = String(req.body?.confirmation || '');
      const resendRequestId = String(req.body?.resendRequestId || '');
      if (confirmation !== 'RESEND-ISSUED-INVOICE'
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(resendRequestId)) {
        throw createRequestError(400, 'Confirm the issued invoice resend with a unique request ID.', 'INVOICE_RESEND_CONFIRMATION_REQUIRED');
      }
      const tx = new sql.Transaction(await getMssqlPool());
      await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      let targetEmail;
      try {
        await assertManagementWrite({tenantId: req.tenantId, transaction: tx});
        const locked = await singleTransaction(tx,
          'SELECT TOP 1 * FROM invoices WITH (UPDLOCK, HOLDLOCK) WHERE tenant_id=@tenantId AND id=@invoiceId',
          { tenantId: req.tenantId, invoiceId: invoice.id });
        if (!locked) {throw createRequestError(404, 'Invoice not found.', 'INVOICE_NOT_FOUND');}
        assertInvoiceIssued(locked);

        const duplicate = await singleTransaction(tx,
          'SELECT TOP 1 id FROM billing_lifecycle_events ' +
          'WHERE tenant_id=@tenantId AND invoice_id=@invoiceId AND event_type=@attempted ' +
          "AND ISJSON(metadata)=1 AND JSON_VALUE(metadata, '$.resendRequestId')=@resendRequestId",
          { tenantId:req.tenantId, invoiceId:invoice.id,
            attempted:DELIVERY_EVENTS.attempted, resendRequestId });
        if (duplicate) {throw createRequestError(409, 'This resend command was already processed.', 'INVOICE_RESEND_DUPLICATE');}

        const last = await singleTransaction(tx,
          'SELECT TOP 1 event_type FROM billing_lifecycle_events ' +
          'WHERE tenant_id=@tenantId AND invoice_id=@invoiceId ' +
          "AND event_type IN ('invoice_email_attempted','invoice_email_accepted'," +
          "'invoice_email_failed','invoice_email_unknown') " +
          'ORDER BY createdat DESC, id DESC',
          { tenantId:req.tenantId,invoiceId:invoice.id });
        if (last?.event_type !== DELIVERY_EVENTS.accepted) {
          throw createRequestError(409,
            'Resend requires a previously accepted invoice email. Resolve unknown delivery before resending; use retry for rejected emails.',
            'INVOICE_RESEND_REQUIRES_ACCEPTED_DELIVERY');
        }
        const issuance = await singleTransaction(tx,
          'SELECT TOP 1 metadata FROM billing_lifecycle_events ' +
          "WHERE tenant_id=@tenantId AND invoice_id=@invoiceId AND event_type='invoice_issued' " +
          'ORDER BY createdat DESC, id DESC',
          { tenantId:req.tenantId,invoiceId:invoice.id });
        let issuanceMetadata = null;
        try { issuanceMetadata = issuance?.metadata ? JSON.parse(issuance.metadata) : null; }
        catch { /* historical issue without valid snapshot */ }
        const issueEmail = String(issuanceMetadata?.invoiceRecipientEmail || '').trim();
        // Historic issues lack a recipient snapshot. Use the linked tenant's
        // current email, never a caller-supplied address.
        targetEmail = issueEmail || String(invoice.rentee_email || '').trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
          throw createRequestError(409, 'Invoice has no usable recipient email.', 'INVOICE_RESEND_RECIPIENT_MISSING');
        }
        await insertLifecycleEvent(tx, {
          tenantId:req.tenantId,invoiceId:invoice.id,
          eventType:DELIVERY_EVENTS.attempted,actorUserId:req.user.id,
          metadata: {
            action:'manual_resend',resendRequestId,
            reason:'staff_requested_invoice_copy',
            recipientSource:issueEmail ? 'issue_snapshot' : 'legacy_linked_renter'
          }
        });
        await tx.commit();
      } catch (error) {
        await tx.rollback().catch(() => {});
        throw error;
      }
      // Reuse the unchanged issued invoice, its itemization and its retained
      // issue-time bank snapshot; only a new delivery attempt is appended.
      const delivery = await deliverIssuedInvoice(req, {
        ...invoice, rentee_email: targetEmail
      });
      res.json({ data: {
        invoice, delivery, action:'manual_resend', recipient:targetEmail
      }, error:null });
    } catch (error) { next(error); }
  });


  // Staff-authorized supplementary bank reference for one historical
  // invoice. Does NOT reissue it, rewrite invoices/payments/receipts, adopt
  // current banking settings, produce a PDF, or contact an email provider.
  router.post('/invoices/:invoiceId/supplement-reference', async (req, res, next) => {
    try {
      requireInvoiceManage(req);
      const invoice = await loadInvoice(req.tenantId, req.params.invoiceId);
      requirePropertyScope(req, invoice.propertyid);
      const reason = String(req.body?.reason || '').trim();
      if (req.body?.confirmation !== 'ASSIGN-LEGACY-INVOICE-REFERENCE'
        || reason.length < 10 || reason.length > 500) {
        throw createRequestError(400,
          'Confirm assignment and provide a reason between 10 and 500 characters.',
          'LEGACY_REFERENCE_CONFIRMATION_REQUIRED');
      }

      const transaction = new sql.Transaction(await getMssqlPool());
      await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      try {
        await assertManagementWrite({tenantId: req.tenantId, transaction});
        const lockedInvoice = await singleTransaction(transaction,
          'SELECT TOP 1 * FROM invoices WITH (UPDLOCK, HOLDLOCK) WHERE tenant_id=@tenantId AND id=@invoiceId',
          { tenantId: req.tenantId, invoiceId: invoice.id });
        if (!lockedInvoice) {throw createRequestError(404, 'Invoice not found.', 'INVOICE_NOT_FOUND');}
        requirePropertyScope(req, lockedInvoice.propertyid);

        // Keep payment checks atomic with reference allocation. An invoice
        // with pending proof or verified/partial payment cannot be supplemented.
        const payments = await queryTransaction(transaction,
          'SELECT amount, status FROM payments WITH (UPDLOCK, HOLDLOCK) WHERE tenant_id=@tenantId AND invoiceid=@invoiceId',
          { tenantId: req.tenantId, invoiceId: lockedInvoice.id });
        const existing = await singleTransaction(transaction,
          'SELECT payment_reference FROM dbo.invoice_payment_references WITH (UPDLOCK, HOLDLOCK) WHERE tenant_id=@tenantId AND invoice_id=@invoiceId',
          { tenantId: req.tenantId, invoiceId: lockedInvoice.id });
        const outstandingBalance = calculateOutstandingBalance(lockedInvoice.totalamount, payments);
        if (!isLegacyInvoiceReferenceEligible({
          invoice: { ...lockedInvoice, payment_reference: existing?.payment_reference || null },
          payments,
          outstandingBalance
        })) {
          throw createRequestError(409,
            'This invoice is already referenced, paid, being paid, or otherwise ineligible.',
            'LEGACY_REFERENCE_NOT_ELIGIBLE');
        }

        const paymentReference = await allocateInvoicePaymentReference({
          transaction, sql, tenantId: req.tenantId, invoiceId: lockedInvoice.id,
          actorUserId: req.user.id, source: 'manual_supplement'
        });
        await insertLifecycleEvent(transaction, {
          tenantId: req.tenantId, invoiceId: lockedInvoice.id,
          eventType: 'invoice_reference_supplemented',
          fromStatus: lockedInvoice.status, toStatus: lockedInvoice.status,
          actorUserId: req.user.id,
          metadata: {
            paymentReference, source: 'manual_supplement', reason,
            outstandingAtAssignment: outstandingBalance,
            originalInvoiceUnchanged: true, notificationSent: false
          }
        });
        await transaction.commit();
        res.status(201).json({
          data: {
            invoiceId: lockedInvoice.id, payment_reference: paymentReference,
            source: 'manual_supplement', notificationSent: false
          },
          error: null
        });
      } catch (error) {
        await transaction.rollback().catch(() => {});
        throw error;
      }
    } catch (error) {
      next(error);
    }
  });

  router.post('/invoices/:invoiceId/payment-proof', async (req, res, next) => {
    try {
      if (!isTenantRole({ user: req.user, membership: req.membership })) {
        throw createRequestError(403, 'Tenant portal access is required to submit payment proof.', 'TENANT_PORTAL_REQUIRED');
      }

      const invoice = await loadInvoice(req.tenantId, req.params.invoiceId);
      assertInvoiceAccess(req, invoice, false);
      const proofUrl = String(req.body?.proofUrl || '').trim();
      if (!proofUrl) {throw createRequestError(400, 'proofUrl is required.', 'PAYMENT_PROOF_REQUIRED');}
      await verifyStoredPaymentProof({ proofUrl, tenantId: req.tenantId, invoiceId: invoice.id,
        readObject: (bucket, path) => getStorageDriver().getObject(bucket, path) });

      const payments = await loadPayments(req.tenantId, invoice.id);
      const outstandingBalance = calculateOutstandingBalance(invoice.totalamount, payments);
      const hasPendingPayment = payments.some((payment) => String(payment.status).toLowerCase() === PAYMENT_STATUS.PENDING);
      if (!canSubmitPaymentProof({ invoiceStatus: invoice.status, outstandingBalance, hasPendingPayment })) {
        throw createRequestError(409, 'A payment proof cannot be submitted for this invoice in its current state.', 'PAYMENT_SUBMISSION_BLOCKED');
      }

      const requestedAmount = req.body?.amount === undefined ? outstandingBalance : Number(req.body.amount);
      if (!Number.isFinite(requestedAmount) || requestedAmount <= 0 || requestedAmount > outstandingBalance) {
        throw createRequestError(400, 'Payment amount must be greater than zero and cannot exceed the outstanding balance.', 'INVALID_PAYMENT_AMOUNT');
      }

      const pool = await getMssqlPool();
      const transaction = new sql.Transaction(pool);
      await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      try {
        await assertManagementWrite({tenantId: req.tenantId, transaction});
        const lockedInvoice = await singleTransaction(
          transaction,
          `SELECT TOP 1 * FROM invoices WITH (UPDLOCK, HOLDLOCK)
           WHERE tenant_id = @tenantId AND id = @invoiceId`,
          { tenantId: req.tenantId, invoiceId: invoice.id }
        );
        if (!lockedInvoice) {throw createRequestError(404, 'Invoice not found.', 'INVOICE_NOT_FOUND');}

        const lockedPayments = await queryTransaction(
          transaction,
          `SELECT * FROM payments WITH (UPDLOCK, HOLDLOCK)
           WHERE tenant_id = @tenantId AND invoiceid = @invoiceId`,
          { tenantId: req.tenantId, invoiceId: invoice.id }
        );
        const lockedOutstanding = calculateOutstandingBalance(lockedInvoice.totalamount, lockedPayments);
        const pending = lockedPayments.find((payment) => String(payment.status).toLowerCase() === PAYMENT_STATUS.PENDING);
        if (!canSubmitPaymentProof({
          invoiceStatus: lockedInvoice.status,
          outstandingBalance: lockedOutstanding,
          hasPendingPayment: Boolean(pending)
        })) {
          throw createRequestError(409, 'A payment proof cannot be submitted for this invoice in its current state.', 'PAYMENT_SUBMISSION_BLOCKED');
        }
        if (requestedAmount > lockedOutstanding) {
          throw createRequestError(409, 'The outstanding balance changed before this payment was submitted.', 'PAYMENT_EXCEEDS_OUTSTANDING_BALANCE');
        }

        const payment = await singleTransaction(
          transaction,
          `INSERT INTO payments (
             tenant_id, invoiceid, propertyid, renteeid, amount, paymentmethod,
             transactionreference, paymentdate, status, notes, proofurl,
             submitted_by, submitted_at
           ) OUTPUT INSERTED.*
           VALUES (
             @tenantId, @invoiceId, @propertyId, @renteeId, @amount, @paymentMethod,
             @transactionReference, @paymentDate, 'pending', @notes, @proofUrl,
             @submittedBy, SYSUTCDATETIME()
           )`,
          {
            tenantId: req.tenantId,
            invoiceId: invoice.id,
            propertyId: invoice.propertyid,
            renteeId: invoice.renteeid,
            amount: requestedAmount,
            paymentMethod: req.body?.paymentMethod || null,
            transactionReference: req.body?.transactionReference || null,
            paymentDate: req.body?.paymentDate || new Date().toISOString(),
            notes: req.body?.notes || null,
            proofUrl,
            submittedBy: req.user.id
          }
        );

        await queryTransaction(
          transaction,
          `UPDATE invoices
           SET status = 'verification_pending', paymentproofurl = @proofUrl,
               paymentdate = @paymentDate, updatedat = SYSUTCDATETIME()
           WHERE tenant_id = @tenantId AND id = @invoiceId`,
          {
            tenantId: req.tenantId,
            invoiceId: invoice.id,
            proofUrl,
            paymentDate: payment.paymentdate || new Date().toISOString()
          }
        );

        await insertLifecycleEvent(transaction, {
          tenantId: req.tenantId,
          invoiceId: invoice.id,
          paymentId: payment.id,
          eventType: 'payment_submitted',
          fromStatus: lockedInvoice.status,
          toStatus: 'verification_pending',
          actorUserId: req.user.id,
          metadata: { amount: requestedAmount }
        });

        await transaction.commit();
        const refreshed = await loadInvoice(req.tenantId, invoice.id);
        res.status(201).json({ data: { invoice: refreshed, payment }, error: null });
      } catch (error) {
        await transaction.rollback().catch(() => {});
        throw error;
      }
    } catch (error) {
      next(error);
    }
  });

  router.post('/invoices/:invoiceId/verify-payment', async (req, res, next) => {
    try {
      requirePaymentManage(req);
      const approved = req.body?.approved;
      if (typeof approved !== 'boolean') {
        throw createRequestError(400, 'Choose whether to approve or reject this payment.', 'PAYMENT_DECISION_BOOLEAN_REQUIRED');
      }
      const invoice = await loadInvoice(req.tenantId, req.params.invoiceId);
      requirePropertyScope(req, invoice.propertyid);
      const notes = String(req.body?.notes || '').trim();
      if (!approved && !notes) {
        throw createRequestError(400, 'A rejection reason is required.', 'PAYMENT_REJECTION_REASON_REQUIRED');
      }

      const pool = await getMssqlPool();
      const transaction = new sql.Transaction(pool);
      await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      try {
        await assertManagementWrite({tenantId: req.tenantId, transaction});
        const lockedInvoice = await singleTransaction(
          transaction,
          `SELECT TOP 1 * FROM invoices WITH (UPDLOCK, HOLDLOCK)
           WHERE tenant_id = @tenantId AND id = @invoiceId`,
          { tenantId: req.tenantId, invoiceId: invoice.id }
        );
        if (!lockedInvoice) {throw createRequestError(404, 'Invoice not found.', 'INVOICE_NOT_FOUND');}

        const payment = await singleTransaction(
          transaction,
          `SELECT TOP 1 * FROM payments WITH (UPDLOCK, HOLDLOCK)
           WHERE tenant_id = @tenantId AND invoiceid = @invoiceId AND status = 'pending'
           ORDER BY createdat DESC`,
          { tenantId: req.tenantId, invoiceId: invoice.id }
        );
        if (!payment) {throw createRequestError(409, 'No payment is awaiting verification for this invoice.', 'NO_PENDING_PAYMENT');}

        if (approved) {
          const otherPayments = await queryTransaction(
            transaction,
            `SELECT * FROM payments WITH (UPDLOCK, HOLDLOCK)
             WHERE tenant_id = @tenantId AND invoiceid = @invoiceId AND id <> @paymentId`,
            { tenantId: req.tenantId, invoiceId: invoice.id, paymentId: payment.id }
          );
          const outstandingBeforeApproval = calculateOutstandingBalance(lockedInvoice.totalamount, otherPayments);
          if (Number(payment.amount) > outstandingBeforeApproval) {
            throw createRequestError(
              409,
              'This payment exceeds the invoice balance remaining after other verified payments.',
              'PAYMENT_EXCEEDS_OUTSTANDING_BALANCE'
            );
          }
        }

        const newPaymentStatus = approved ? PAYMENT_STATUS.VERIFIED : PAYMENT_STATUS.REJECTED;
        const updatedPayment = await singleTransaction(
          transaction,
          `UPDATE payments
           SET status = @status,
               verified_by = @verifiedBy,
               verified_at = SYSUTCDATETIME(),
               rejection_reason = @rejectionReason,
               notes = CASE WHEN @notes IS NULL OR @notes = '' THEN notes ELSE @notes END,
               updatedat = SYSUTCDATETIME()
           OUTPUT INSERTED.*
           WHERE tenant_id = @tenantId AND id = @paymentId AND status = 'pending'`,
          {
            tenantId: req.tenantId,
            paymentId: payment.id,
            status: newPaymentStatus,
            verifiedBy: req.user.id,
            rejectionReason: approved ? null : notes,
            notes: notes || null
          }
        );
        if (!updatedPayment) {throw createRequestError(409, 'This payment has already been processed.', 'PAYMENT_ALREADY_PROCESSED');}

        let receipt = null;
        if (approved) {
          receipt = await issueReceipt(transaction, {
            tenantId: req.tenantId,
            invoice: lockedInvoice,
            payment: updatedPayment,
            actorUserId: req.user.id
          });
        }

        const allPayments = await queryTransaction(
          transaction,
          `SELECT * FROM payments WHERE tenant_id = @tenantId AND invoiceid = @invoiceId`,
          { tenantId: req.tenantId, invoiceId: invoice.id }
        );
        const nextInvoiceStatus = getInvoiceStatusAfterVerification({
          invoiceAmount: lockedInvoice.totalamount,
          payments: allPayments,
          dueDate: lockedInvoice.duedate
        });

        await queryTransaction(
          transaction,
          `UPDATE invoices
           SET status = @status,
               paymentdate = CASE WHEN @status = 'paid' THEN COALESCE(paymentdate, SYSUTCDATETIME()) ELSE paymentdate END,
               updatedat = SYSUTCDATETIME()
           WHERE tenant_id = @tenantId AND id = @invoiceId`,
          { tenantId: req.tenantId, invoiceId: invoice.id, status: nextInvoiceStatus }
        );

        await insertLifecycleEvent(transaction, {
          tenantId: req.tenantId,
          invoiceId: invoice.id,
          paymentId: payment.id,
          eventType: approved ? 'payment_verified' : 'payment_rejected',
          fromStatus: lockedInvoice.status,
          toStatus: nextInvoiceStatus,
          actorUserId: req.user.id,
          metadata: { amount: Number(updatedPayment.amount), notes: notes || null, receiptId: receipt?.id || null }
        });

        await transaction.commit();
        const refreshed = await loadInvoice(req.tenantId, invoice.id);
        res.json({ data: { invoice: refreshed, payment: updatedPayment, receipt }, error: null });
      } catch (error) {
        await transaction.rollback().catch(() => {});
        throw error;
      }
    } catch (error) {
      next(error);
    }
  });

  router.post('/invoices/:invoiceId/manual-payment', async (req, res, next) => {
    try {
      requirePaymentManage(req);
      const invoice = await loadInvoice(req.tenantId, req.params.invoiceId);
      requirePropertyScope(req, invoice.propertyid);
      assertInvoiceIssued(invoice);

      const pool = await getMssqlPool();
      const transaction = new sql.Transaction(pool);
      await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      try {
        await assertManagementWrite({tenantId: req.tenantId, transaction});
        const lockedInvoice = await singleTransaction(
          transaction,
          `SELECT TOP 1 * FROM invoices WITH (UPDLOCK, HOLDLOCK)
           WHERE tenant_id = @tenantId AND id = @invoiceId`,
          { tenantId: req.tenantId, invoiceId: invoice.id }
        );
        if (!lockedInvoice) {throw createRequestError(404, 'Invoice not found.', 'INVOICE_NOT_FOUND');}

        const lockedPayments = await queryTransaction(
          transaction,
          `SELECT * FROM payments WITH (UPDLOCK, HOLDLOCK)
           WHERE tenant_id = @tenantId AND invoiceid = @invoiceId`,
          { tenantId: req.tenantId, invoiceId: invoice.id }
        );
        const pending = lockedPayments.find((payment) => String(payment.status).toLowerCase() === PAYMENT_STATUS.PENDING);
        if (pending) {
          throw createRequestError(
            409,
            'A tenant payment is awaiting verification. Verify or reject it before recording a manual payment.',
            'PAYMENT_ALREADY_PENDING'
          );
        }

        const outstanding = calculateOutstandingBalance(lockedInvoice.totalamount, lockedPayments);
        const amount = req.body?.amount === undefined ? outstanding : Number(req.body.amount);
        if (!Number.isFinite(amount) || amount <= 0 || amount > outstanding) {
          throw createRequestError(400, 'Payment amount must be greater than zero and cannot exceed the outstanding balance.', 'INVALID_PAYMENT_AMOUNT');
        }

        const payment = await singleTransaction(
          transaction,
          `INSERT INTO payments (
             tenant_id, invoiceid, propertyid, renteeid, amount, paymentmethod,
             transactionreference, paymentdate, status, notes, submitted_by,
             submitted_at, verified_by, verified_at
           ) OUTPUT INSERTED.*
           VALUES (
             @tenantId, @invoiceId, @propertyId, @renteeId, @amount, @paymentMethod,
             @transactionReference, @paymentDate, 'verified', @notes, @actorUserId,
             SYSUTCDATETIME(), @actorUserId, SYSUTCDATETIME()
           )`,
          {
            tenantId: req.tenantId,
            invoiceId: invoice.id,
            propertyId: invoice.propertyid,
            renteeId: invoice.renteeid,
            amount,
            paymentMethod: req.body?.paymentMethod || 'manual',
            transactionReference: req.body?.transactionReference || null,
            paymentDate: req.body?.paymentDate || new Date().toISOString(),
            notes: req.body?.notes || null,
            actorUserId: req.user.id
          }
        );
        const receipt = await issueReceipt(transaction, {
          tenantId: req.tenantId,
          invoice: lockedInvoice,
          payment,
          actorUserId: req.user.id
        });
        const allPayments = [...lockedPayments, payment];
        const nextInvoiceStatus = getInvoiceStatusAfterVerification({
          invoiceAmount: lockedInvoice.totalamount,
          payments: allPayments,
          dueDate: lockedInvoice.duedate
        });
        await queryTransaction(
          transaction,
          `UPDATE invoices SET status = @status,
             paymentdate = CASE WHEN @status = 'paid' THEN COALESCE(paymentdate, @paymentDate) ELSE paymentdate END,
             updatedat = SYSUTCDATETIME()
           WHERE tenant_id = @tenantId AND id = @invoiceId`,
          {
            tenantId: req.tenantId,
            invoiceId: invoice.id,
            status: nextInvoiceStatus,
            paymentDate: payment.paymentdate || new Date().toISOString()
          }
        );
        await insertLifecycleEvent(transaction, {
          tenantId: req.tenantId,
          invoiceId: invoice.id,
          paymentId: payment.id,
          eventType: 'manual_payment_recorded',
          fromStatus: lockedInvoice.status,
          toStatus: nextInvoiceStatus,
          actorUserId: req.user.id,
          metadata: { amount, receiptId: receipt.id }
        });
        await transaction.commit();
        res.status(201).json({
          data: { invoice: await loadInvoice(req.tenantId, invoice.id), payment, receipt },
          error: null
        });
      } catch (error) {
        await transaction.rollback().catch(() => {});
        throw error;
      }
    } catch (error) {
      next(error);
    }
  });

  router.post('/invoices/:invoiceId/reminder', async (req, res, next) => {
    try {
      requireInvoiceManage(req);
      const invoice = await loadInvoice(req.tenantId, req.params.invoiceId);
      requirePropertyScope(req, invoice.propertyid);
      assertInvoiceIssued(invoice);
      if (String(invoice.status).toLowerCase() === 'paid') {
        throw createRequestError(409, 'A reminder is not required for a paid invoice.', 'INVOICE_ALREADY_PAID');
      }
      const pool = await getMssqlPool();
      const transaction = new sql.Transaction(pool);
      await transaction.begin();
      try {
        await assertManagementWrite({tenantId: req.tenantId, transaction});
        await queryTransaction(transaction,
          `UPDATE invoices SET reminderdate = SYSUTCDATETIME(), updatedat = SYSUTCDATETIME()
           WHERE tenant_id = @tenantId AND id = @invoiceId`,
          { tenantId: req.tenantId, invoiceId: invoice.id }
        );
        await insertLifecycleEvent(transaction, {
          tenantId: req.tenantId,
          invoiceId: invoice.id,
          eventType: 'payment_reminder_recorded',
          fromStatus: invoice.status,
          toStatus: invoice.status,
          actorUserId: req.user.id
        });
        await transaction.commit();
      } catch (error) {
        await transaction.rollback().catch(() => {});
        throw error;
      }
      res.json({ data: await loadInvoice(req.tenantId, invoice.id), error: null });
    } catch (error) {
      next(error);
    }
  });

  return router;
};
