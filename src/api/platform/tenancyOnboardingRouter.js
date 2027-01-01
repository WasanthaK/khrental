import {allocationReview,firstRentSplit} from './firstRentCredit.js';
import { readLeaseDraft, saveLeaseDraft } from './leaseDraft.js';
import { assertOutsideRehearsal, rehearsalColumn, isRehearsalOffer } from '../leaseRehearsal.js';
import { withManagementWrite, runManagementQuery, runSingleManagementQuery } from '../managementBilling/store.js';
import express from 'express';
import { runQuery, runSingleQuery } from '../mssql/query.js';
import { createTenantContextMiddleware } from '../tenant/context.js';
import { authorizePermission } from './authorization.js';
import { PERMISSIONS, isAdminRole, isTenantRole } from './permissionEngine.js';
import {
  evaluateTenancyActivationReadiness, firstRentRule,
  loadRentalReservationReadiness,
  getActivationBlockingReasons,
  isAgreementSignatureComplete
} from './tenancyActivation.js';
import {
  isBillingCalendarDay, ownerScheduleQuery, readOwnerSchedule
} from './billingLifecycle.js';

const createRequestError = (status, message, code, details = null) => {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  if (details) {error.details = details;}
  return error;
};

const normalizeChecklistItems = (rawItems) => {
  if (!rawItems) {return [];}

  let parsed = rawItems;
  if (typeof rawItems === 'string') {
    try {
      parsed = JSON.parse(rawItems);
    } catch (_error) {
      parsed = rawItems.split(/\r?\n|,/).map((item) => item.trim()).filter(Boolean);
    }
  }

  if (!Array.isArray(parsed)) {return [];}

  return parsed
    .map((item, index) => {
      if (typeof item === 'string') {
        return item.trim() ? { label: item.trim(), isRequired: true, itemOrder: index + 1 } : null;
      }

      const label = String(item?.label || item?.name || item?.title || item?.description || '').trim();
      if (!label) {return null;}
      return {
        label,
        isRequired: item?.required !== false && item?.isRequired !== false && item?.is_required !== false,
        itemOrder: index + 1
      };
    })
    .filter(Boolean);
};

const requireManagementPermission = (req) => {
  authorizePermission(
    { user: req.user, membership: req.membership },
    PERMISSIONS.AGREEMENTS_MANAGE
  );
};

const requirePropertyScope = (req, propertyId) => {
  if (isAdminRole({ user: req.user, membership: req.membership })) {return;}

  const assignedPropertyIds = new Set(
    (Array.isArray(req.membership?.assignedPropertyIds) ? req.membership.assignedPropertyIds : []).map(String)
  );

  if (!propertyId || !assignedPropertyIds.has(String(propertyId))) {
    throw createRequestError(
      403,
      'The selected property is not assigned to the current staff account.',
      'RESOURCE_ACCESS_DENIED'
    );
  }
};

async function readFirstRentReview(tenantId,lease,tx=null){
  if(!firstRentSplit(lease)){return null;}
  const rows=await runQuery(`SELECT id,actor_user_id,event_type,metadata,createdat
    FROM tenancy_lifecycle_events WITH(HOLDLOCK) WHERE tenant_id=@tenantId AND agreement_id=@id
    AND event_type IN ('first_rent_confirmed','first_rent_split')`,{tenantId,id:lease.id},tx);
  const events=rows.filter(r=>r.event_type==='first_rent_confirmed');
  return events.length?allocationReview(lease,events,rows.filter(r=>r.event_type==='first_rent_split')):null;
}

const loadAgreementContext = async (tenantId, agreementId) => {
  const agreement = await runSingleQuery(
    `SELECT TOP 1
       a.*,
       ${rehearsalColumn('a')},
       au.name AS rentee_name,
       au.email AS rentee_email,
       au.auth_id AS rentee_auth_id,
       au.invited AS rentee_invited,
       p.name AS property_name,
       p.address AS property_address,
       p.propertytype AS property_type,
       p.checklistitems AS property_checklistitems,
       pu.unitnumber AS unit_number,
       pu.floor AS unit_floor,
       tm.status AS rentee_membership_status,
       tm.role AS rentee_membership_role
     FROM agreements a
     LEFT JOIN app_users au
       ON au.id = a.renteeid
     LEFT JOIN properties p
       ON p.id = a.propertyid
      AND p.tenant_id = a.tenant_id
     LEFT JOIN property_units pu
       ON pu.id = a.unitid
      AND pu.tenant_id = a.tenant_id
     LEFT JOIN tenant_memberships tm
       ON tm.app_user_id = a.renteeid
      AND tm.tenant_id = a.tenant_id
      AND tm.status = 'active'
     WHERE a.tenant_id = @tenantId
       AND a.id = @agreementId`,
    { tenantId, agreementId }
  );

  if (!agreement) {
    throw createRequestError(404, 'Agreement not found in the active tenant.', 'AGREEMENT_NOT_FOUND');
  }

  if (agreement.unitid) {
    const unit = await runSingleQuery(
      `SELECT TOP 1 id, propertyid
       FROM property_units
       WHERE tenant_id = @tenantId
         AND id = @unitId`,
      { tenantId, unitId: agreement.unitid }
    );

    if (!unit || String(unit.propertyid) !== String(agreement.propertyid)) {
      throw createRequestError(
        409,
        'The agreement unit does not belong to the selected property.',
        'AGREEMENT_UNIT_PROPERTY_MISMATCH'
      );
    }
  }

  if (!agreement.lease_rehearsal) {delete agreement.lease_rehearsal;}
  return agreement;
};

const loadDepositSummary = async (tenantId, agreementId) => {
  const transactions = await runQuery(
    `SELECT *
     FROM tenancy_deposit_transactions
     WHERE tenant_id = @tenantId
       AND agreement_id = @agreementId
     ORDER BY received_at DESC, createdat DESC`,
    { tenantId, agreementId }
  );

  const totals = transactions.reduce((summary, transaction) => {
    if (String(transaction.status).toLowerCase() !== 'received') {return summary;}
    const amount = Number(transaction.amount) || 0;
    if (transaction.transaction_type === 'security_deposit') {summary.securityDeposit += amount;}
    if (transaction.transaction_type === 'confirmation_advance') {summary.confirmationAdvance += amount;}
    return summary;
  }, { securityDeposit: 0, confirmationAdvance: 0 });

  return { transactions, ...totals };
};

const loadChecklist = async (tenantId, agreementId) => {
  const checklist = await runSingleQuery(
    `SELECT TOP 1 *
     FROM tenancy_move_in_checklists
     WHERE tenant_id = @tenantId
       AND agreement_id = @agreementId`,
    { tenantId, agreementId }
  );

  if (!checklist) {return null;}

  const items = await runQuery(
    `SELECT *
     FROM tenancy_move_in_checklist_items
     WHERE tenant_id = @tenantId
       AND checklist_id = @checklistId
     ORDER BY item_order, createdat`,
    { tenantId, checklistId: checklist.id }
  );

  return { ...checklist, items };
};

const loadInvitationState = async (tenantId, appUserId) => {
  if (!appUserId) {return null;}

  return runSingleQuery(
    `SELECT TOP 1
       id,
       email,
       intended_role,
       user_type,
       expires_at,
       accepted_at,
       revoked_at,
       createdat,
       CASE
         WHEN accepted_at IS NOT NULL THEN 'accepted'
         WHEN revoked_at IS NOT NULL THEN 'revoked'
         WHEN expires_at <= SYSUTCDATETIME() THEN 'expired'
         ELSE 'pending'
       END AS state
     FROM user_invitations
     WHERE tenant_id = @tenantId
       AND app_user_id = @appUserId
     ORDER BY createdat DESC`,
    { tenantId, appUserId }
  );
};

const buildOnboardingProjection = async (tenantId, agreement) => {
  const [deposit, checklist, invitation] = await Promise.all([
    loadDepositSummary(tenantId, agreement.id),
    loadChecklist(tenantId, agreement.id),
    loadInvitationState(tenantId, agreement.renteeid)
  ]);

  const rentee = {
    id: agreement.renteeid,
    name: agreement.rentee_name,
    email: agreement.rentee_email,
    auth_id: agreement.rentee_auth_id,
    invited: agreement.rentee_invited
  };
  const membership = agreement.rentee_membership_status
    ? { status: agreement.rentee_membership_status, role: agreement.rentee_membership_role }
    : null;
  const rentalReservation=await loadRentalReservationReadiness({query:runSingleQuery,tenantId,agreement,enabled:process.env.PROPERTY_RENTAL_OFFERS_SCHEMA_READY==='true'});
  const beforeKeys=firstRentRule(agreement);
  const handover=agreement.status==='active'&&typeof beforeKeys==='boolean'&&await runSingleQuery(
    `SELECT TOP (1) TRY_CONVERT(uniqueidentifier,JSON_VALUE(metadata,'$.homeHandover')) AS enquiry
      FROM tenancy_lifecycle_events WHERE tenant_id=@tenantId AND agreement_id=@id AND event_type='tenancy_activated'`,
    {tenantId,id:agreement.id});
  const firstRentConfirmed=beforeKeys===true && !!await runSingleQuery(
    `SELECT TOP (1) id FROM tenancy_lifecycle_events
     WHERE tenant_id=@tenantId AND agreement_id=@agreementId AND event_type='first_rent_confirmed'
       AND TRY_CONVERT(decimal(18,2),JSON_VALUE(metadata,'$.amount'))=@amount`,
    {tenantId,agreementId:agreement.id,amount:Number(agreement.rentamount)});
  const readiness = evaluateTenancyActivationReadiness({
    firstRentConfirmed,
    agreement,
    rentee,
    membership,
    checklist,
    securityDepositReceived: deposit.securityDeposit,
    rentalReservation
  });

  return {
    agreement,
    rentee,
    membership,
    property: agreement.propertyid ? {
      id: agreement.propertyid,
      name: agreement.property_name,
      address: agreement.property_address,
      propertytype: agreement.property_type
    } : null,
    unit: agreement.unitid ? {
      id: agreement.unitid,
      unitnumber: agreement.unit_number,
      floor: agreement.unit_floor
    } : null,
    invitation,
    deposit,
    checklist,
    ...(handover?.enquiry?{handoverEnquiry:handover.enquiry}:{}),
    firstRentBeforeKeys:beforeKeys,
    readiness: {
      ...readiness,
      blockingReasons: getActivationBlockingReasons(readiness)
    }
  };
};

const refreshChecklistCompletion = async (tenantId, checklistId, actorUserId, transaction) => {
  const summary = await runSingleQuery(
    `SELECT
       COUNT(*) AS total_items,
       SUM(CASE WHEN is_required = 1 THEN 1 ELSE 0 END) AS required_items,
       SUM(CASE WHEN is_required = 1 AND status = 'completed' THEN 1 ELSE 0 END) AS completed_required_items
     FROM tenancy_move_in_checklist_items
     WHERE tenant_id = @tenantId
       AND checklist_id = @checklistId`,
    { tenantId, checklistId }, transaction
  );

  const requiredItems = Number(summary?.required_items) || 0;
  const completedRequiredItems = Number(summary?.completed_required_items) || 0;
  const isComplete = requiredItems > 0 && requiredItems === completedRequiredItems;

  await runQuery(
    `UPDATE tenancy_move_in_checklists
     SET status = @status,
         completed_at = CASE WHEN @status = 'completed' THEN COALESCE(completed_at, SYSUTCDATETIME()) ELSE NULL END,
         completed_by = CASE WHEN @status = 'completed' THEN COALESCE(completed_by, @actorUserId) ELSE NULL END,
         updatedat = SYSUTCDATETIME()
     WHERE tenant_id = @tenantId
       AND id = @checklistId`,
    {
      tenantId,
      checklistId,
      actorUserId,
      status: isComplete ? 'completed' : 'open'
    }, transaction
  );
};

export const createTenancyOnboardingRouter = () => {
  const router = express.Router();

  router.use(createTenantContextMiddleware({
    requireUser: true,
    requireTenant: true,
    auditLabel: 'tenancy-onboarding'
  }));

  router.get('/me/summary', async (req, res, next) => {
    try {
      if (!isTenantRole({ user: req.user, membership: req.membership })) {
        throw createRequestError(403, 'Tenant portal access is required.', 'TENANT_PORTAL_REQUIRED');
      }

      const rows = await runQuery(
        `SELECT
           a.id AS agreement_id,
           a.status AS agreement_status,
           a.startdate,
           a.enddate,
           a.rentamount,
           a.depositamount,
           a.terms,
           a.activated_at,
           p.id AS property_id,
           p.name AS property_name,
           p.address AS property_address,
           p.propertytype AS property_type,
           pu.id AS unit_id,
           pu.unitnumber AS unit_number,
           pu.floor AS unit_floor,
           pu.bedrooms AS unit_bedrooms,
           pu.bathrooms AS unit_bathrooms
         FROM agreements a
         INNER JOIN properties p
           ON p.id = a.propertyid
          AND p.tenant_id = a.tenant_id
         LEFT JOIN property_units pu
           ON pu.id = a.unitid
          AND pu.tenant_id = a.tenant_id
         WHERE a.tenant_id = @tenantId
           AND a.renteeid = @renteeId
           AND a.status = 'active'
         ORDER BY a.activated_at DESC, a.startdate DESC, a.createdat DESC`,
        { tenantId: req.tenantId, renteeId: req.user.id }
      );

      res.json({ data: { tenancies: rows }, error: null });
    } catch (error) {
      next(error);
    }
  });

  const practiceDraft = async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      requireManagementPermission(req);
      const agreement = await loadAgreementContext(req.tenantId, req.params.agreementId);
      requirePropertyScope(req, agreement.propertyid);
      if (!agreement.lease_rehearsal) {
        throw createRequestError(404, 'Practice draft unavailable.', 'LEASE_DRAFT_UNAVAILABLE');
      }
      if (req.method === 'PUT') {
        const data = await withManagementWrite({
          tenantId: req.tenantId,
          action: transaction => saveLeaseDraft({
            tenantId: req.tenantId, agreementId: agreement.id, actorId: req.user.id, body: req.body, transaction
          })
        });
        return res.json({ data });
      }
      const data=await readLeaseDraft(agreement, req.tenantId);
      const enquiry=JSON.parse(agreement.terms).rentalOfferEnquiry;
      if (isRehearsalOffer({id:enquiry,tenant_id:req.tenantId,country_code:data.property.country_code})) {
        const selection=await runSingleQuery(`IF OBJECT_ID(N'dbo.lease_practice_cases',N'U') IS NOT NULL
          SELECT c.sealed,TRY_CONVERT(int,JSON_VALUE(c.state,'$.sharedRevision')) AS sharedRevision,
            JSON_VALUE(c.state,'$.starts') AS starts,
            (SELECT SUM(booking.amount) FROM OPENJSON(c.state,'$.cases[0].charges')
              WITH (kind nvarchar(30),amount bigint,reversed nvarchar(40)) booking
              WHERE booking.kind='booking' AND booking.reversed IS NULL) AS credit
          FROM dbo.lease_practice_cases c JOIN dbo.tenancy_lifecycle_events ev
            ON ev.tenant_id=c.tenant_id AND ev.agreement_id=c.agreement_id
          WHERE c.enquiry_id=@enquiry AND c.tenant_id=@tenant AND c.agreement_id=@id
            AND ev.actor_user_id=@actor AND ev.event_type='lease_rehearsal_started'`,
        {enquiry,tenant:req.tenantId,id:agreement.id,actor:req.user.id});
        if (selection) {
          data.reviewEnquiry=enquiry;
          data.reviewPaused=selection.starts==='false';
          data.confirmedCreditMinor=Number(selection.credit || 0);
          data.reviewLocked=Boolean(selection.sealed);
          data.reviewShared=data.revision>0 && data.revision===selection.sharedRevision;
        }
      }
      return res.json({ data });
    } catch (error) {next(error);}
  };
  router.route('/:agreementId/practice-draft').get(practiceDraft).put(practiceDraft);

  router.patch('/:agreementId/billing-schedule', async (req, res, next) => {
    try {
      if (!isAdminRole(req)) {
        throw createRequestError(403, 'Only the property owner can set the billing schedule.', 'OWNER_REQUIRED');
      }
      const {billingDay, paymentDueDay} = req.body || {};
      if (!isBillingCalendarDay(billingDay) || !isBillingCalendarDay(paymentDueDay)) {
        throw createRequestError(400, 'Choose two calendar days between 1 and 31.', 'INVALID_BILLING_SCHEDULE');
      }
      await withManagementWrite({tenantId: req.tenantId, action: async transaction => {
        const params = {tenantId: req.tenantId, agreementId: req.params.agreementId, actorId: req.user.id};
        const agreement = await runSingleQuery(`SELECT a.status FROM dbo.agreements a WITH (UPDLOCK,HOLDLOCK)
          JOIN dbo.tenant_memberships m WITH (HOLDLOCK) ON m.tenant_id=a.tenant_id AND m.app_user_id=@actorId
          WHERE a.id=@agreementId AND a.tenant_id=@tenantId AND a.status='active'
          AND m.role='admin' AND m.status='active'`, params, transaction);
        if (!agreement) {
          throw createRequestError(404, 'Active tenancy not found.', 'ACTIVE_AGREEMENT_NOT_FOUND');
        }
        await runQuery(`INSERT INTO dbo.tenancy_lifecycle_events
          (tenant_id, agreement_id, event_type, from_status, to_status, actor_user_id, metadata)
          VALUES (@tenantId,@agreementId,'owner_billing_schedule','active','active',@actorId,@metadata)`,
          {...params, metadata: JSON.stringify({billingDay, paymentDueDay})}, transaction);
      }});
      res.json({data: {billingDay, paymentDueDay}, error: null});
    } catch (error) {
      next(error);
    }
  });

  router.get('/:agreementId/onboarding', async (req, res, next) => {
    try {
      requireManagementPermission(req);
      const agreement = await loadAgreementContext(req.tenantId, req.params.agreementId);
      requirePropertyScope(req, agreement.propertyid);
      const projection = await buildOnboardingProjection(req.tenantId, agreement);
      projection.canSetBillingSchedule = isAdminRole(req);
      projection.canConfirmFirstRent = isAdminRole(req) && projection.firstRentBeforeKeys===true;
      if(projection.canConfirmFirstRent){
        projection.firstRentReview=await readFirstRentReview(req.tenantId,agreement);
      }
      projection.billingSchedule = readOwnerSchedule(await runSingleQuery(ownerScheduleQuery, {
        tenantId: req.tenantId, agreementId: agreement.id
      }));
      res.json({ data: projection, error: null });
    } catch (error) {
      next(error);
    }
  });

  router.post('/:agreementId/first-rent-allocation',async(req,res,next)=>{
    try{
      requireManagementPermission(req);
      if(!isAdminRole(req)){throw createRequestError(403,'Only the owner can confirm the allocation.','OWNER_REQUIRED');}
      const tenantId=req.tenantId,id=req.params.agreementId;
      await withManagementWrite({tenantId,action:async tx=>{
        const lease=await runSingleQuery(`SELECT a.*, ${rehearsalColumn('a')} FROM agreements a WITH(UPDLOCK,HOLDLOCK) WHERE a.tenant_id=@tenantId AND a.id=@id`,{tenantId,id},tx);
        if(!lease){throw createRequestError(404,'Agreement not found.','AGREEMENT_NOT_FOUND');}
        requirePropertyScope(req,lease.propertyid);
        assertOutsideRehearsal(lease,'first-rent');
        const plan=await readFirstRentReview(tenantId,lease,tx);
        if(!plan?.canSplit || !isAgreementSignatureComplete(lease) || !['draft','signed','active'].includes(lease.status) ||
           req.body?.agreed!==true || plan.version!==req.body?.version){
          throw createRequestError(409,'Review the current agreement and first rent.','FIRST_RENT_REVIEW');
        }
        if(plan.approved){return;}
        await runQuery(`INSERT INTO tenancy_lifecycle_events(tenant_id,agreement_id,event_type,actor_user_id,metadata)
          VALUES(@tenantId,@id,'first_rent_split',@actor,@metadata)`,
        {tenantId,id,actor:req.user.id,metadata:JSON.stringify({...plan,approved:true})},tx);
      }});
      res.json({data:{confirmed:true}});
    }catch(error){next(error);}
  });

  // A bank-credit acknowledgement by the owner. It never creates a second
  // invoice, processes a transfer, or records rent as a refundable deposit.
  router.post('/:agreementId/first-rent',async (req,res,next)=>{
    try {
      requireManagementPermission(req);
      if (!isAdminRole(req)) {throw createRequestError(403,'Only the owner can confirm rent.','OWNER_REQUIRED');}
      const agreement=await loadAgreementContext(req.tenantId,req.params.agreementId);
      requirePropertyScope(req,agreement.propertyid);
      assertOutsideRehearsal(agreement,'first-rent');
      const {received,amount,reference,combinedTotal}=req.body||{};
      if (firstRentRule(agreement)!==true || !isAgreementSignatureComplete(agreement)) {
        throw createRequestError(409,'Check the signed terms before confirming rent.','RENT_NOT_REQUIRED');
      }
      if (received!==true || typeof reference!=='string' || !reference.trim() || reference.length>255 ||
          typeof amount!=='string'||!/^\d{1,10}(?:\.\d{1,2})?$/.test(amount)||Number(amount)<=0||
          Number(amount)!==Number(agreement.rentamount) ||
          (combinedTotal!==undefined && (typeof combinedTotal!=='string'||!/^\d{1,12}(?:\.\d{1,2})?$/.test(combinedTotal)))) {
        throw createRequestError(400,'Confirm the full first rent and enter the bank reference.','RENT_CONFIRMATION_INVALID');
      }
      await runManagementQuery(`SET XACT_ABORT ON;
        BEGIN TRY
          BEGIN TRANSACTION;
          DECLARE @state nvarchar(50), @digest varchar(64)=CONVERT(varchar(64),HASHBYTES('SHA2_256',UPPER(CONVERT(nvarchar(255),@reference))),2);
          SELECT @state=status FROM agreements WITH(UPDLOCK,HOLDLOCK)
          WHERE tenant_id=@tenantId AND id=@agreementId AND rentamount=@amount
            AND JSON_VALUE(terms,'$.firstRentBeforeKeys')='true'
            AND (status='signed' OR signeddate IS NOT NULL OR signature_completed_at IS NOT NULL
              OR signature_status IN ('signed','completed','complete','signing_complete','fully_signed'));
          IF @state IS NULL OR @state IN ('closed','cancelled','active')
            THROW 51104,'RENT_STATE_CHANGED',1;
          -- A shared bank reference requires an explicit allocation. Only the
          -- security deposit already recorded for this lease can share it.
          DECLARE @combined decimal(18,2)=TRY_CONVERT(decimal(18,2),NULLIF(@combinedTotal,'')),
            @deposit decimal(18,2), @depositId uniqueidentifier;
          SELECT @deposit=amount,@depositId=id FROM tenancy_deposit_transactions WITH(UPDLOCK,HOLDLOCK)
            WHERE tenant_id=@tenantId AND agreement_id=@agreementId AND transaction_type='security_deposit'
              AND UPPER(payment_reference)=UPPER(@reference) AND status='received';
          IF (@depositId IS NULL AND @combined IS NOT NULL)
            OR (@depositId IS NOT NULL AND (@combined IS NULL OR @deposit<=0 OR
              @combined<>@deposit+CONVERT(decimal(18,2),@amount)))
            OR EXISTS(SELECT 1 FROM tenancy_deposit_transactions WITH(HOLDLOCK)
              WHERE tenant_id=@tenantId AND status='received' AND UPPER(payment_reference)=UPPER(@reference)
                AND (@depositId IS NULL OR id<>@depositId))
            THROW 51106,'RENT_REFERENCE_ALREADY_USED',1;
          IF EXISTS(SELECT 1 FROM tenancy_lifecycle_events WITH(UPDLOCK,HOLDLOCK)
            WHERE tenant_id=@tenantId AND event_type='first_rent_confirmed' AND
            ((agreement_id=@agreementId AND JSON_VALUE(metadata,'$.digest')<>@digest)
            OR (agreement_id<>@agreementId AND JSON_VALUE(metadata,'$.digest')=@digest)))
            THROW 51106,'RENT_ALREADY_RECORDED',1;
          IF NOT EXISTS(SELECT 1 FROM tenancy_lifecycle_events WHERE tenant_id=@tenantId
            AND agreement_id=@agreementId AND event_type='first_rent_confirmed')
          BEGIN
            INSERT tenancy_lifecycle_events(tenant_id,agreement_id,event_type,actor_user_id,metadata)
              VALUES(@tenantId,@agreementId,'first_rent_confirmed',@actor,
                (SELECT @amount AS amount,@digest AS digest,@depositId AS depositId,@combined AS combinedTotal
                 FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
          END;
          COMMIT TRANSACTION;
        END TRY
        BEGIN CATCH
          IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
          THROW;
        END CATCH;`,{tenantId:req.tenantId,agreementId:agreement.id,actor:req.user.id,amount:amount.trim(),reference:reference.trim(),combinedTotal:combinedTotal??''});
      res.json({data:{confirmed:true}});
    } catch(error) {
      if ([51104,51106].includes(error?.number)) {
        return next(createRequestError(409,'Check the current agreement and payment reference. Do not pay again.','RENT_CONFIRMATION_CONFLICT'));
      }
      next(error);
    }
  });

  router.post('/:agreementId/deposits', async (req, res, next) => {
    try {
      requireManagementPermission(req);
      const agreement = await loadAgreementContext(req.tenantId, req.params.agreementId);
      requirePropertyScope(req, agreement.propertyid);
      assertOutsideRehearsal(agreement, 'deposit');

      const transactionType = String(req.body?.transactionType || req.body?.transaction_type || '').trim().toLowerCase();
      const amount = Number(req.body?.amount);
      if (!['confirmation_advance', 'security_deposit'].includes(transactionType)) {
        throw createRequestError(400, 'transactionType must be confirmation_advance or security_deposit.', 'INVALID_DEPOSIT_TYPE');
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        throw createRequestError(400, 'amount must be greater than zero.', 'INVALID_DEPOSIT_AMOUNT');
      }

      const paymentReference = String(req.body?.paymentReference || req.body?.payment_reference || '').trim();
      const paymentMethod = String(req.body?.paymentMethod || req.body?.payment_method || '').trim() || null;
      const receivedAt = req.body?.receivedAt || req.body?.received_at || null;
      if (!paymentReference || paymentReference.length > 255 || (paymentMethod?.length || 0) > 100) {
        throw createRequestError(400, 'Enter a payment reference (up to 255 characters). Reuse the same reference when retrying the same payment.', 'DEPOSIT_REFERENCE_REQUIRED');
      }
      if (Math.abs(amount * 100 - Math.round(amount * 100)) > 0.00001 || amount > 999999999999.99) {
        throw createRequestError(400, 'Enter an amount with no more than two decimal places.', 'INVALID_DEPOSIT_AMOUNT');
      }
      if (receivedAt && !Number.isFinite(Date.parse(receivedAt))) {
        throw createRequestError(400, 'Enter a valid received date.', 'INVALID_DEPOSIT_DATE');
      }
      // Serialize retries on the existing agreement row. The ledger and audit
      // event commit together; an ambiguous response can be retried safely.
      const transaction = await runSingleManagementQuery(
        `SET NOCOUNT ON; SET XACT_ABORT ON;
         BEGIN TRY
           BEGIN TRANSACTION;
           DECLARE @currentStatus NVARCHAR(50), @transactionId UNIQUEIDENTIFIER, @replayed BIT = 0;
           SELECT @currentStatus=status FROM agreements WITH (UPDLOCK,HOLDLOCK)
             WHERE tenant_id=@tenantId AND id=@agreementId;
           IF @currentStatus IS NULL OR @currentStatus IN ('closed','cancelled')
             THROW 51105, 'DEPOSIT_AGREEMENT_UNAVAILABLE', 1;
           SELECT @transactionId=id FROM tenancy_deposit_transactions
             WHERE tenant_id=@tenantId AND agreement_id=@agreementId
               AND payment_reference=@paymentReference;
           IF @transactionId IS NOT NULL
           BEGIN
             IF EXISTS(SELECT 1 FROM tenancy_deposit_transactions WHERE id=@transactionId
               AND (amount<>@amount OR transaction_type<>@transactionType OR status<>'received'
                 OR ISNULL(payment_method,'')<>ISNULL(@paymentMethod,'')
                 OR (@receivedAt IS NOT NULL AND received_at<>CONVERT(DATETIMEOFFSET,@receivedAt))))
               THROW 51106, 'DEPOSIT_REFERENCE_CONFLICT', 1;
             SET @replayed=1;
           END
           ELSE
           BEGIN
             SET @transactionId=NEWID();
             IF EXISTS(SELECT 1 FROM tenancy_lifecycle_events WITH(HOLDLOCK) WHERE tenant_id=@tenantId
               AND event_type='first_rent_confirmed' AND JSON_VALUE(metadata,'$.digest')=
                 CONVERT(varchar(64),HASHBYTES('SHA2_256',UPPER(CONVERT(nvarchar(255),@paymentReference))),2))
               THROW 51106,'DEPOSIT_REFERENCE_CONFLICT',1;
             INSERT INTO tenancy_deposit_transactions (
               id,tenant_id,agreement_id,renteeid,propertyid,unitid,transaction_type,
               amount,status,payment_method,payment_reference,received_at,notes,recorded_by)
             VALUES (@transactionId,@tenantId,@agreementId,@renteeId,@propertyId,@unitId,@transactionType,
               @amount,'received',@paymentMethod,@paymentReference,
               COALESCE(CONVERT(DATETIMEOFFSET,@receivedAt),SYSUTCDATETIME()),@notes,@recordedBy);
             INSERT INTO tenancy_lifecycle_events(tenant_id,agreement_id,event_type,actor_user_id,metadata)
             VALUES(@tenantId,@agreementId,'deposit_recorded',@recordedBy,
               (SELECT @transactionId AS transactionId,@amount AS amount,@transactionType AS transactionType FOR JSON PATH,WITHOUT_ARRAY_WRAPPER));
           END;
           COMMIT TRANSACTION;
           SELECT *,@replayed AS replayed FROM tenancy_deposit_transactions WHERE id=@transactionId;
         END TRY
         BEGIN CATCH
           IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
           THROW;
         END CATCH;`,
        { tenantId: req.tenantId, agreementId: agreement.id, renteeId: agreement.renteeid,
          propertyId: agreement.propertyid, unitId: agreement.unitid || null,
          transactionType, amount, paymentMethod, paymentReference, receivedAt,
          notes: req.body?.notes || null, recordedBy: req.user.id }
      );
      res.status(transaction.replayed ? 200 : 201).json({ data: transaction, error: null });
    } catch (error) {
      if (error?.number === 51106) {return next(createRequestError(409, 'This reference already records a different payment. Check the ledger before continuing.', 'DEPOSIT_REFERENCE_CONFLICT'));}
      if (error?.number === 51105) {return next(createRequestError(409, 'This agreement is no longer open for deposit recording.', 'DEPOSIT_AGREEMENT_UNAVAILABLE'));}
      next(error);
    }
  });

  router.post('/:agreementId/checklist', async (req, res, next) => {
    try {
      requireManagementPermission(req);
      const agreement = await loadAgreementContext(req.tenantId, req.params.agreementId);
      requirePropertyScope(req, agreement.propertyid);
      assertOutsideRehearsal(agreement, 'checklist');

      const existing = await loadChecklist(req.tenantId, agreement.id);
      if (existing?.items?.length) {
        res.json({ data: existing, error: null });
        return;
      }

      if (['active', 'closed', 'cancelled'].includes(String(agreement.status).toLowerCase())) {
        throw createRequestError(409, 'The move-in record is retained after activation or closure.', 'MOVE_IN_RECORD_LOCKED');
      }
      const sourceItems = normalizeChecklistItems(agreement.property_checklistitems);
      if (!sourceItems.some(item => item.isRequired) || sourceItems.some(item => item.label.length > 500)) {
        throw createRequestError(409, 'Add at least one required inspection item to the property checklist, then create the move-in checklist. An empty checklist is not inspection evidence.', 'MOVE_IN_ITEMS_REQUIRED');
      }

      // Lock the agreement while creating or filling a legacy empty snapshot.
      // Never replace an existing nonempty inspection or partially commit items.
      await runManagementQuery(
        `SET NOCOUNT ON; SET XACT_ABORT ON;
         BEGIN TRY
           BEGIN TRANSACTION;
           DECLARE @currentStatus NVARCHAR(50), @checklistId UNIQUEIDENTIFIER;
           SELECT @currentStatus=status FROM agreements WITH(UPDLOCK,HOLDLOCK)
             WHERE tenant_id=@tenantId AND id=@agreementId;
           IF @currentStatus IS NULL OR @currentStatus IN ('active','closed','cancelled')
             THROW 51107,'MOVE_IN_RECORD_LOCKED',1;
           SELECT @checklistId=id FROM tenancy_move_in_checklists
             WHERE tenant_id=@tenantId AND agreement_id=@agreementId;
           IF @checklistId IS NULL
           BEGIN
             SET @checklistId=NEWID();
             INSERT INTO tenancy_move_in_checklists(id,tenant_id,agreement_id,propertyid,unitid,status,created_by)
             VALUES(@checklistId,@tenantId,@agreementId,@propertyId,@unitId,'open',@actorUserId);
           END;
           IF NOT EXISTS(SELECT 1 FROM tenancy_move_in_checklist_items WHERE tenant_id=@tenantId AND checklist_id=@checklistId)
           BEGIN
             INSERT INTO tenancy_move_in_checklist_items(tenant_id,checklist_id,item_order,label,is_required,status)
             SELECT @tenantId,@checklistId,itemOrder,label,isRequired,'pending'
             FROM OPENJSON(@items) WITH(itemOrder INT,label NVARCHAR(500),isRequired BIT);
             UPDATE tenancy_move_in_checklists SET status='open',completed_at=NULL,completed_by=NULL,updatedat=SYSUTCDATETIME()
               WHERE id=@checklistId AND tenant_id=@tenantId;
             INSERT INTO tenancy_lifecycle_events(tenant_id,agreement_id,event_type,actor_user_id,metadata)
             VALUES(@tenantId,@agreementId,'move_in_checklist_created',@actorUserId,@metadata);
           END;
           COMMIT TRANSACTION;
         END TRY
         BEGIN CATCH
           IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
           THROW;
         END CATCH;`,
        { tenantId: req.tenantId, agreementId: agreement.id, propertyId: agreement.propertyid,
          unitId: agreement.unitid || null, actorUserId: req.user.id,
          items: JSON.stringify(sourceItems), metadata: JSON.stringify({ itemCount: sourceItems.length }) }
      );
      const created = await loadChecklist(req.tenantId, agreement.id);
      res.status(201).json({ data: created, error: null });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/:agreementId/checklist/items/:itemId', async (req, res, next) => {
    try {
      requireManagementPermission(req);
      const agreement = await loadAgreementContext(req.tenantId, req.params.agreementId);
      requirePropertyScope(req, agreement.propertyid);
      assertOutsideRehearsal(agreement, 'checklist_item');
      const checklist = await loadChecklist(req.tenantId, agreement.id);
      if (!checklist) {
        throw createRequestError(404, 'Move-in checklist has not been created.', 'MOVE_IN_CHECKLIST_NOT_FOUND');
      }

      const status = String(req.body?.status || '').trim().toLowerCase();
      if (!['pending', 'completed'].includes(status)) {
        throw createRequestError(400, 'status must be pending or completed.', 'INVALID_CHECKLIST_ITEM_STATUS');
      }

      await withManagementWrite({tenantId: req.tenantId, action: async transaction => {
        const item = await runSingleQuery(
          `UPDATE tenancy_move_in_checklist_items
           SET status = @status,
               notes = CASE WHEN @notesProvided = 1 THEN @notes ELSE notes END,
               completed_by = CASE WHEN @status = 'completed' THEN @actorUserId ELSE NULL END,
               completed_at = CASE WHEN @status = 'completed' THEN SYSUTCDATETIME() ELSE NULL END,
               updatedat = SYSUTCDATETIME()
           OUTPUT INSERTED.*
           WHERE tenant_id = @tenantId
             AND checklist_id = @checklistId
             AND id = @itemId
             AND EXISTS (SELECT 1 FROM agreements WITH (UPDLOCK,HOLDLOCK) WHERE id=@agreementId AND tenant_id=@tenantId AND status NOT IN ('active','closed','cancelled'))`,
          {
            tenantId: req.tenantId,
            checklistId: checklist.id,
            itemId: req.params.itemId,
            agreementId: agreement.id,
            status,
            actorUserId: req.user.id,
            notesProvided: Object.prototype.hasOwnProperty.call(req.body || {}, 'notes') ? 1 : 0,
            notes: req.body?.notes == null ? null : String(req.body.notes)
          }, transaction
        );

        if (!item) {
          throw createRequestError(404, 'Checklist item not found.', 'MOVE_IN_CHECKLIST_ITEM_NOT_FOUND');
        }

        await refreshChecklistCompletion(req.tenantId, checklist.id, req.user.id, transaction);
      }});
      res.json({ data: await loadChecklist(req.tenantId, agreement.id), error: null });
    } catch (error) {
      next(error);
    }
  });

  router.post('/:agreementId/manual-signature', async (req, res, next) => {
    try {
      requireManagementPermission(req);
      const agreement = await loadAgreementContext(req.tenantId, req.params.agreementId);
      requirePropertyScope(req, agreement.propertyid);
      assertOutsideRehearsal(agreement, 'manual_signature');

      if (String(agreement.status).toLowerCase() === 'active' || isAgreementSignatureComplete(agreement)) {
        res.json({ data: await buildOnboardingProjection(req.tenantId, agreement), error: null });
        return;
      }

      const previousSignatureStatus = agreement.signature_status || null;
      await runManagementQuery(
        `SET XACT_ABORT ON;
         BEGIN TRY
           BEGIN TRANSACTION;

           UPDATE agreements
           SET signature_status = 'manual_signed',
               signature_completed_at = SYSUTCDATETIME(),
               signeddate = SYSUTCDATETIME(),
               updatedat = SYSUTCDATETIME()
           WHERE tenant_id = @tenantId
             AND id = @agreementId
             AND status <> 'active';

           INSERT INTO tenancy_lifecycle_events (
             tenant_id, agreement_id, event_type, from_status, to_status, actor_user_id, metadata
           ) VALUES (
             @tenantId, @agreementId, 'manual_signature_recorded', @agreementStatus, @agreementStatus, @actorUserId, @metadata
           );

           COMMIT TRANSACTION;
         END TRY
         BEGIN CATCH
           IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
           THROW;
         END CATCH;`,
        {
          tenantId: req.tenantId,
          agreementId: agreement.id,
          agreementStatus: agreement.status,
          actorUserId: req.user.id,
          metadata: JSON.stringify({
            source: 'manual',
            previousSignatureStatus,
            confirmation: 'landlord_and_tenant_signed_outside_evia'
          })
        }
      );

      const updatedAgreement = await loadAgreementContext(req.tenantId, agreement.id);
      res.json({ data: await buildOnboardingProjection(req.tenantId, updatedAgreement), error: null });
    } catch (error) {
      next(error);
    }
  });

  router.post('/:agreementId/activate', async (req, res, next) => {
    try {
      requireManagementPermission(req);
      const agreement = await loadAgreementContext(req.tenantId, req.params.agreementId);
      requirePropertyScope(req, agreement.propertyid);
      assertOutsideRehearsal(agreement, 'activate');

      if (String(agreement.status).toLowerCase() === 'active') {
        res.json({ data: await buildOnboardingProjection(req.tenantId, agreement), error: null });
        return;
      }

      const projection = await buildOnboardingProjection(req.tenantId, agreement);
      if (!projection.readiness.canActivate) {
        throw createRequestError(
          409,
          'Tenancy activation requirements are not complete.',
          'TENANCY_NOT_READY',
          projection.readiness
        );
      }

      // Opt in at activation only. Previously active homes keep their existing billing rules.
      const home=process.env.LK_BROKER_COORDINATION_ENABLED==='true'&&process.env.LK_BROKER_SCHEMA_READY==='true'
        &&process.env.PROPERTY_RENTAL_OFFERS_SCHEMA_READY==='true'&&!agreement.unitid
        &&typeof projection.firstRentBeforeKeys==='boolean'&&await runSingleQuery(
          `SELECT l.enquiry_id AS enquiry FROM dbo.rental_offer_agreement_links l
            JOIN dbo.property_enquiries e ON e.id=l.enquiry_id AND e.country_code='LK'
            JOIN dbo.properties p ON p.id=e.property_id AND p.tenant_id=e.tenant_id AND p.country_code='LK'
            JOIN dbo.tenancy_lifecycle_events ev ON ev.agreement_id=l.agreement_id AND ev.tenant_id=e.tenant_id
              AND ev.event_type='accepted_offer_linked'
            WHERE l.agreement_id=@id AND e.tenant_id=@tenantId AND e.seeker_id=@renter AND p.id=@property
              AND LOWER(p.propertytype) IN ('house','apartment','residential','condo')
              AND OBJECT_ID('dbo.lk_move_in_slips','U') IS NOT NULL`,
          {tenantId:req.tenantId,id:agreement.id,property:agreement.propertyid,renter:agreement.renteeid});
      const occupancyConflict = await runSingleQuery(
        agreement.unitid
          ? `SELECT TOP 1 id FROM agreements
             WHERE tenant_id = @tenantId AND unitid = @unitId AND status = 'active' AND id <> @agreementId`
          : `SELECT TOP 1 id FROM agreements
             WHERE tenant_id = @tenantId AND propertyid = @propertyId AND unitid IS NULL AND status = 'active' AND id <> @agreementId`,
        agreement.unitid
          ? { tenantId: req.tenantId, unitId: agreement.unitid, agreementId: agreement.id }
          : { tenantId: req.tenantId, propertyId: agreement.propertyid, agreementId: agreement.id }
      );

      if (occupancyConflict) {
        throw createRequestError(409, 'The selected property or unit already has an active tenancy.', 'OCCUPANCY_CONFLICT');
      }

      await runManagementQuery(
        `SET XACT_ABORT ON;
         BEGIN TRY
           BEGIN TRANSACTION;

           DECLARE @currentStatus NVARCHAR(50);
           SELECT @currentStatus=status FROM agreements WITH(UPDLOCK,HOLDLOCK)
             WHERE tenant_id=@tenantId AND id=@agreementId;
           IF @currentStatus IS NULL OR @currentStatus IN ('closed','cancelled')
             THROW 51104,'TENANCY_STATE_CHANGED',1;
           IF @currentStatus <> 'active'
           BEGIN
           IF EXISTS(SELECT 1 FROM agreements a WHERE a.tenant_id=@tenantId AND a.id=@agreementId
             AND JSON_VALUE(CASE WHEN ISJSON(a.terms)=1 THEN a.terms ELSE N'{}' END,'$.firstRentBeforeKeys')='true'
             AND NOT EXISTS(SELECT 1 FROM tenancy_lifecycle_events ev WITH(HOLDLOCK)
               WHERE ev.tenant_id=a.tenant_id AND ev.agreement_id=a.id AND ev.event_type='first_rent_confirmed'
                 AND TRY_CONVERT(decimal(18,2),JSON_VALUE(ev.metadata,'$.amount'))=a.rentamount AND a.rentamount>0))
             THROW 51104,'FIRST_RENT_REQUIRED',1;
           IF NOT EXISTS(SELECT 1 FROM tenancy_move_in_checklists c WITH(HOLDLOCK)
             WHERE c.tenant_id=@tenantId AND c.agreement_id=@agreementId AND c.status='completed'
               AND EXISTS(SELECT 1 FROM tenancy_move_in_checklist_items i WITH(HOLDLOCK)
                 WHERE i.tenant_id=@tenantId AND i.checklist_id=c.id AND i.is_required=1)
               AND NOT EXISTS(SELECT 1 FROM tenancy_move_in_checklist_items i WITH(HOLDLOCK)
                 WHERE i.tenant_id=@tenantId AND i.checklist_id=c.id
                   AND ((i.is_required=1 AND i.status<>'completed') OR LTRIM(RTRIM(i.label))='')))
             THROW 51104,'MOVE_IN_EVIDENCE_REQUIRED',1;

           UPDATE agreements
           SET status = 'active',
               activated_at = SYSUTCDATETIME(),
               activated_by = @actorUserId,
               updatedat = SYSUTCDATETIME()
           WHERE tenant_id = @tenantId
             AND id = @agreementId
             AND status <> 'active';

           UPDATE properties
           SET status = 'rented', updatedat = SYSUTCDATETIME()
           WHERE tenant_id = @tenantId
             AND id = @propertyId;

           IF @unitId IS NOT NULL
           BEGIN
             UPDATE property_units
             SET status = 'occupied', updatedat = SYSUTCDATETIME()
             WHERE tenant_id = @tenantId
               AND id = @unitId
               AND propertyid = @propertyId;
           END;

           INSERT INTO tenancy_lifecycle_events (
             tenant_id, agreement_id, event_type, from_status, to_status, actor_user_id, metadata
           ) VALUES (
             @tenantId, @agreementId, 'tenancy_activated', @fromStatus, 'active', @actorUserId, @metadata
           );
           END;

           COMMIT TRANSACTION;
         END TRY
         BEGIN CATCH
           IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
           THROW;
         END CATCH;`,
        {
          tenantId: req.tenantId,
          agreementId: agreement.id,
          propertyId: agreement.propertyid,
          unitId: agreement.unitid || null,
          actorUserId: req.user.id,
          fromStatus: agreement.status,
          metadata: JSON.stringify({ checklistId: projection.checklist?.id || null,homeHandover:home?.enquiry })
        }
      );

      const activatedAgreement = await loadAgreementContext(req.tenantId, agreement.id);
      res.json({ data: await buildOnboardingProjection(req.tenantId, activatedAgreement), error: null });
    } catch (error) {
      if (error?.number === 2601 || error?.number === 2627 || error?.number === 51101) {
        next(createRequestError(409, 'The selected property or unit already has an active tenancy.', 'OCCUPANCY_CONFLICT'));
        return;
      }
      if (error?.number === 51103 || error?.number === 51104) {
        next(createRequestError(409, 'The reservation or activation requirements changed. Refresh and review the current offer and move-in checks.', 'TENANCY_NOT_READY'));
        return;
      }
      next(error);
    }
  });

  return router;
};
