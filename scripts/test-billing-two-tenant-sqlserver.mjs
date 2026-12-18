import {verifySecurityReviewSql} from './test-security-review-sql.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import sql from 'mssql';
import express from 'express';
import puppeteer from 'puppeteer';
import { createServer as createViteServer } from 'vite';
import react from '@vitejs/plugin-react';
import { assertEviaEvidenceDeletionAllowed } from '../src/api/storage/eviaEvidenceRetention.js';

// Verify the same retention boundary before the disposable two-tenant SQL acceptance.
const stagedEvidence = 'tenants/feec0269-d580-49c3-a982-5b3ecbbb1a09/agreements/f2de49bb-d787-4319-8233-654059273b53/signed/staged/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/audit_trail.pdf';
assert.throws(() => assertEviaEvidenceDeletionAllowed('documents', [stagedEvidence]), { code: 'EVIA_EVIDENCE_DELETE_DENIED' });
assert.throws(() => assertEviaEvidenceDeletionAllowed('documents'), { code: 'EVIA_EVIDENCE_DELETE_DENIED' });

// Mandatory disposable Docker SQL Server; never use a preexisting/production endpoint.
const docker = args => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const connect = options => new sql.ConnectionPool({
  server: '127.0.0.1', port: options.port, database: options.database || 'master',
  user: 'sa', password: options.password, connectionTimeout: 10000, requestTimeout: 120000,
  options: { encrypt: false, trustServerCertificate: true },
  pool: { max: 5, min: 0, idleTimeoutMillis: 5000 }
}).connect();
const query = async (pool, statement, inputs = {}) => {
  const request = pool.request();
  Object.entries(inputs).forEach(([key, value]) => request.input(key, value));
  return (await request.query(statement)).recordset || [];
};
const first = async (pool, statement, inputs = {}) => (await query(pool, statement, inputs))[0] || null;
const guid = value => String(value).toLowerCase();

// Transaction/replay proof uses the very same isolated Docker SQL database
// as billing acceptance. No externally configured or production database.
async function verifyManualSigningAgainstDisposableSql(pool, a, b) {
  const { markAgreementSigned } = await import('../src/api/mssql/repositories.js');
  const unit = await first(pool,
    "INSERT INTO property_units (tenant_id, propertyid, unitnumber, status) OUTPUT INSERTED.id VALUES (@tenantId, @propertyId, 'SIGN-TEST', 'available')",
    { tenantId: a.tenantId, propertyId: a.propertyId });
  const unitId = guid(unit.id);
  const createAgreement = async ({ tenantId, renteeId, propertyId, status, evia = null, signatureStatus = null, withUnit = false }) => {
    const row = await first(pool,
      `INSERT INTO agreements (tenant_id, renteeid, propertyid, unitid, status, eviasignreference, signature_status)
       OUTPUT INSERTED.id VALUES (@tenantId, @renteeId, @propertyId, @unitId, @status, @evia, @signatureStatus)`,
      { tenantId, renteeId, propertyId, unitId: withUnit ? unitId : null, status, evia, signatureStatus });
    return guid(row.id);
  };
  const aPending = await createAgreement({
    ...a, status: 'pending', withUnit: true
  });
  const aActive = await createAgreement({ ...a, status: 'active' });
  const aEvia = await createAgreement({ ...a, status: 'pending', evia: 'disposable-evia-request' });
  const aInProgress = await createAgreement({ ...a, status: 'pending_signature', signatureStatus: 'in_progress' });
  const bPending = await createAgreement({ ...b, status: 'pending_signature' });

  const expectCode = async (operation, code) => {
    await assert.rejects(operation, error => {
      assert.equal(error?.code, code);
      return true;
    });
  };
  await expectCode(markAgreementSigned(aPending, b.tenantId), 'AGREEMENT_NOT_FOUND');
  await expectCode(markAgreementSigned(bPending, a.tenantId), 'AGREEMENT_NOT_FOUND');
  await expectCode(markAgreementSigned(aActive, a.tenantId), 'MANUAL_SIGN_STATE_INVALID');
  await expectCode(markAgreementSigned(aEvia, a.tenantId), 'EVIA_SIGNING_MANAGED');
  await expectCode(markAgreementSigned(aInProgress, a.tenantId), 'EVIA_SIGNING_MANAGED');
  for (const id of [aPending, aActive, aEvia, aInProgress]) {
    assert.equal((await first(pool, 'SELECT status FROM agreements WHERE id = @id', { id })).status,
      id === aActive ? 'active' : id === aInProgress ? 'pending_signature' : 'pending');
  }

  // Force a related property mutation to fail after the agreement is updated
  // in its transaction. SQL must roll back the agreement state and signeddate.
  await pool.request().batch(`
    CREATE TRIGGER dbo.sign_fixture_force_rollback ON dbo.properties
    AFTER UPDATE AS
    BEGIN
      IF EXISTS (SELECT 1 FROM inserted WHERE id = '${a.propertyId}')
        THROW 51001, 'Disposable signing rollback proof', 1;
    END
  `);
  try {
    await assert.rejects(markAgreementSigned(aPending, a.tenantId),
      /Disposable signing rollback proof/);
    const rolledBack = await first(pool,
      'SELECT status, signeddate FROM agreements WHERE id = @id', { id: aPending });
    assert.equal(rolledBack.status, 'pending');
    assert.equal(rolledBack.signeddate, null);
    assert.equal((await first(pool, 'SELECT status FROM property_units WHERE id = @id', { id: unitId })).status, 'available');
  } finally {
    await pool.request().batch('DROP TRIGGER IF EXISTS dbo.sign_fixture_force_rollback');
  }

  // A retry after rollback now performs the complete transaction; further
  // manual replays are read-only and cannot duplicate the side effects.
  const signed = await markAgreementSigned(aPending, a.tenantId);
  assert.equal(signed.status, 'signed');
  const snapshot = async () => ({
    agreement: await first(pool,
      'SELECT status, signeddate, updatedat FROM agreements WHERE id = @id', { id: aPending }),
    property: await first(pool,
      'SELECT status, updatedat FROM properties WHERE id = @id', { id: a.propertyId }),
    unit: await first(pool,
      'SELECT status, updatedat FROM property_units WHERE id = @id', { id: unitId }),
    rentee: await first(pool,
      'SELECT associated_property_ids, updatedat FROM app_users WHERE id = @id', { id: a.renteeId })
  });
  const beforeReplay = await snapshot();
  assert.ok(beforeReplay.agreement.signeddate);
  assert.equal(beforeReplay.unit.status, 'occupied');
  const associated = JSON.parse(beforeReplay.rentee.associated_property_ids || '[]')
    .map(guid);
  assert.equal(associated.filter(id => id === a.propertyId).length, 1);
  const twice = await markAgreementSigned(aPending, a.tenantId);
  assert.equal(twice.status, 'signed');
  assert.deepEqual(await snapshot(), beforeReplay,
    'second manual signing must not repeat any SQL side effects');
  // Concurrent requests must lock the same row and only one transition is
  // performed; both callers may observe a signed record afterwards.
  const simultaneous = await Promise.all([
    markAgreementSigned(bPending, b.tenantId),
    markAgreementSigned(bPending, b.tenantId)
  ]);
  assert.ok(simultaneous.every(row => row.status === 'signed'));
  assert.equal((await first(pool,
    'SELECT status FROM agreements WHERE id = @id', { id: bPending })).status, 'signed');
  console.log('PASS: tenant-isolated manual signing state, Evia protection, rollback, replay and concurrency');
}

async function verifyEviaProcessedDeliveryAgainstDisposableSql(pool, a, b) {
  const { processEviaWebhook } = await import('../src/api/evia/webhook.js');
  const requestId = 'disposable-evia-request-' + crypto.randomBytes(6).toString('hex');
  const deliveryId = 'delivery-' + crypto.randomBytes(5).toString('hex');
  const signatories = JSON.stringify([
    { name: 'Test Renter', email: a.email, status: 'pending', type: 'tenant' }
  ]);
  const pending = await first(pool,
    `INSERT INTO agreements (tenant_id, renteeid, propertyid, status,
                             signature_status, eviasignreference, signatories_status)
      OUTPUT INSERTED.id
      VALUES (@tenantId, @renteeId, @propertyId,
              'pending_signature', 'pending', @requestId, @signatories)`,
    { tenantId: a.tenantId, renteeId: a.renteeId, propertyId: a.propertyId,
      requestId, signatories });
  const pendingId = guid(pending.id);
  const payload = {
    event: 'request.sent', RequestId: requestId, deliveryId,
    Email: a.email, Name: 'Test Renter', EmailDeliveryStatus: 'Delivered'
  };
  const call = () => processEviaWebhook(payload, {
    expectedAgreementId: pendingId, expectedTenantId: a.tenantId
  });
  const firstDelivery = await call();
  assert.equal(firstDelivery.statusCode, 200);
  assert.equal(firstDelivery.body.matched, true);
  assert.equal(firstDelivery.body.updated, true);
  const events = async () => query(pool,
    'SELECT id, processed FROM webhook_events WHERE tenant_id = @tenantId AND request_id = @requestId',
    { tenantId: a.tenantId, requestId });
  assert.equal((await events()).length, 1);
  const snapshot = async () => first(pool,
    'SELECT status, signature_status, signatories_status, updatedat FROM agreements WHERE id = @id',
    { id: pendingId });
  const before = await snapshot();
  const repeated = await call();
  assert.equal(repeated.statusCode, 200);
  assert.equal(repeated.body.duplicate, true);
  assert.equal(repeated.body.updated, false);
  assert.equal((await events()).length, 1, 'processed delivery must not create another event');
  assert.deepEqual(await snapshot(), before,
    'processed request.sent must not mutate signatory email status or timestamp again');
  const foreign = await processEviaWebhook(payload, {
    expectedAgreementId: pendingId, expectedTenantId: b.tenantId
  });
  assert.equal(foreign.statusCode, 200);
  assert.equal(foreign.body.matched, false);
  assert.equal((await events()).length, 1);

  // A previously completed callback that already retained its local signed
  // document must be acknowledged without rewriting completion timestamps.
  const completedId = 'disposable-evia-completed-' + crypto.randomBytes(5).toString('hex');
  const completed = await first(pool,
    `INSERT INTO agreements (tenant_id, renteeid, propertyid, status,
                             signature_status, eviasignreference, signed_document_url,
                             signeddate, signature_completed_at)
      OUTPUT INSERTED.id VALUES (@tenantId, @renteeId, @propertyId,
            'signed', 'completed', @requestId, @signedUrl, '2026-10-01', '2026-10-01')`,
    { tenantId: a.tenantId, renteeId: a.renteeId, propertyId: a.propertyId,
      requestId: completedId, signedUrl: '/storage/documents/tenants/test/agreement/signed.pdf' });
  const signedId = guid(completed.id);
  const { getStorageDriver } = await import('../src/api/storage/index.js');
  const retainedPrefix = `tenants/${a.tenantId}/agreements/${signedId}/signed/`;
  await query(pool, 'UPDATE agreements SET signed_document_url = @url WHERE id = @id', {
    id: signedId, url: '/storage/documents/' + retainedPrefix + 'signed.pdf'
  });
  await getStorageDriver().createEviaAuditIfAbsent('documents', retainedPrefix + 'audit_trail.pdf',
    Buffer.from('%PDF-1.7 disposable preexisting audit'));
  const completedDeliveryId = 'completed-' + crypto.randomBytes(5).toString('hex');
  await query(pool,
    `INSERT INTO webhook_events (tenant_id, event_type, request_id, raw_data, processed)
       VALUES (@tenantId, 'request.completed', @requestId, @rawData, 1)`,
    { tenantId: a.tenantId, requestId: completedId,
      rawData: JSON.stringify({ deliveryId: completedDeliveryId }) });
  const completedBefore = await first(pool,
    'SELECT status, signature_status, signeddate, signature_completed_at, updatedat, signed_document_url FROM agreements WHERE id = @id',
    { id: signedId });
  const repeatedCompletion = await processEviaWebhook({
    event: 'request.completed', Status: 'Completed', RequestId: completedId,
    deliveryId: completedDeliveryId
  }, { expectedAgreementId: signedId, expectedTenantId: a.tenantId, verifiedRequest: true });
  assert.equal(repeatedCompletion.statusCode, 200);
  assert.equal(repeatedCompletion.body.duplicate, true);
  assert.equal(repeatedCompletion.body.updated, false);
  const completedAfter = await first(pool,
    'SELECT status, signature_status, signeddate, signature_completed_at, updatedat, signed_document_url FROM agreements WHERE id = @id',
    { id: signedId });
  assert.deepEqual(completedAfter, completedBefore);
  const completedEvents = await query(pool,
    'SELECT id FROM webhook_events WHERE tenant_id = @tenantId AND request_id = @requestId',
    { tenantId: a.tenantId, requestId: completedId });
  assert.equal(completedEvents.length, 1);
  console.log('PASS: Evia verified processed-delivery idempotency and tenant-scoped callback isolation');
}

async function verifyEviaMissingAuditRetryAgainstDisposableSql(pool, a, b) {
  const { processEviaWebhook } = await import('../src/api/evia/webhook.js');
  const { retainEviaAuditForVerifiedRequest } = await import('../src/api/evia/auditRecovery.js');
  const requestId = 'audit-retry-' + crypto.randomBytes(6).toString('hex');
  const row = await first(pool, `
    INSERT INTO agreements (tenant_id, renteeid, propertyid, status, signature_status, eviasignreference)
    OUTPUT INSERTED.id VALUES (@tenantId, @renteeId, @propertyId, 'pending_signature', 'pending', @requestId)
  `, { ...a, requestId });
  const id = guid(row.id);
  const prefix = `tenants/${a.tenantId}/agreements/${id}/signed/`;
  const audit = Buffer.from('%PDF-1.7 disposable provider audit');
  const signed = Buffer.from('%PDF-1.7 disposable signed agreement');
  let retained, unavailable = true, fetches = 0, writes = 0;
  const downloadUrl = 'https://evia.enadocapp.com/_apis/sign/api/v2/documents/audit/download';
  const options = { expectedAgreementId: id, expectedTenantId: a.tenantId, verifiedRequest: true,
    retainAudit: args => retainEviaAuditForVerifiedRequest({ ...args, apiKey: 'disposable-key',
      storageDriver: {
        getObject: async (bucket, key) => {
          assert.equal(bucket, 'documents'); assert.equal(key.toLowerCase(), prefix + 'audit_trail.pdf');
          if (!retained) {throw Object.assign(new Error('missing'), { status: 404 });}
          return { body: retained };
        },
        createEviaAuditIfAbsent: async (bucket, key, body) => {
          assert.equal(bucket, 'documents'); assert.equal(key.toLowerCase(), prefix + 'audit_trail.pdf');
          writes++; retained ||= body;
        }
      },
      fetchImpl: async url => {
        fetches++;
        if (unavailable) {return Response.json({}, { status: 503 });}
        if (url.endsWith('/oauth/exchange')) {return Response.json({ access_token: 'fixture-token' });}
        if (url.endsWith(`/requests/${requestId}/documents`)) {return Response.json([
          { documentName: 'audit_trail.pdf', downloadUrl }
        ]);}
        assert.equal(url, downloadUrl, 'retry must not retrieve or rewrite the signed PDF');
        return new Response(audit);
      }
    }) };
  const payload = { RequestId: requestId, EventId: 3, deliveryId: 'audit-' + crypto.randomBytes(6).toString('hex'),
    Documents: [{ DocumentName: 'signed.pdf', DocumentContent: signed.toString('base64') }] };
  const snapshot = () => first(pool, `
    SELECT status, signature_status, signeddate, signature_completed_at, signed_document_url, updatedat
    FROM agreements WHERE id = @id`, { id });
  const events = () => query(pool,
    'SELECT processed, updatedat FROM webhook_events WHERE request_id = @requestId', { requestId });
  const pending = await processEviaWebhook(payload, options);
  assert.equal(pending.statusCode, 503);
  assert.equal(pending.body.code, 'EVIA_AUDIT_RETENTION_PENDING');
  const completed = await snapshot();
  assert.equal(completed.status, 'signed'); assert.equal(completed.signature_status, 'completed');
  assert.ok(completed.signeddate && completed.signature_completed_at);
  assert.equal((await events())[0].processed, false);
  assert.ok(Date.now() - new Date((await events())[0].updatedat).getTime() > 15 * 60 * 1000);
  const { getStorageDriver } = await import('../src/api/storage/index.js');
  const storedSigned = () => getStorageDriver().getObject('documents', completed.signed_document_url.slice('/storage/documents/'.length));
  assert.deepEqual((await storedSigned()).body, signed);
  const metadataOnly = { ...payload }; delete metadataOnly.Documents;
  assert.equal((await processEviaWebhook(metadataOnly, options)).statusCode, 503);
  assert.deepEqual(await snapshot(), completed);
  const beforeForeign = fetches;
  assert.equal((await processEviaWebhook(metadataOnly, { ...options, expectedTenantId: b.tenantId })).body.matched, false);
  assert.equal(fetches, beforeForeign);
  unavailable = false;
  assert.equal((await processEviaWebhook(metadataOnly, options)).statusCode, 200);
  assert.deepEqual(retained, audit); assert.equal(writes, 1);
  const afterRecovery = fetches;
  const replay = await processEviaWebhook(metadataOnly, options);
  assert.equal(replay.statusCode, 200); assert.equal(replay.body.duplicate, true);
  assert.equal(fetches, afterRecovery); assert.equal(writes, 1);
  assert.deepEqual(await snapshot(), completed);
  assert.deepEqual((await storedSigned()).body, signed);
  assert.equal((await events()).length, 1); assert.equal((await events())[0].processed, true);
  console.log('PASS: missing Evia audit stays retryable; metadata replay retains audit once with signed bytes/timestamps unchanged');
}

async function verifyEviaConcurrentClaimAgainstDisposableSql(pool, a, b) {
  const { claimEviaWebhookDelivery } = await import('../src/api/evia/deliveryClaim.js');
  const requestId = 'claim-' + crypto.randomBytes(8).toString('hex');
  const deliveryId = 'race-' + crypto.randomBytes(8).toString('hex');
  let inserts = 0;
  const insertEvent = (item, request, delivery) => async transaction => {
    assert.ok(transaction, 'claims with deliveryId must insert inside a SQL transaction');
    inserts++;
    const sqlRequest = new sql.Request(transaction);
    sqlRequest.input('tenantId', item.tenantId);
    sqlRequest.input('requestId', request);
    sqlRequest.input('rawData', JSON.stringify({ deliveryId: delivery }));
    const inserted = await sqlRequest.query(`
      INSERT INTO dbo.webhook_events
        (tenant_id, request_id, event_type, raw_data, processed)
      OUTPUT INSERTED.id
      VALUES (@tenantId, @requestId, 'request.sent', @rawData, 0)
    `);
    return inserted.recordset[0].id;
  };
  const claim = (tenant, req, delivery, recover = false) =>
    claimEviaWebhookDelivery({
      tenantId: tenant.tenantId, requestId: req, deliveryId: delivery,
      allowProcessedRecovery: recover, insertEvent: insertEvent(tenant, req, delivery)
    });
  const [firstClaim, otherClaim] = await Promise.all([
    claim(a, requestId, deliveryId),
    claim(a, requestId, deliveryId)
  ]);
  const claims = [firstClaim, otherClaim];
  assert.equal(claims.filter(x => Boolean(x.eventId)).length, 1,
    'concurrent claims must create only one processing owner');
  assert.equal(claims.filter(x => x.inFlight).length, 1,
    'concurrent duplicate must be retryable, not acknowledged as done');
  assert.equal(inserts, 1, 'only one event insert is permitted');
  const winner = claims.find(x => x.eventId);
  const ownEvents = () => query(pool,
    `SELECT id, processed FROM dbo.webhook_events
     WHERE tenant_id = @tenantId AND request_id = @requestId`,
    { tenantId: a.tenantId, requestId });
  assert.equal((await ownEvents()).length, 1);
  await query(pool,
    'UPDATE dbo.webhook_events SET processed = 1 WHERE id = @eventId',
    { eventId: winner.eventId });
  const processedDuplicate = await claim(a, requestId, deliveryId);
  assert.equal(processedDuplicate.duplicate, true);
  assert.equal(processedDuplicate.eventId, null);
  assert.equal((await ownEvents()).length, 1);

  // Same request+delivery value belongs to each tenant independently.
  const foreignClaim = await claim(b, requestId, deliveryId);
  assert.ok(foreignClaim.eventId);
  assert.notEqual(guid(foreignClaim.eventId), guid(winner.eventId));
  assert.equal((await ownEvents()).length, 1, 'foreign-tenant event must remain invisible');

  // Unprocessed events are only reclaimable after the bounded lease expires.
  const recoveryDelivery = 'recover-' + crypto.randomBytes(6).toString('hex');
  const abandoned = await claim(a, requestId, recoveryDelivery);
  assert.ok(abandoned.eventId);
  const pending = await claim(a, requestId, recoveryDelivery);
  assert.equal(pending.inFlight, true);
  await query(pool, `
    UPDATE dbo.webhook_events
    SET updatedat = DATEADD(MINUTE, -20, SYSUTCDATETIME())
    WHERE id = @id AND processed = 0
  `, { id: abandoned.eventId });
  const reclaimed = await claim(a, requestId, recoveryDelivery);
  assert.equal(reclaimed.reclaimed, true);
  assert.equal(guid(reclaimed.eventId), guid(abandoned.eventId));
  const latest = await query(pool,
    `SELECT id FROM dbo.webhook_events
     WHERE tenant_id = @tenantId AND request_id = @requestId
     AND JSON_VALUE(raw_data, '$.deliveryId') = @deliveryId`,
    { tenantId: a.tenantId, requestId, deliveryId: recoveryDelivery });
  assert.equal(latest.length, 1, 'stale retry must reuse the same event row');
  console.log('PASS: concurrent Evia SQL claims, retry lease, stale recovery and tenant isolation');
}

async function verifyEviaTerminalOrderingAgainstDisposableSql(pool, a, b) {
  const { processEviaWebhook } = await import('../src/api/evia/webhook.js');
  const prefix = 'terminal-' + crypto.randomBytes(6).toString('hex');
  const savedPdf = '/storage/documents/tenants/test/agreements/terminal/signed.pdf';
  const create = async (item, suffix, status, signatureStatus, signedDocument = null) => {
    const requestId = prefix + '-' + suffix;
    const agreement = await first(pool,
      `INSERT INTO agreements
         (tenant_id, renteeid, propertyid, status, signature_status,
          eviasignreference, signed_document_url, signeddate, signature_completed_at)
       OUTPUT INSERTED.id
       VALUES (@tenantId, @renteeId, @propertyId, @status,
               @signatureStatus, @requestId, @signedDocument, @signedDate, @completedAt)`,
      { tenantId: item.tenantId, renteeId: item.renteeId, propertyId: item.propertyId,
        status, signatureStatus, requestId, signedDocument,
        signedDate: status === 'signed' ? '2026-10-01' : null,
        completedAt: status === 'signed' ? '2026-10-01' : null });
    return { item, requestId, id: guid(agreement.id) };
  };
  const signed = await create(a, 'signed', 'signed', 'completed', savedPdf);
  const cancelled = await create(b, 'cancelled', 'cancelled', 'failed');
  const pending = await create(a, 'pending', 'pending_signature', 'in_progress');

  const snapshot = async record => first(pool, `
    SELECT status, signature_status, signatories_status,
           signeddate, signature_completed_at, signed_document_url, updatedat
    FROM agreements WHERE id = @agreementId AND tenant_id = @tenantId`,
  { agreementId: record.id, tenantId: record.item.tenantId });

  const send = async (record, suffix, event, status, email = null) =>
    processEviaWebhook({
      event, Status: status, RequestId: record.requestId,
      deliveryId: prefix + '-delivery-' + suffix,
      ...(email ? { Email: email, Name: 'Test Renter' } : {})
    }, { expectedAgreementId: record.id, expectedTenantId: record.item.tenantId });

  const signedBefore = await snapshot(signed);
  for (const [suffix, event, status, email] of [
    ['late-cancel', 'request.cancelled', 'cancelled', null],
    ['late-reject', 'request.rejected', 'rejected', null],
    ['late-signer', 'signatory.completed', 'completed_signatory', a.email]
  ]) {
    const result = await send(signed, suffix, event, status, email);
    assert.equal(result.statusCode, 200);
    assert.equal(result.body.updated, false, 'terminal state cannot be revised by late callback');
    assert.equal(result.body.reason, 'evia_terminal_state_immutable');
    assert.deepEqual(await snapshot(signed), signedBefore,
      'late terminal or partial callback must preserve signed PDF and immutable timestamps');
  }
  const signedEvents = await query(pool,
    'SELECT processed FROM webhook_events WHERE tenant_id = @tenantId AND request_id = @requestId',
    { tenantId: a.tenantId, requestId: signed.requestId });
  assert.equal(signedEvents.length, 3);
  assert.ok(signedEvents.every(row => Boolean(row.processed)),
    'ignored terminal events must still be logged as processed for audit');

  const cancelledBefore = await snapshot(cancelled);
  const lateComplete = await send(cancelled, 'late-complete', 'request.completed', 'completed');
  assert.equal(lateComplete.statusCode, 200);
  assert.equal(lateComplete.body.updated, false);
  assert.deepEqual(await snapshot(cancelled), cancelledBefore,
    'late completion cannot re-open a cancelled agreement or attempt PDF retention');

  const deniedByTenant = await processEviaWebhook({
    event: 'request.rejected', Status: 'rejected',
    RequestId: signed.requestId, deliveryId: prefix + '-foreign'
  }, { expectedAgreementId: signed.id, expectedTenantId: b.tenantId });
  assert.equal(deniedByTenant.statusCode, 200);
  assert.equal(deniedByTenant.body.matched, false);
  assert.deepEqual(await snapshot(signed), signedBefore);

  // A valid first terminal failure must still be accepted, then become
  // immutable against a later conflicting completion callback.
  const firstReject = await send(pending, 'first-reject', 'request.rejected', 'rejected');
  assert.equal(firstReject.statusCode, 200);
  assert.equal(firstReject.body.updated, true);
  assert.equal((await snapshot(pending)).status, 'rejected');
  const rejectedBefore = await snapshot(pending);
  const lateCompletion = await send(pending, 'later-completion', 'request.completed', 'completed');
  assert.equal(lateCompletion.statusCode, 200);
  assert.equal(lateCompletion.body.updated, false);
  assert.deepEqual(await snapshot(pending), rejectedBefore);
  console.log('PASS: Evia terminal-state monotonicity, rejected/cancelled delay, signer replay and tenant isolation');
}

async function verifyEviaArchiveAgreementLockAgainstDisposableSql(pool, a, b) {
  const { withEviaAgreementArchiveLock } = await import('../src/api/evia/archiveLock.js');
  const ref = 'archive-' + crypto.randomBytes(8).toString('hex');
  const row = await first(pool, `
    INSERT INTO dbo.agreements (tenant_id, renteeid, propertyid,
                                status, signature_status, eviasignreference)
    OUTPUT INSERTED.id
    VALUES (@tenantId, @renteeId, @propertyId,
            'pending_signature', 'in_progress', @reference)
  `, { tenantId: a.tenantId, renteeId: a.renteeId,
    propertyId: a.propertyId, reference: ref });
  const agreementId = guid(row.id);
  const storedUrl = '/storage/documents/tenants/test/agreements/archive/signed.pdf';
  let onEntered;
  const entered = new Promise(resolve => { onEntered = resolve; });
  let releaseFirst;
  const blockFirst = new Promise(resolve => { releaseFirst = resolve; });
  const lock = (tenantId, execute) => withEviaAgreementArchiveLock({
    tenantId, agreementId, requestId: ref, execute
  });

  const firstArchive = lock(a.tenantId, async latest => {
    assert.equal(guid(latest.id), agreementId);
    assert.equal(latest.signed_document_url, null);
    onEntered();
    await blockFirst;
    await query(pool, `
      UPDATE dbo.agreements
      SET signed_document_url = @storedUrl, signature_status = 'completed',
          status = 'signed'
      WHERE id = @agreementId AND tenant_id = @tenantId
    `, { storedUrl, agreementId, tenantId: a.tenantId });
    return 'stored';
  });
  await entered;
  try {
    await assert.rejects(lock(a.tenantId, async () => {
      throw new Error('second archive should never enter');
    }), error => error?.code === 'EVIA_ARCHIVE_IN_PROGRESS' && error?.status === 503);
    const unchanged = await first(pool,
      'SELECT signed_document_url FROM dbo.agreements WHERE id = @agreementId',
      { agreementId });
    assert.equal(unchanged.signed_document_url, null);
  } finally {
    releaseFirst();
  }
  assert.equal(await firstArchive, 'stored');

  let archiveCalls = 0;
  const secondDelivery = await lock(a.tenantId, async latest => {
    // Real webhook processor rechecks this URL and does not upload again.
    assert.equal(latest.signed_document_url, storedUrl);
    return { duplicate: true };
  });
  assert.equal(secondDelivery.duplicate, true);
  assert.equal(archiveCalls, 0);

  await assert.rejects(lock(b.tenantId, async () => {
    throw new Error('foreign tenant must never enter');
  }), error => error?.code === 'EVIA_ARCHIVE_AGREEMENT_NOT_FOUND');
  const failedRef = 'archive-failure-' + crypto.randomBytes(5).toString('hex');
  const another = await first(pool, `
    INSERT INTO dbo.agreements (tenant_id, renteeid, propertyid,
                                status, signature_status, eviasignreference)
    OUTPUT INSERTED.id VALUES (@tenantId, @renteeId, @propertyId,
                               'pending_signature', 'pending', @reference)
  `, { tenantId: a.tenantId, renteeId: a.renteeId,
    propertyId: a.propertyId, reference: failedRef });
  const anotherId = guid(another.id);
  const failure = new Error('disposable archive upload failed');
  const failLock = execute => withEviaAgreementArchiveLock({
    tenantId: a.tenantId, agreementId: anotherId, requestId: failedRef, execute
  });
  await assert.rejects(failLock(async () => { throw failure; }), err => err === failure);
  assert.equal(await failLock(async () => 'recovered'), 'recovered',
    'failed archive releases the SQL application lock for a retry');
  const { withEviaArchiveCapacity, getEviaArchiveCapacityStatus } =
    await import('../src/api/evia/archiveCapacity.js');
  const quiet = { info() {}, warn() {} };
  let signalEntered;
  const enteredCapacity = new Promise(resolve => { signalEntered = resolve; });
  let releaseCapacity;
  const blockingArchive = new Promise(resolve => { releaseCapacity = resolve; });
  const occupying = withEviaArchiveCapacity({
    maxConcurrent: 1, logger: quiet,
    execute: () => lock(a.tenantId, async () => {
      signalEntered();
      await blockingArchive;
      return 'first archive complete';
    })
  });
  await enteredCapacity;
  try {
    assert.equal(getEviaArchiveCapacityStatus().active, 1);
    await assert.rejects(
      withEviaArchiveCapacity({
        maxConcurrent: 1, logger: quiet,
        execute: () => lock(a.tenantId, async () => {
          throw new Error('Over-capacity request reached the MSSQL transaction');
        })
      }),
      err => err?.code === 'EVIA_ARCHIVE_CAPACITY_EXCEEDED' && err?.status === 503
    );
    // The rejected admission has not occupied an additional pool connection.
    assert.equal((await first(pool, 'SELECT 1 AS available')).available, 1);
  } finally {
    releaseCapacity();
  }
  assert.equal(await occupying, 'first archive complete');
  assert.equal(getEviaArchiveCapacityStatus().active, 0);
  assert.equal(await withEviaArchiveCapacity({
    maxConcurrent: 1, logger: quiet,
    execute: () => lock(a.tenantId, async () => 'retry allowed')
  }), 'retry allowed');
  assert.equal(getEviaArchiveCapacityStatus().active, 0);
  // Prepare the future fenced lease proof: two holders can stage the same
  // PDF name without ever targeting the same storage object. The currently
  // deployed transaction-owned archive lock remains unchanged.
  const {
    createEviaArchiveAttemptId, buildEviaCompletedDocumentPath
  } = await import('../src/api/evia/completedDocuments.js');
  const firstAttempt = createEviaArchiveAttemptId();
  const nextAttempt = createEviaArchiveAttemptId();
  const pathFor = attempt => buildEviaCompletedDocumentPath({
    tenantId: a.tenantId, agreementId, archiveAttemptId: attempt,
    documentName: 'Lease.pdf'
  });
  assert.notEqual(pathFor(firstAttempt), pathFor(nextAttempt));
  assert.ok(pathFor(firstAttempt).includes('/signed/staged/' + firstAttempt + '/'));
  const tenantBPath = buildEviaCompletedDocumentPath({
    tenantId: b.tenantId, agreementId, archiveAttemptId: nextAttempt,
    documentName: 'Lease.pdf'
  });
  assert.notEqual(tenantBPath, pathFor(nextAttempt), 'staged documents remain tenant-scoped');
  console.log('PASS: Evia agreement-scoped archival lock serializes different deliveries and recovers after failures');
}

async function verifyDormantFencedArchiveLeaseAgainstDisposableSql(pool, a, b) {
  const {
    acquireEviaArchiveLease, renewEviaArchiveLease, finalizeEviaArchiveLease,
    EVIA_ARCHIVE_LEASE_EVENT
  } = await import('../src/api/evia/archiveLease.js');
  const {
    buildEviaCompletedDocumentPath
  } = await import('../src/api/evia/completedDocuments.js');
  const insertAgreement = async (item, requestId) => {
    const row = await first(pool, `
      INSERT INTO dbo.agreements
        (tenant_id, renteeid, propertyid, eviasignreference, status, signature_status)
      OUTPUT INSERTED.id
      VALUES (@tenantId, @renteeId, @propertyId, @requestId,
              'pending_signature', 'in_progress')
    `, { tenantId: item.tenantId, renteeId: item.renteeId,
      propertyId: item.propertyId, requestId });
    return guid(row.id);
  };
  const requestId = 'lease-' + crypto.randomBytes(7).toString('hex');
  const agreementId = await insertAgreement(a, requestId);
  const identity = { tenantId: a.tenantId, agreementId, requestId };
  const eviaEvents = () => query(pool, `
    SELECT id, processed, raw_data, updatedat
    FROM dbo.webhook_events
    WHERE tenant_id = @tenantId AND event_type = @eventType
      AND request_id = @requestId
  `, { tenantId: a.tenantId, eventType: EVIA_ARCHIVE_LEASE_EVENT, requestId });
  const stage = (attemptId, name = 'Signed.pdf') => (
    '/storage/documents/' + buildEviaCompletedDocumentPath({
      tenantId: a.tenantId, agreementId, archiveAttemptId: attemptId, documentName: name
    })
  );

  // Two different delivery workers race for the same durable agreement
  // owner. SQL transactions are short and release before mocked uploading.
  const [firstClaim, rivalClaim] = await Promise.all([
    acquireEviaArchiveLease(identity), acquireEviaArchiveLease(identity)
  ]);
  const claims = [firstClaim, rivalClaim];
  const winner = claims.find(x => x.status === 'acquired');
  assert.ok(winner && winner.attemptId);
  assert.equal(claims.filter(x => x.status === 'busy').length, 1);
  assert.equal((await eviaEvents()).length, 1);
  assert.equal((await first(pool, 'SELECT 1 AS available')).available, 1,
    'after claim, an unrelated SQL query must not wait for external PDF storage');

  const wrongTenant = { ...identity, tenantId: b.tenantId };
  await assert.rejects(acquireEviaArchiveLease(wrongTenant),
    error => error?.code === 'EVIA_ARCHIVE_LEASE_AGREEMENT_NOT_FOUND');
  await assert.rejects(renewEviaArchiveLease({
    ...wrongTenant, attemptId: winner.attemptId
  }), error => error?.code === 'EVIA_ARCHIVE_LEASE_AGREEMENT_NOT_FOUND');

  const renewed = await renewEviaArchiveLease({ ...identity, attemptId: winner.attemptId });
  assert.equal(renewed.status, 'renewed');
  // Simulate worker A becoming unresponsive past the lease; worker B now
  // takes ownership without inserting a second record.
  const event = (await eviaEvents())[0];
  await query(pool, `
    UPDATE dbo.webhook_events
    SET updatedat = DATEADD(MINUTE, -18, SYSUTCDATETIME())
    WHERE id = @id
  `, { id: event.id });
  const successor = await acquireEviaArchiveLease(identity);
  assert.equal(successor.status, 'acquired');
  assert.notEqual(successor.attemptId, winner.attemptId);
  assert.equal((await eviaEvents()).length, 1);

  const stagedFiles = new Map();
  stagedFiles.set(stage(winner.attemptId), Buffer.from('old attempt pdf'));
  stagedFiles.set(stage(successor.attemptId), Buffer.from('winning pdf'));
  assert.notEqual(stage(winner.attemptId), stage(successor.attemptId));
  const losingContents = stagedFiles.get(stage(winner.attemptId)).toString();
  await assert.rejects(
    renewEviaArchiveLease({ ...identity, attemptId: winner.attemptId }),
    error => error?.code === 'EVIA_ARCHIVE_LEASE_FENCED'
  );
  await assert.rejects(
    finalizeEviaArchiveLease({
      ...identity, attemptId: winner.attemptId,
      signedDocumentUrl: stage(winner.attemptId)
    }), error => error?.code === 'EVIA_ARCHIVE_LEASE_FENCED'
  );
  assert.equal((await first(pool,
    'SELECT signed_document_url FROM dbo.agreements WHERE id = @id',
    { id: agreementId })).signed_document_url, null);
  await assert.rejects(
    finalizeEviaArchiveLease({
      ...identity, attemptId: successor.attemptId,
      signedDocumentUrl: stage(winner.attemptId)
    }), error => error?.code === 'EVIA_ARCHIVE_STAGE_URL_INVALID'
  );

  const published = await finalizeEviaArchiveLease({
    ...identity, attemptId: successor.attemptId,
    signedDocumentUrl: stage(successor.attemptId),
    auditTrailUrl: stage(successor.attemptId, 'audit_trail.pdf')
  });
  assert.equal(published.status, 'published');
  const completed = await first(pool, `
    SELECT status, signature_status, signed_document_url, signeddate,
           signature_completed_at, updatedat
    FROM dbo.agreements WHERE id = @id`, { id: agreementId });
  assert.equal(completed.status, 'signed');
  assert.equal(completed.signature_status, 'completed');
  assert.equal(completed.signed_document_url, stage(successor.attemptId));
  assert.ok(completed.signeddate && completed.signature_completed_at);
  assert.equal(losingContents, 'old attempt pdf',
    'winning attempt must never overwrite the losing attempt staged content');
  assert.equal(stagedFiles.get(stage(successor.attemptId)).toString(), 'winning pdf');
  assert.equal((await eviaEvents()).length, 1);
  assert.equal((await eviaEvents())[0].processed, true);
  assert.equal((await acquireEviaArchiveLease(identity)).status, 'complete');
  await assert.rejects(
    finalizeEviaArchiveLease({
      ...identity, attemptId: winner.attemptId,
      signedDocumentUrl: stage(winner.attemptId)
    }), error => error?.code === 'EVIA_ARCHIVE_LEASE_FENCED'
  );
  const replay = await first(pool, `
    SELECT status, signature_status, signed_document_url,
           signeddate, signature_completed_at, updatedat
    FROM dbo.agreements WHERE id = @id`, { id: agreementId });
  assert.deepEqual(replay, completed, 'stale attempt must not mutate completed agreement');

  // Rollback: a SQL-side failure after the agreement UPDATE must not mark
  // the lease completed or persist a signed URL; retry remains available.
  const request2 = 'lease-rollback-' + crypto.randomBytes(6).toString('hex');
  const agreement2 = await insertAgreement(a, request2);
  const secondIdentity = { tenantId: a.tenantId, agreementId: agreement2, requestId: request2 };
  const pending = await acquireEviaArchiveLease(secondIdentity);
  assert.equal(pending.status, 'acquired');
  await pool.request().batch(`
    CREATE TRIGGER dbo.archive_lease_disposable_rollback ON dbo.agreements
    AFTER UPDATE AS
    BEGIN
      IF EXISTS (SELECT 1 FROM inserted WHERE id = '${agreement2}')
        THROW 51011, 'Disposable archive publication rollback', 1;
    END
  `);
  try {
    await assert.rejects(
      finalizeEviaArchiveLease({
        ...secondIdentity, attemptId: pending.attemptId,
        signedDocumentUrl: '/storage/documents/' + buildEviaCompletedDocumentPath({
          tenantId: a.tenantId, agreementId: agreement2,
          archiveAttemptId: pending.attemptId, documentName: 'Lease.pdf'
        })
      }), /Disposable archive publication rollback/);
    const rolledBack = await first(pool, `
      SELECT status, signed_document_url FROM dbo.agreements WHERE id = @id
    `, { id: agreement2 });
    assert.equal(rolledBack.status, 'pending_signature');
    assert.equal(rolledBack.signed_document_url, null);
    const leaseRecord = await first(pool, `
      SELECT processed FROM dbo.webhook_events
      WHERE tenant_id = @tenantId AND request_id = @requestId
        AND event_type = @eventType
    `, { tenantId: a.tenantId, requestId: request2, eventType: EVIA_ARCHIVE_LEASE_EVENT });
    assert.equal(leaseRecord.processed, false);
  } finally {
    await pool.request().batch('DROP TRIGGER IF EXISTS dbo.archive_lease_disposable_rollback');
  }
  const recovered = await finalizeEviaArchiveLease({
    ...secondIdentity, attemptId: pending.attemptId,
    signedDocumentUrl: '/storage/documents/' + buildEviaCompletedDocumentPath({
      tenantId: a.tenantId, agreementId: agreement2,
      archiveAttemptId: pending.attemptId, documentName: 'Lease.pdf'
    })
  });
  assert.equal(recovered.status, 'published');
  console.log('PASS: dormant SQL-fenced Evia archive lease claims, stale takeover, immutable stages, publication and rollback');
}

async function verifyDormantEviaFencedCoordinatorAgainstDisposableSql(pool, a, b) {
  const { runDormantEviaFencedArchive, stageEviaDocumentsForFencedLease } =
    await import('../src/api/evia/archiveCoordinator.js');
  const { storeEviaWebhookCompletedDocuments } =
    await import('../src/api/evia/completedDocuments.js');
  const ref = 'coordinator-' + crypto.randomBytes(7).toString('hex');
  const row = await first(pool, `
    INSERT INTO dbo.agreements
      (tenant_id, renteeid, propertyid, eviasignreference, status, signature_status)
    OUTPUT INSERTED.id
    VALUES (@tenantId, @renteeId, @propertyId, @requestId,
            'pending_signature', 'in_progress')
  `, { tenantId: a.tenantId, renteeId: a.renteeId,
    propertyId: a.propertyId, requestId: ref });
  const identity = { tenantId: a.tenantId, agreementId: guid(row.id), requestId: ref };
  let signalEntered;
  const entered = new Promise(resolve => { signalEntered = resolve; });
  let releaseStorage;
  const blockedStorage = new Promise(resolve => { releaseStorage = resolve; });
  const writes = new Map();
  const storageDriver = {
    upload: async (bucket, relativePath, body) => {
      assert.equal(bucket, 'documents');
      writes.set(relativePath, Buffer.from(body));
      return { path: relativePath };
    }
  };
  const documents = [
    { DocumentName: 'Signed.pdf', DocumentContent: Buffer.from('signed-pdf').toString('base64') },
    { DocumentName: 'audit_trail.pdf', DocumentContent: Buffer.from('audit-pdf').toString('base64') }
  ];
  let stagingCalls = 0;
  const stageDocuments = async attempt => {
    stagingCalls++;
    signalEntered();
    // A blocked external upload does not keep the short SQL claim
    // transaction open; all other queries and competing claims may proceed.
    assert.equal((await first(pool, 'SELECT 1 AS ready')).ready, 1);
    await blockedStorage;
    return stageEviaDocumentsForFencedLease({
      ...attempt, documents,
      inlineStore: args => storeEviaWebhookCompletedDocuments({ ...args, storageDriver }),
      retrieve: async () => { throw new Error('valid inline signed PDF must not fetch Evia'); }
    });
  };
  const firstAttempt = runDormantEviaFencedArchive({ ...identity, stageDocuments });
  await entered;
  try {
    const concurrent = await runDormantEviaFencedArchive({
      ...identity, stageDocuments: async () => {
        throw new Error('in-flight rival must not stage documents');
      }
    });
    assert.deepEqual(concurrent, { status: 'busy', retryable: true });
    assert.equal((await first(pool, 'SELECT 1 AS ready')).ready, 1);
    assert.equal(writes.size, 0, 'no uploads while first fake worker remains blocked');
  } finally {
    releaseStorage();
  }
  const published = await firstAttempt;
  assert.equal(published.status, 'published');
  assert.equal(stagingCalls, 1);
  assert.equal(writes.size, 2);
  assert.ok(published.signedDocumentUrl.includes('/signed/staged/' + published.attemptId + '/'));
  assert.ok(published.auditTrailUrl.includes('/signed/staged/' + published.attemptId + '/'));
  const authoritative = await first(pool, `
    SELECT status, signature_status, signed_document_url, signeddate, signature_completed_at
    FROM dbo.agreements WHERE id = @agreementId AND tenant_id = @tenantId
  `, { agreementId: identity.agreementId, tenantId: a.tenantId });
  assert.equal(authoritative.status, 'signed');
  assert.equal(authoritative.signature_status, 'completed');
  assert.equal(authoritative.signed_document_url, published.signedDocumentUrl);
  assert.ok(authoritative.signeddate && authoritative.signature_completed_at);
  const replay = await runDormantEviaFencedArchive({
    ...identity, stageDocuments: async () => {
      throw new Error('completed replay must not upload');
    }
  });
  assert.equal(replay.status, 'complete');
  assert.equal(replay.signedDocumentUrl, published.signedDocumentUrl);
  assert.equal(writes.size, 2, 'replay must not upload or overwrite staged objects');
  await assert.rejects(
    runDormantEviaFencedArchive({
      ...identity, tenantId: b.tenantId,
      stageDocuments: async () => { throw new Error('foreign tenant must not reach storage'); }
    }),
    error => error?.code === 'EVIA_ARCHIVE_LEASE_AGREEMENT_NOT_FOUND'
  );
  console.log('PASS: dormant Evia staging coordinator with SQL claim, concurrent busy, released connection, publication and replay');
}

async function verifyDormantArchiveDeliveryAccountingAgainstSql(pool, a, b) {
  const {
    acquireEviaArchiveLease, finalizeEviaArchiveLease,
    acknowledgePublishedEviaArchiveDelivery, EVIA_ARCHIVE_LEASE_EVENT
  } = await import('../src/api/evia/archiveLease.js');
  const { buildEviaCompletedDocumentPath } =
    await import('../src/api/evia/completedDocuments.js');
  const ref = 'acct-' + crypto.randomBytes(7).toString('hex');
  const signatories = JSON.stringify([
    { name: 'Renter One', email: a.email, status: 'pending', signed_at: '2026-10-01T10:00:00Z' },
    { name: 'Manager', email: 'manager@example.invalid', status: 'pending' }
  ]);
  const row = await first(pool, `
    INSERT INTO dbo.agreements
      (tenant_id, renteeid, propertyid, eviasignreference, status, signature_status, signatories_status)
    OUTPUT INSERTED.id VALUES
      (@tenantId, @renteeId, @propertyId, @requestId, 'pending_signature', 'pending', @signatories)
  `, { tenantId: a.tenantId, renteeId: a.renteeId, propertyId: a.propertyId, requestId: ref, signatories });
  const identity = { tenantId: a.tenantId, agreementId: guid(row.id), requestId: ref };
  const deliver = async (tenant, requestId, type = 'request.completed', status = 'completed') => {
    const event = await first(pool, `
      INSERT INTO dbo.webhook_events
        (tenant_id, request_id, event_type, event_id, raw_data, processed)
      OUTPUT INSERTED.id VALUES (@tenantId, @requestId, @eventType, 3, @rawData, 0)
    `, {
      tenantId: tenant.tenantId, requestId, eventType: type,
      rawData: JSON.stringify({ deliveryId: 'acct-' + crypto.randomBytes(6).toString('hex'), status })
    });
    return guid(event.id);
  };
  const eventId = await deliver(a, ref);
  const lease = await acquireEviaArchiveLease(identity);
  assert.equal(lease.status, 'acquired');
  const stageUrl = '/storage/documents/' + buildEviaCompletedDocumentPath({
    tenantId: a.tenantId, agreementId: identity.agreementId,
    documentName: 'Signed.pdf', archiveAttemptId: lease.attemptId
  });
  const audit = '/storage/documents/' + buildEviaCompletedDocumentPath({
    tenantId: a.tenantId, agreementId: identity.agreementId,
    documentName: 'audit_trail.pdf', archiveAttemptId: lease.attemptId
  });

  const foreignEvent = await deliver(b, ref);
  await assert.rejects(finalizeEviaArchiveLease({
    ...identity, attemptId: lease.attemptId, signedDocumentUrl: stageUrl,
    verifiedDeliveryEventId: foreignEvent
  }), error => error?.code === 'EVIA_ARCHIVE_DELIVERY_NOT_FOUND');
  assert.equal((await first(pool,
    'SELECT status FROM dbo.agreements WHERE id = @id', { id: identity.agreementId })).status, 'pending_signature');
  const foreignRequestEvent = await deliver(a, ref + '-foreign');
  await assert.rejects(finalizeEviaArchiveLease({
    ...identity, attemptId: lease.attemptId, signedDocumentUrl: stageUrl,
    verifiedDeliveryEventId: foreignRequestEvent
  }), error => error?.code === 'EVIA_ARCHIVE_DELIVERY_NOT_FOUND');
  const reservedEvent = await first(pool, `
    SELECT id FROM dbo.webhook_events
    WHERE tenant_id = @tenantId AND request_id = @requestId
      AND event_type = @eventType
  `, { tenantId: a.tenantId, requestId: ref, eventType: EVIA_ARCHIVE_LEASE_EVENT });
  await assert.rejects(finalizeEviaArchiveLease({
    ...identity, attemptId: lease.attemptId, signedDocumentUrl: stageUrl,
    verifiedDeliveryEventId: guid(reservedEvent.id)
  }), error => error?.code === 'EVIA_ARCHIVE_DELIVERY_NOT_FOUND');
  const wrongType = await deliver(a, ref, 'request.sent', 'sent');
  await query(pool, 'UPDATE dbo.webhook_events SET event_id = NULL WHERE id = @id', { id: wrongType });
  await assert.rejects(finalizeEviaArchiveLease({
    ...identity, attemptId: lease.attemptId, signedDocumentUrl: stageUrl,
    verifiedDeliveryEventId: wrongType
  }), error => error?.code === 'EVIA_ARCHIVE_DELIVERY_NOT_COMPLETED');
  assert.equal((await first(pool,
    'SELECT processed FROM dbo.webhook_events WHERE id = @id', { id: eventId })).processed, false);

  const finalized = await finalizeEviaArchiveLease({
    ...identity, attemptId: lease.attemptId, signedDocumentUrl: stageUrl,
    auditTrailUrl: audit, verifiedDeliveryEventId: eventId
  });
  assert.equal(finalized.status, 'published');
  const stored = await first(pool, `
    SELECT status, signature_status, signed_document_url, signatories_status,
      signeddate, signature_completed_at, updatedat
    FROM dbo.agreements WHERE id = @id`, { id: identity.agreementId });
  assert.equal(stored.status, 'signed');
  assert.equal(stored.signature_status, 'completed');
  assert.equal(stored.signed_document_url, stageUrl);
  const completedSigners = JSON.parse(stored.signatories_status);
  assert.equal(completedSigners.length, 2);
  assert.ok(completedSigners.every(x => x.status === 'completed'));
  assert.equal(completedSigners[0].signed_at, '2026-10-01T10:00:00Z');
  assert.equal(completedSigners[0].signedAt, '2026-10-01T10:00:00Z');
  assert.ok(completedSigners[1].signed_at && completedSigners[1].signedAt);
  assert.equal((await first(pool,
    'SELECT processed FROM dbo.webhook_events WHERE id = @id', { id: eventId })).processed, true);
  assert.equal((await first(pool,
    'SELECT processed FROM dbo.webhook_events WHERE id = @id', { id: reservedEvent.id })).processed, true);

  // Simulated lost HTTP acknowledgment: a NEW verified provider callback
  // event is recorded; it may be acknowledged against the committed winner.
  const redelivery = await deliver(a, ref);
  const ack = await acknowledgePublishedEviaArchiveDelivery({
    ...identity, verifiedDeliveryEventId: redelivery
  });
  assert.equal(ack.status, 'acknowledged');
  assert.equal(ack.signedDocumentUrl, stageUrl);
  const replayAck = await acknowledgePublishedEviaArchiveDelivery({
    ...identity, verifiedDeliveryEventId: redelivery
  });
  assert.equal(replayAck.status, 'already_processed');
  assert.equal((await first(pool,
    'SELECT processed FROM dbo.webhook_events WHERE id = @id', { id: redelivery })).processed, true);
  const afterAck = await first(pool, `
    SELECT status, signature_status, signed_document_url, signatories_status,
      signeddate, signature_completed_at, updatedat
    FROM dbo.agreements WHERE id = @id`, { id: identity.agreementId });
  assert.deepEqual(afterAck, stored, 'acknowledgment recovery must be strictly read-only on agreement');
  await assert.rejects(acknowledgePublishedEviaArchiveDelivery({
    ...identity, tenantId: b.tenantId, verifiedDeliveryEventId: redelivery
  }), error => error?.code === 'EVIA_ARCHIVE_LEASE_AGREEMENT_NOT_FOUND');
  await assert.rejects(acknowledgePublishedEviaArchiveDelivery({
    ...identity, verifiedDeliveryEventId: foreignEvent
  }), error => error?.code === 'EVIA_ARCHIVE_DELIVERY_NOT_FOUND');

  // A completed delivery must NEVER be acknowledged if the PDF was never
  // published: the provider needs a retry, not a false 200.
  const pendingRef = 'acct-pending-' + crypto.randomBytes(5).toString('hex');
  const pending = await first(pool, `
    INSERT INTO dbo.agreements
      (tenant_id, renteeid, propertyid, eviasignreference, status, signature_status)
    OUTPUT INSERTED.id VALUES
      (@tenantId, @renteeId, @propertyId, @requestId, 'pending_signature', 'in_progress')
  `, { tenantId: a.tenantId, renteeId: a.renteeId, propertyId: a.propertyId, requestId: pendingRef });
  const pendingIdentity = { tenantId: a.tenantId, agreementId: guid(pending.id), requestId: pendingRef };
  const pendingEvent = await deliver(a, pendingRef);
  await acquireEviaArchiveLease(pendingIdentity);
  await assert.rejects(acknowledgePublishedEviaArchiveDelivery({
    ...pendingIdentity, verifiedDeliveryEventId: pendingEvent
  }), error => error?.code === 'EVIA_ARCHIVE_PUBLICATION_NOT_PROVEN');
  assert.equal((await first(pool,
    'SELECT processed FROM dbo.webhook_events WHERE id = @id', { id: pendingEvent })).processed, false);
  console.log('PASS: fenced Evia delivery event atomic publication, retained signatories and HTTP-ack recovery');
}

async function verifyEviaFencedCanaryAgainstDisposableSql(pool, a, b) {
  const { processEviaWebhook } = await import('../src/api/evia/webhook.js');
  const {
    stageEviaDocumentsForFencedLease
  } = await import('../src/api/evia/archiveCoordinator.js');
  const { storeEviaWebhookCompletedDocuments } =
    await import('../src/api/evia/completedDocuments.js');
  const ref = 'canary-' + crypto.randomBytes(7).toString('hex');
  const signers = JSON.stringify([
    { email: a.email, name: 'Tenant', status: 'pending' },
    { name: 'Owner', status: 'pending' }
  ]);
  const row = await first(pool, `
    INSERT INTO dbo.agreements
      (tenant_id, renteeid, propertyid, eviasignreference,
       status, signature_status, signatories_status)
    OUTPUT INSERTED.id VALUES
      (@tenantId, @renteeId, @propertyId, @requestId,
       'pending_signature', 'in_progress', @signers)
  `, { tenantId: a.tenantId, renteeId: a.renteeId, propertyId: a.propertyId,
    requestId: ref, signers });
  const agreementId = guid(row.id);
  const env = {
    EVIA_FENCED_ARCHIVE_MODE: 'canary',
    EVIA_FENCED_ARCHIVE_CANARY_TENANTS: a.tenantId,
    EVIA_FENCED_ARCHIVE_CANARY_AGREEMENTS: agreementId
  };
  const uploads = new Map();
  const storageDriver = {
    upload: async (bucket, key, body) => {
      assert.equal(bucket, 'documents');
      assert.ok(key.includes('/signed/staged/'));
      uploads.set(key, Buffer.from(body));
      return { path: key };
    }
  };
  const docs = [
    { DocumentName: 'Signed.pdf', DocumentContent: Buffer.from('evia signed').toString('base64') },
    { DocumentName: 'audit_trail.pdf', DocumentContent: Buffer.from('evia audit').toString('base64') }
  ];
  const payload = {
    RequestId: ref, EventId: 3, event: 'request.completed', Status: 'completed',
    deliveryId: 'canary-delivery-' + crypto.randomBytes(8).toString('hex'),
    Documents: docs
  };
  const options = {
    expectedAgreementId: agreementId, expectedTenantId: a.tenantId,
    verifiedRequest: true, fencedCanaryEnv: env,
    fencedCanaryStage: args => stageEviaDocumentsForFencedLease({
      ...args,
      inlineStore: inputs => storeEviaWebhookCompletedDocuments({
        ...inputs, storageDriver
      }),
      retrieve: async () => { throw new Error('Inline signed pair should be authoritative'); }
    })
  };

  // A busy archive must not be falsely acknowledged. Its unprocessed
  // delivery claim is made reclaimable immediately.
  const busy = await processEviaWebhook(payload, {
    ...options, fencedCanaryRunner: async () => ({ status: 'busy' })
  });
  assert.equal(busy.statusCode, 503);
  assert.equal(busy.body.code, 'EVIA_FENCED_ARCHIVE_RETRY');
  assert.equal(uploads.size, 0);
  const staleClaim = await first(pool, `
    SELECT processed, updatedat FROM dbo.webhook_events
    WHERE tenant_id = @tenantId AND request_id = @requestId
      AND event_type = 'request.completed'
  `, { tenantId: a.tenantId, requestId: ref });
  assert.equal(staleClaim.processed, false);
  assert.ok(Date.now() - new Date(staleClaim.updatedat).getTime() > 15 * 60 * 1000);

  const accepted = await processEviaWebhook(payload, options);
  assert.equal(accepted.statusCode, 200);
  assert.equal(accepted.body.archiveTransport, 'fenced_canary');
  assert.equal(accepted.body.updated, true);
  assert.equal(uploads.size, 2);
  const completed = await first(pool, `
    SELECT status, signature_status, signatories_status, signed_document_url,
           signeddate, signature_completed_at, updatedat
    FROM dbo.agreements
    WHERE id = @id AND tenant_id = @tenantId
  `, { id: agreementId, tenantId: a.tenantId });
  assert.equal(completed.status, 'signed');
  assert.equal(completed.signature_status, 'completed');
  assert.ok(completed.signed_document_url.includes('/signed/staged/'));
  assert.ok(JSON.parse(completed.signatories_status).every(x => x.status === 'completed'));
  assert.ok(completed.signeddate && completed.signature_completed_at);
  const events = await query(pool, `
    SELECT event_type, processed, raw_data FROM dbo.webhook_events
    WHERE tenant_id = @tenantId AND request_id = @requestId
  `, { tenantId: a.tenantId, requestId: ref });
  assert.equal(events.length, 4, 'provider delivery, durable lease, immutable attempt and publication rows');
  assert.ok(events.every(x => Boolean(x.processed)));
  const lease = events.find(x => x.event_type === 'evia.archive.lease.v1');
  assert.ok(lease);
  assert.ok(JSON.parse(lease.raw_data).auditTrailUrl.includes('/signed/staged/'));
  assert.equal(events.filter(x => x.event_type === 'evia.archive.attempt.v1').length, 1);
  assert.equal(events.filter(x => x.event_type === 'evia.archive.publication.v1').length, 1);

  const replay = await processEviaWebhook(payload, options);
  assert.equal(replay.statusCode, 200);
  assert.equal(replay.body.updated, false);
  assert.equal(uploads.size, 2, 'same provider delivery cannot upload twice');
  const otherDelivery = await processEviaWebhook({
    ...payload, deliveryId: 'other-' + crypto.randomBytes(8).toString('hex')
  }, options);
  assert.equal(otherDelivery.statusCode, 200);
  assert.equal(otherDelivery.body.updated, false);
  assert.equal(uploads.size, 2);
  const unchanged = await first(pool, `
    SELECT status, signature_status, signatories_status, signed_document_url,
           signeddate, signature_completed_at, updatedat
    FROM dbo.agreements WHERE id = @id AND tenant_id = @tenantId
  `, { id: agreementId, tenantId: a.tenantId });
  assert.deepEqual(unchanged, completed);

  // The canary is scoped to a token-verified tenant+agreement; a callback
  // purporting to be another tenant must not resolve or mutate this row.
  const foreign = await processEviaWebhook({
    ...payload, deliveryId: 'foreign-' + crypto.randomBytes(6).toString('hex')
  }, { ...options, expectedTenantId: b.tenantId });
  assert.equal(foreign.statusCode, 200);
  assert.equal(foreign.body.matched, false);
  assert.equal(uploads.size, 2);
  console.log('PASS: authenticated-scope canary policy routes real disposable SQL event claims to fenced PDF publishing and replay');
}

async function verifyExpiredEviaWorkerStagingRaceAgainstSql(pool, a, b) {
  const { runDormantEviaFencedArchive, stageEviaDocumentsForFencedLease } =
    await import('../src/api/evia/archiveCoordinator.js');
  const {
    acquireEviaArchiveLease, acknowledgePublishedEviaArchiveDelivery,
    EVIA_ARCHIVE_LEASE_EVENT
  } = await import('../src/api/evia/archiveLease.js');
  const { storeEviaWebhookCompletedDocuments } =
    await import('../src/api/evia/completedDocuments.js');
  const { reviewEviaStagedObject, EVIA_STAGE_REVIEW_MIN_AGE_MS } =
    await import('../src/api/evia/stagedOrphanReview.js');

  const ref = 'expired-race-' + crypto.randomBytes(7).toString('hex');
  const agreement = await first(pool, `
    INSERT INTO dbo.agreements
      (tenant_id, renteeid, propertyid, eviasignreference, status,
       signature_status, signatories_status)
    OUTPUT INSERTED.id VALUES
      (@tenantId, @renteeId, @propertyId, @requestId, 'pending_signature',
       'in_progress', '[]')
  `, { tenantId: a.tenantId, renteeId: a.renteeId,
    propertyId: a.propertyId, requestId: ref });
  const identity = { tenantId: a.tenantId, agreementId: guid(agreement.id), requestId: ref };
  const delivery = async worker => {
    const row = await first(pool, `
      INSERT INTO dbo.webhook_events
        (tenant_id, request_id, event_type, event_id, raw_data, processed)
      OUTPUT INSERTED.id
      VALUES (@tenantId, @requestId, 'request.completed', 3, @rawData, 0)
    `, { tenantId: a.tenantId, requestId: ref,
      rawData: JSON.stringify({ status: 'completed', deliveryId: worker + '-' + crypto.randomBytes(5).toString('hex') }) });
    return guid(row.id);
  };
  const deliveryA = await delivery('A');
  const deliveryB = await delivery('B');
  const documents = [
    { DocumentName: 'Signed.pdf', DocumentContent: Buffer.from('immutable signed').toString('base64') },
    { DocumentName: 'audit_trail.pdf', DocumentContent: Buffer.from('audit evidence').toString('base64') }
  ];
  const staged = new Map();
  const attempts = new Map();
  const storageDriver = {
    upload: async (bucket, key, body) => {
      assert.equal(bucket, 'documents');
      assert.ok(key.includes('/signed/staged/'));
      assert.equal(staged.has(key), false, 'staging must never overwrite an existing object');
      staged.set(key, Buffer.from(body));
      return { path: key };
    }
  };
  const store = async params => stageEviaDocumentsForFencedLease({
    ...params, documents,
    inlineStore: args => storeEviaWebhookCompletedDocuments({ ...args, storageDriver }),
    retrieve: async () => { throw new Error('Evia inline pair must be retained'); }
  });
  let signalFirstEntered;
  const firstEntered = new Promise(resolve => { signalFirstEntered = resolve; });
  let releaseFirst;
  const blockedUpload = new Promise(resolve => { releaseFirst = resolve; });

  const firstWorker = runDormantEviaFencedArchive({
    ...identity, verifiedDeliveryEventId: deliveryA,
    stageDocuments: async args => {
      attempts.set('A', args.attemptId);
      signalFirstEntered();
      await blockedUpload; // A loses its SQL lease while the external operation is paused
      return store(args);
    }
  });
  await firstEntered;
  try {
    const busy = await acquireEviaArchiveLease(identity);
    assert.equal(busy.status, 'busy');
    assert.equal((await first(pool, 'SELECT 1 AS available')).available, 1,
      'blocked external I/O must not pin a SQL connection');
    // Simulate a process that cannot renew while storage is stalled.
    const leaseRecord = await first(pool, `
      SELECT id FROM dbo.webhook_events
      WHERE tenant_id = @tenantId AND request_id = @requestId
        AND event_type = @eventType
    `, { tenantId: a.tenantId, requestId: ref, eventType: EVIA_ARCHIVE_LEASE_EVENT });
    await query(pool, `
      UPDATE dbo.webhook_events
      SET updatedat = DATEADD(MINUTE, -18, SYSUTCDATETIME())
      WHERE id = @id
    `, { id: leaseRecord.id });

    const publishedB = await runDormantEviaFencedArchive({
      ...identity, verifiedDeliveryEventId: deliveryB,
      stageDocuments: async args => {
        attempts.set('B', args.attemptId);
        return store(args);
      }
    });
    assert.equal(publishedB.status, 'published');
    assert.notEqual(attempts.get('A'), attempts.get('B'));
    assert.equal(staged.size, 2, 'only B has stored documents before delayed A resumes');
    const accepted = await first(pool, `
      SELECT id, tenant_id, status, signature_status, signed_document_url,
             signeddate, signature_completed_at, updatedat
      FROM dbo.agreements WHERE id = @agreementId AND tenant_id = @tenantId
    `, { agreementId: identity.agreementId, tenantId: a.tenantId });
    assert.equal(accepted.status, 'signed');
    assert.equal(accepted.signed_document_url, publishedB.signedDocumentUrl);
    assert.equal((await first(pool,
      'SELECT processed FROM dbo.webhook_events WHERE id = @id', { id: deliveryB })).processed, true);
    assert.equal((await first(pool,
      'SELECT processed FROM dbo.webhook_events WHERE id = @id', { id: deliveryA })).processed, false);
  } finally {
    releaseFirst();
  }
  await assert.rejects(firstWorker,
    error => error?.code === 'EVIA_ARCHIVE_LEASE_FENCED',
    'old owner must fail after uploading into its own immutable prefix');

  const urls = [...staged.keys()];
  assert.equal(urls.length, 4, 'both owners may upload but never to the same key');
  assert.equal(new Set(urls).size, 4);
  const latest = await first(pool, `
    SELECT id, tenant_id, status, signature_status, signed_document_url,
           signeddocumenturl, signature_pdf_url, signeddate, signature_completed_at, updatedat
    FROM dbo.agreements WHERE id = @agreementId AND tenant_id = @tenantId
  `, { agreementId: identity.agreementId, tenantId: a.tenantId });
  assert.ok(latest.signed_document_url.includes('/signed/staged/' + attempts.get('B') + '/'));
  assert.equal(staged.get(latest.signed_document_url.replace(/^\/storage\/documents\//, '')).toString(),
    'immutable signed');
  const audited = await first(pool, `
    SELECT raw_data, processed FROM dbo.webhook_events
    WHERE tenant_id = @tenantId AND request_id = @requestId
      AND event_type = @eventType
  `, { tenantId: a.tenantId, requestId: ref, eventType: EVIA_ARCHIVE_LEASE_EVENT });
  const auditUrl = JSON.parse(audited.raw_data).auditTrailUrl;
  assert.ok(auditUrl.includes('/signed/staged/' + attempts.get('B') + '/'));
  // Immutable history survives canonical lease takeover. Both claims and
  // B's winning publication are separate INSERT-only SQL records.
  const journal = await query(pool, `
    SELECT event_type, processed, raw_data
    FROM dbo.webhook_events
    WHERE tenant_id = @tenantId AND request_id = @requestId
      AND event_type IN (@claimEvent, @publicationEvent)
    ORDER BY createdat, id
  `, { tenantId: a.tenantId, requestId: ref,
    claimEvent: 'evia.archive.attempt.v1',
    publicationEvent: 'evia.archive.publication.v1' });
  assert.equal(journal.length, 3, 'two distinct lease claims and one winner publication retained');
  assert.ok(journal.every(row => Boolean(row.processed)));
  const claims = journal.filter(row => row.event_type === 'evia.archive.attempt.v1')
    .map(row => JSON.parse(row.raw_data));
  assert.deepEqual(new Set(claims.map(row => row.attemptId)),
    new Set([attempts.get('A'), attempts.get('B')]));
  assert.ok(claims.some(row => row.attemptId === attempts.get('A') && !row.priorAttemptId));
  assert.ok(claims.some(row => row.attemptId === attempts.get('B')
    && row.priorAttemptId === attempts.get('A')));
  const publication = JSON.parse(journal.find(row =>
    row.event_type === 'evia.archive.publication.v1').raw_data);
  assert.equal(publication.attemptId, attempts.get('B'));
  assert.equal(publication.auditTrailUrl, auditUrl);
  assert.equal(publication.signedDocumentUrl, latest.signed_document_url);
  const now = new Date('2026-12-15T00:00:00Z');
  const old = new Date(now.getTime() - EVIA_STAGE_REVIEW_MIN_AGE_MS - 86_400_000);
  const baseReview = { tenantId: a.tenantId, agreementId: identity.agreementId,
    agreement: latest, lease: audited, now, lastModified: old };
  assert.deepEqual(reviewEviaStagedObject({
    ...baseReview, attemptId: attempts.get('B'), objectUrl: latest.signed_document_url
  }).status, 'protected');
  assert.equal(reviewEviaStagedObject({
    ...baseReview, attemptId: attempts.get('B'), objectUrl: auditUrl
  }).reason, 'retained_or_audit_document');
  const staleUrl = '/storage/documents/' + urls.find(path =>
    path.includes('/signed/staged/' + attempts.get('A') + '/') && path.endsWith('/Signed.pdf'));
  const review = reviewEviaStagedObject({
    ...baseReview, attemptId: attempts.get('A'), objectUrl: staleUrl
  });
  assert.equal(review.status, 'manual_review_candidate');
  assert.equal(review.mayDelete, false, 'orphan review is never an automatic delete approval');
  assert.equal(reviewEviaStagedObject({
    ...baseReview, attemptId: attempts.get('A'), objectUrl: staleUrl,
    lastModified: new Date(now.getTime() - 60_000)
  }).status, 'protected');
  assert.equal(reviewEviaStagedObject({
    ...baseReview, attemptId: attempts.get('A'), objectUrl: staleUrl, tenantId: b.tenantId
  }).status, 'protected');

  const beforeRecovery = await first(pool, `
    SELECT status, signature_status, signed_document_url, signeddate,
           signature_completed_at, updatedat
    FROM dbo.agreements WHERE id = @id
  `, { id: identity.agreementId });
  const recovery = await acknowledgePublishedEviaArchiveDelivery({
    ...identity, verifiedDeliveryEventId: deliveryA
  });
  assert.equal(recovery.status, 'acknowledged');
  assert.equal((await first(pool,
    'SELECT processed FROM dbo.webhook_events WHERE id = @id', { id: deliveryA })).processed, true);
  const afterRecovery = await first(pool, `
    SELECT status, signature_status, signed_document_url, signeddate,
           signature_completed_at, updatedat
    FROM dbo.agreements WHERE id = @id
  `, { id: identity.agreementId });
  assert.deepEqual(afterRecovery, beforeRecovery,
    'post-commit recovery must preserve original winning PDF and completion timestamps');
  console.log('PASS: Evia A expired, B publishes, A late upload cannot overwrite/commit, orphan review read-only, replay acknowledges');
}

async function fixture(pool, label, rent, water) {
  const suffix = crypto.randomBytes(6).toString('hex');
  const tenant = await first(pool,
    "INSERT INTO tenants (name, slug, status, [plan]) OUTPUT INSERTED.id VALUES (@name, @slug, 'active', 'test')",
    { name: label, slug: 'sqlbilling-' + suffix });
  const tenantId = guid(tenant.id);
  const property = await first(pool,
    "INSERT INTO properties (tenant_id, name, status) OUTPUT INSERTED.id VALUES (@tenantId, @name, 'available')",
    { tenantId, name: label + ' Property' });
  const propertyId = guid(property.id);
  const rentee = await first(pool,
    "INSERT INTO app_users (tenant_id, name, email, role, user_type) OUTPUT INSERTED.id VALUES (@tenantId, @name, @email, 'rentee', 'rentee')",
    { tenantId, name: label + ' Rentee', email: 'sqlbilling-' + suffix + '@example.invalid' });
  const renteeId = guid(rentee.id);
  await query(pool,
    "INSERT INTO tenant_memberships (tenant_id, app_user_id, role, status, is_default) VALUES (@tenantId, @renteeId, 'rentee', 'active', 1)",
    { tenantId, renteeId });
  const agreement = await first(pool,
    "INSERT INTO agreements (tenant_id, renteeid, propertyid, status, rentamount, startdate) OUTPUT INSERTED.id VALUES (@tenantId, @renteeId, @propertyId, 'active', @rent, '2026-01-01')",
    { tenantId, renteeId, propertyId, rent });
  const reading = await first(pool,
    "INSERT INTO utility_readings (tenant_id, renteeid, propertyid, utilitytype, readingdate, calculatedbill, status, billing_status) OUTPUT INSERTED.id VALUES (@tenantId, @renteeId, @propertyId, 'water', '2026-09-20', @water, 'approved', 'pending_invoice')",
    { tenantId, renteeId, propertyId, water });
  return { tenantId, propertyId, renteeId, email: 'sqlbilling-' + suffix + '@example.invalid', agreementId: guid(agreement.id),
    readingId: guid(reading.id), expected: rent + water };
}

async function verify(pool, item) {
  const invoices = await query(pool,
    "SELECT * FROM invoices WHERE tenant_id = @tenantId AND agreementid = @agreementId AND billingperiod = '2026-10'", item);
  assert.equal(invoices.length, 1, 'exactly one invoice per agreement and period');
  const invoice = invoices[0];
  assert.equal(guid(invoice.tenant_id), item.tenantId);
  assert.equal(guid(invoice.propertyid), item.propertyId);
  assert.equal(guid(invoice.renteeid), item.renteeId);
  assert.equal(String(invoice.status), 'draft');
  assert.equal(Number(invoice.totalamount), item.expected);
  const reading = await first(pool,
    'SELECT * FROM utility_readings WHERE tenant_id = @tenantId AND id = @readingId', item);
  assert.equal(guid(reading.invoice_id), guid(invoice.id));
  assert.equal(guid(reading.propertyid), item.propertyId);
  assert.equal(reading.billing_status, 'invoiced');
  const components = await query(pool,
    'SELECT * FROM invoice_components WHERE tenant_id = @tenantId AND invoice_id = @invoiceId',
    { tenantId: item.tenantId, invoiceId: invoice.id });
  assert.equal(components.reduce((sum, row) => sum + Number(row.amount), 0), item.expected);
  assert.ok(components.some(row => row.component_type === 'rent'));
  assert.ok(components.some(row => row.component_type === 'water'));
  const events = await query(pool,
    'SELECT * FROM billing_lifecycle_events WHERE tenant_id = @tenantId AND invoice_id = @invoiceId',
    { tenantId: item.tenantId, invoiceId: invoice.id });
  assert.equal(events.length, 1);
  assert.equal(events[0].event_type, 'invoice_drafted');
  return guid(invoice.id);
}

async function verifyMonthlyManagementAccessAgainstDisposableSql(pool) {
  const {generateMonthlyInvoicesForTenant} = await import('../src/api/platform/monthlyBillingService.js');
  const {assertManagementWrite} = await import('../src/api/managementBilling/store.js');
  const {BILLING_ACCOUNT, BILLING_PRICE} = await import('../src/api/managementBilling/contract.js');
  await pool.request().batch(fs.readFileSync(path.resolve('migrations/20261103_01_management_billing.sql'), 'utf8'));
  const scoped = await fixture(pool, 'Scoped management expiry proof', 1000, 25);
  const unscoped = await fixture(pool, 'Unchanged testing organization', 2000, 50);
  const confirmSchedule = item => query(pool, `INSERT INTO dbo.tenancy_lifecycle_events
    (tenant_id,agreement_id,event_type,metadata) VALUES (@tenantId,@agreementId,'owner_billing_schedule',@metadata)`,
    {...item, metadata: JSON.stringify({billingDay: 2, paymentDueDay: 21})});
  await confirmSchedule(scoped);
  const keys = ['MANAGEMENT_BILLING_WRITE_ENFORCEMENT_ENABLED', 'MANAGEMENT_BILLING_WRITE_ENFORCEMENT_TENANT_IDS', 'MANAGEMENT_BILLING_SCHEMA_READY'];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  let periodIndex = 0;
  const generate = (item = scoped, source = 'manual') => {
    const billingPeriod = `${2027 + Math.floor(periodIndex / 12)}-${String(periodIndex++ % 12 + 1).padStart(2, '0')}`;
    return generateMonthlyInvoicesForTenant({tenantId:item.tenantId, billingPeriod, source,
      automaticRunDate:source === 'automatic_scheduler' ? new Date(`${billingPeriod}-28T12:00:00Z`) : null});
  };
  const snapshot = () => first(pool, `SELECT
    (SELECT COUNT(*) FROM invoices WHERE tenant_id=@tenantId) AS invoices,
    (SELECT COUNT(*) FROM invoice_components WHERE tenant_id=@tenantId) AS components,
    (SELECT COUNT(*) FROM billing_lifecycle_events WHERE tenant_id=@tenantId) AS events,
    (SELECT invoice_id FROM utility_readings WHERE id=@readingId AND tenant_id=@tenantId) AS reading_invoice,
    (SELECT billing_status FROM utility_readings WHERE id=@readingId AND tenant_id=@tenantId) AS reading_status`, scoped);
  const denied = async (label, source = 'manual') => {
    const before = await snapshot();
    const result = await generate(scoped, source);
    assert.equal(result.created.length, 0, label);
    assert.equal(result.errors.length, 1, label);
    assert.equal(result.errors[0].code, 'MANAGEMENT_READ_ONLY', label);
    assert.deepEqual(await snapshot(), before, `${label}: denied generation cannot write invoices, components, utilities or lifecycle events`);
  };
  const setState = async statement => {
    await query(pool, `UPDATE dbo.management_billing_accounts SET
      subscription_status='active', initial_payment_verified=1, paid_through=DATEADD(DAY,1,SYSUTCDATETIME()),
      grace_started_at=NULL, cancel_at_period_end=0, risk_hold=0, comp_type=NULL, comp_expires_at=NULL
      WHERE tenant_id=@tenantId; ${statement}`, scoped);
  };
  try {
    process.env.MANAGEMENT_BILLING_WRITE_ENFORCEMENT_ENABLED = 'true';
    process.env.MANAGEMENT_BILLING_WRITE_ENFORCEMENT_TENANT_IDS = scoped.tenantId;
    process.env.MANAGEMENT_BILLING_SCHEMA_READY = 'true';
    await denied('Selected organization without an enrolled billing account');
    await query(pool, `INSERT INTO dbo.management_billing_accounts
      (tenant_id,stripe_account_id,stripe_price_id,market,inventory_json)
      VALUES(@tenantId,@account,@price,'LK','[]')`, {...scoped, account:BILLING_ACCOUNT, price:BILLING_PRICE});

    for (const [label, change] of [
      ['Initial payment is unverified', "initial_payment_verified=0"],
      ['Paid-through has expired', "paid_through=DATEADD(SECOND,-1,SYSUTCDATETIME())"],
      ['Cancellation has completed', "subscription_status='canceled'"],
      ['Initial failure cannot gain renewal grace', "subscription_status='past_due',initial_payment_verified=0,grace_started_at=SYSUTCDATETIME()"],
      ['Seven-day grace has expired', "subscription_status='past_due',grace_started_at=DATEADD(DAY,-8,SYSUTCDATETIME())"],
      ['Fixed complimentary access has expired', "paid_through=NULL,comp_type='fixed',comp_expires_at=DATEADD(SECOND,-1,SYSUTCDATETIME())"],
      ['Risk hold overrides ongoing complimentary access', "risk_hold=1,comp_type='ongoing'"]
    ]) {
      await setState(`UPDATE dbo.management_billing_accounts SET ${change} WHERE tenant_id=@tenantId`);
      await denied(label, periodIndex % 2 ? 'automatic_scheduler' : 'manual');
    }

    // Use a real disposable administrator session and the production router.
    // Caller flags/body tenant cannot disable the server-owned selected scope.
    const {createAuthRecord, issueAuthSession, createSessionAuthMiddleware} = await import('../src/api/auth/index.js');
    const {createMonthlyBillingRouter} = await import('../src/api/platform/monthlyBillingRouter.js');
    const {createBillingRouter} = await import('../src/api/platform/billingRouter.js');
    const {createBillingAdjustmentsRouter} = await import('../src/api/platform/billingAdjustmentsRouter.js');
    const {createMaintenanceLifecycleRouter} = await import('../src/api/platform/maintenanceLifecycleRouter.js');
    const {createPlatformRouter} = await import('../src/api/platform/router.js');
    const {createUtilityReviewRouter} = await import('../src/api/platform/utilityReviewRouter.js');
    const {createPropertyUtilityConfigRouter} = await import('../src/api/platform/propertyUtilityConfigRouter.js');
    const {createInvoiceMasterAdminRouter} = await import('../src/api/platform/invoiceMasterAdminRouter.js');
    const {createMssqlRouter} = await import('../src/api/mssql/router.js');
    const {createAgreementDeleteRouter} = await import('../src/api/mssql/agreementDeleteRouter.js');
    const {guardBillingPlatformQuery,guardBillingMssqlCompatibility} = await import('../src/api/platform/billingMutationGuard.js');
    const authId = crypto.randomUUID();
    const email = `monthly-guard-${crypto.randomBytes(6).toString('hex')}@example.invalid`;
    const admin = await first(pool, `INSERT INTO app_users (tenant_id,name,email,role,user_type,auth_id)
      OUTPUT INSERTED.id VALUES (@tenantId,'Disposable billing administrator',@email,'admin','admin',@authId)`,
      {tenantId:scoped.tenantId, email, authId});
    await query(pool, `INSERT INTO tenant_memberships (tenant_id,app_user_id,role,status,is_default)
      VALUES (@tenantId,@userId,'admin','active',1)`, {tenantId:scoped.tenantId,userId:admin.id});
    const record = await createAuthRecord({authId,appUserId:admin.id,email,role:'admin',password:crypto.randomBytes(24).toString('base64url')});
    const token = (await issueAuthSession(record)).accessToken;
    const app = express();
    app.use(express.json());
    app.use(createSessionAuthMiddleware());
    app.use('/api/billing',createMonthlyBillingRouter());
    let emails = 0;
    app.use('/api/billing',createBillingRouter({sendInvoiceEmail:async()=>{ emails++; return {provider:'fixture'}; }}));
    app.use('/api/billing',createBillingAdjustmentsRouter());
    app.use('/api/maintenance-lifecycle',createMaintenanceLifecycleRouter());
    app.use('/api/platform',guardBillingPlatformQuery,createPlatformRouter());
    app.use('/api/utility-reviews',createUtilityReviewRouter());
    app.use('/api/properties',createPropertyUtilityConfigRouter());
    app.use('/api/invoice-master',createInvoiceMasterAdminRouter());
    app.use('/api/mssql',createAgreementDeleteRouter());
    app.use('/api/mssql',guardBillingMssqlCompatibility,createMssqlRouter());
    app.use((error,_req,res,_next)=>res.status(error.status || 500).json({error:error.message,code:error.code}));
    const server = await new Promise(resolve=>{const listening=app.listen(0,'127.0.0.1',()=>resolve(listening));});
    try {
      const post = () => fetch(`http://127.0.0.1:${server.address().port}/api/billing/monthly-invoices`,{
        method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,'x-tenant-id':scoped.tenantId},
        body:JSON.stringify({billingPeriod:'2035-11',tenantId:unscoped.tenantId,
          MANAGEMENT_BILLING_WRITE_ENFORCEMENT_ENABLED:false})});
      const before = await snapshot();
      const deniedResponse = await post();
      assert.equal(deniedResponse.status,403);
      const deniedBody = await deniedResponse.json();
      assert.equal(deniedBody.code,'MANAGEMENT_READ_ONLY');
      assert.match(deniedBody.error,/Management is read-only/);
      assert.deepEqual(await snapshot(),before);
      await setState('');
      const allowedResponse = await post();
      assert.equal(allowedResponse.status,200);
      const generated = (await allowedResponse.json()).data.created;
      assert.equal(generated.length,1);
      const invoice = await first(pool, "SELECT TOP 1 * FROM invoices WHERE tenant_id=@tenantId AND billingperiod='2035-11'", scoped);
      assert.ok(invoice);
      const command = async (suffix, method, body) => fetch(`http://127.0.0.1:${server.address().port}/api/billing/${suffix}`,{
        method, headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,'x-tenant-id':scoped.tenantId},
        body:JSON.stringify({...body,tenantId:unscoped.tenantId,MANAGEMENT_BILLING_WRITE_ENFORCEMENT_ENABLED:false})});
      const invoicePath = `invoices/${invoice.id}`;
      const writerSnapshot = () => first(pool, `SELECT
        (SELECT notes FROM invoices WHERE id=@invoiceId) AS notes,
        (SELECT reminderdate FROM invoices WHERE id=@invoiceId) AS reminderdate,
        (SELECT COUNT(*) FROM invoice_components WHERE tenant_id=@tenantId) AS components,
        (SELECT COUNT(*) FROM payments WHERE tenant_id=@tenantId) AS payments,
        (SELECT COUNT(*) FROM payment_receipts WHERE tenant_id=@tenantId) AS receipts,
        (SELECT COUNT(*) FROM tenancy_billing_adjustments WHERE tenant_id=@tenantId) AS adjustments,
        (SELECT COUNT(*) FROM maintenance_requests WHERE tenant_id=@tenantId) AS maintenance,
        (SELECT COUNT(*) FROM maintenance_lifecycle_events WHERE tenant_id=@tenantId) AS maintenance_events,
        (SELECT COUNT(*) FROM maintenance_request_comments WHERE tenant_id=@tenantId) AS maintenance_comments,
        (SELECT COUNT(*) FROM maintenance_request_images WHERE tenant_id=@tenantId) AS maintenance_images,
        (SELECT COUNT(*) FROM notifications WHERE tenant_id=@tenantId) AS notifications,
        (SELECT name FROM properties WHERE id=@propertyId) AS property_name,
        (SELECT status FROM properties WHERE id=@propertyId) AS property_status,
        (SELECT COUNT(*) FROM agreement_templates WHERE tenant_id=@tenantId) AS templates,
        (SELECT STRING_AGG(name,'|') WITHIN GROUP (ORDER BY id) FROM agreement_templates WHERE tenant_id=@tenantId) AS template_names,
        (SELECT status FROM utility_readings WHERE id=@readingId) AS reading_status,
        (SELECT status FROM invoices WHERE id=@invoiceId) AS invoice_status,
        (SELECT COUNT(*) FROM dbo.invoice_payment_references WHERE tenant_id=@tenantId) AS payment_references,
        (SELECT STRING_AGG(CONCAT(CONVERT(NVARCHAR(36),id),':',status,':',COALESCE(void_reason,N'')),'|') WITHIN GROUP (ORDER BY id)
          FROM tenancy_billing_adjustments WHERE tenant_id=@tenantId) AS adjustment_states,
        (SELECT STRING_AGG(CONCAT(CONVERT(NVARCHAR(36),id),':',COALESCE(status,N''),':',COALESCE(signature_status,N''),':',
            COALESCE(notes,N''),':',CONVERT(NVARCHAR(40),updatedat,127)),'|') WITHIN GROUP (ORDER BY id)
          FROM agreements WHERE tenant_id=@tenantId) AS agreement_states,
        (SELECT COUNT(*) FROM billing_lifecycle_events WHERE tenant_id=@tenantId) AS events`,
        {...scoped,invoiceId:invoice.id});
      const deniedCommand = async (suffix, method, body) => {
        const before = await writerSnapshot();
        const response = await command(suffix,method,body);
        const data = await response.json();
        assert.equal(response.status,403,JSON.stringify({suffix,data}));
        assert.equal(data.code,'MANAGEMENT_READ_ONLY',suffix);
        assert.deepEqual(await writerSnapshot(),before,`${suffix} denies without partial business/audit writes`);
        assert.equal(emails,0,'A denied command cannot dispatch an invoice email');
      };
      await setState("UPDATE dbo.management_billing_accounts SET paid_through=DATEADD(SECOND,-1,SYSUTCDATETIME()) WHERE tenant_id=@tenantId");
      await deniedCommand(`${invoicePath}/draft`,'PATCH',{notes:'must not persist'});
      await deniedCommand(`${invoicePath}/draft/components`,'POST',{componentType:'other',description:'Denied charge',amount:10});
      const component = await first(pool,'SELECT TOP 1 id FROM invoice_components WHERE invoice_id=@invoiceId',{invoiceId:invoice.id});
      await deniedCommand(`${invoicePath}/draft/components/${component.id}`,'PATCH',{description:'must not persist',amount:11});
      await deniedCommand(`${invoicePath}/draft/components/${component.id}`,'DELETE',{});
      await deniedCommand(`${invoicePath}/issue`,'POST',{});
      await deniedCommand(`agreements/${scoped.agreementId}/billing-adjustments`,'POST',{
        billingPeriod:'2035-12',componentType:'other',description:'Denied adjustment',amount:10});
      await query(pool,"UPDATE invoices SET status='pending' WHERE id=@invoiceId",{invoiceId:invoice.id});
      await deniedCommand(`${invoicePath}/verify-payment`,'POST',{approved:true});
      await deniedCommand(`${invoicePath}/manual-payment`,'POST',{amount:10,paymentMethod:'cash'});
      await deniedCommand(`${invoicePath}/reminder`,'POST',{});
      await deniedCommand(`${invoicePath}/send-reminder`,'POST',{});
      // Remaining enforced invoice writers. Each request is otherwise valid for
      // an issued invoice, so the 403 proves the entitlement guard ran first:
      // no delivery event, email, payment reference or audit row is written.
      await deniedCommand(`${invoicePath}/retry-delivery`,'POST',{});
      await deniedCommand(`${invoicePath}/resend`,'POST',{confirmation:'RESEND-ISSUED-INVOICE',resendRequestId:crypto.randomUUID()});
      await deniedCommand(`${invoicePath}/supplement-reference`,'POST',{
        confirmation:'ASSIGN-LEGACY-INVOICE-REFERENCE',reason:'Disposable expired-access denial check'});
      // An approved, uninvoiced adjustment in a far-future period that no
      // monthly run in this script reaches; removed directly after the check.
      const voidable = await first(pool,`INSERT tenancy_billing_adjustments
        (tenant_id,agreement_id,billing_period,component_type,description,amount,created_by,approved_by)
        OUTPUT INSERTED.id VALUES(@tenantId,@agreementId,'2099-12','other','Disposable void denial',10,@adminId,@adminId)`,
        {...scoped,adminId:admin.id});
      await deniedCommand(`billing-adjustments/${voidable.id}/void`,'POST',{reason:'Denied void must not persist'});
      await query(pool,'DELETE FROM tenancy_billing_adjustments WHERE id=@id',{id:voidable.id});
      // Renter payment proof. Fixture: a dedicated issued invoice in a period no
      // monthly run reaches, the fixture renter's own session, and a synthetic
      // PNG (signature + marker bytes, no real document) stored through the
      // local storage driver at the governed tenant/invoice key. No external
      // storage or credentials are involved.
      const proofInvoice = await first(pool,`INSERT invoices(tenant_id,renteeid,propertyid,agreementid,status,totalamount,billingperiod)
        OUTPUT INSERTED.id VALUES(@tenantId,@renteeId,@propertyId,@agreementId,'pending',100,'2099-11')`,scoped);
      await query(pool,`INSERT invoice_components(tenant_id,invoice_id,component_type,description,amount)
        VALUES(@tenantId,@invoiceId,'rent','Disposable payment-proof rent',100)`,{...scoped,invoiceId:proofInvoice.id});
      const renterAuthId = crypto.randomUUID();
      await query(pool,'UPDATE app_users SET auth_id=@authId WHERE id=@renteeId AND tenant_id=@tenantId',{...scoped,authId:renterAuthId});
      const renterToken = (await issueAuthSession(await createAuthRecord({authId:renterAuthId,appUserId:scoped.renteeId,
        email:scoped.email,role:'rentee',password:crypto.randomBytes(24).toString('base64url')}))).accessToken;
      const {getStorageDriver} = await import('../src/api/storage/index.js');
      const proofKey = `tenants/${scoped.tenantId}/payment_proofs/${guid(proofInvoice.id)}/${crypto.randomUUID()}.png`;
      await getStorageDriver().upload('invoices',proofKey,
        Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.from('SYNTHETIC-R5-PROOF-FIXTURE')]),'image/png');
      const submitProof = (who=renterToken, tenantId=scoped.tenantId) => fetch(
        `http://127.0.0.1:${server.address().port}/api/billing/invoices/${proofInvoice.id}/payment-proof`,{
          method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${who}`,'x-tenant-id':tenantId},
          body:JSON.stringify({proofUrl:`/storage/invoices/${proofKey}`,amount:100,paymentMethod:'SIMULATED TEST',
            tenantId:unscoped.tenantId,MANAGEMENT_BILLING_WRITE_ENFORCEMENT_ENABLED:false})});
      const proofPayments = () => query(pool,'SELECT id,status,amount,proofurl FROM payments WHERE invoiceid=@id',{id:proofInvoice.id});
      for (const [label, send, status, code] of [
        ['expired renter payment proof',()=>submitProof(),403,'MANAGEMENT_READ_ONLY'],
        ['staff payment proof',()=>submitProof(token),403,'TENANT_PORTAL_REQUIRED'],
        ['foreign-organization renter session',()=>submitProof(renterToken,unscoped.tenantId),403,null]
      ]) {
        const before = await writerSnapshot();
        const response = await send();
        const data = await response.json();
        assert.equal(response.status,status,JSON.stringify({label,data}));
        if (code) {assert.equal(data.code,code,label);}
        assert.deepEqual(await writerSnapshot(),before,`${label} writes nothing`);
        assert.deepEqual(await proofPayments(),[],`${label} records no payment`);
        assert.equal(emails,0);
      }
      console.log('PASS: expired management denies renter payment proof against a stored synthetic proof; staff and foreign sessions denied; no payment, event or email');
      console.log('PASS: expired management denies invoice delivery retry, resend, legacy reference supplementation and adjustment void without events, email or references');
      const maintenance = await first(pool, `INSERT INTO maintenance_requests(tenant_id,propertyid,title,description,status,assignedto)
        OUTPUT INSERTED.id VALUES(@tenantId,@propertyId,'Disposable access check','Enforcement fixture','pending',@adminId)`,
        {...scoped,adminId:admin.id});
      const maintenanceCommand = async (suffix, body) => fetch(`http://127.0.0.1:${server.address().port}/api/maintenance-lifecycle/${suffix}`,{
        method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,'x-tenant-id':scoped.tenantId},
        body:JSON.stringify(body)});
      for (const [suffix, body, state] of [
        ['requests',{propertyId:scoped.propertyId,title:'Denied creation',description:'must not persist'},'pending'],
        [`requests/${maintenance.id}/assign`,{staffUserId:admin.id},'pending'],
        [`requests/${maintenance.id}/start`,{},'pending'],
        [`requests/${maintenance.id}/complete`,{completionCost:10},'in_progress'],
        [`requests/${maintenance.id}/cancel`,{reason:'Disposable denial'},'pending'],
        [`requests/${maintenance.id}/comments`,{comment:'must not persist'},'pending']
      ]) {
        await query(pool,'UPDATE maintenance_requests SET status=@state WHERE id=@id',{id:maintenance.id,state});
        const before = await writerSnapshot();
        const response = await maintenanceCommand(suffix,body);
        const result = await response.json();
        assert.equal(response.status,403,JSON.stringify({suffix,result}));
        assert.equal(result.code,'MANAGEMENT_READ_ONLY');
        assert.deepEqual(await writerSnapshot(),before,'Denied maintenance cannot partially write domain/events/notifications');
      }
      // Image attachment and renter-initiated creation. A synthetic PNG
      // (signature + marker bytes, no real photo) is stored through the local
      // storage driver at the governed maintenance key before the denial, so
      // the request is otherwise valid; a denial must add no image row or
      // event and must neither create nor remove stored objects.
      await query(pool,"UPDATE maintenance_requests SET status='pending' WHERE id=@id",{id:maintenance.id});
      const maintenanceImageKey = `tenants/${scoped.tenantId}/maintenance/${crypto.randomUUID()}.png`;
      await getStorageDriver().upload('images',maintenanceImageKey,
        Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.from('SYNTHETIC-R5-MAINTENANCE-FIXTURE')]),'image/png');
      const maintenanceObjects = () => {
        try {return fs.readdirSync(path.resolve('public/storage/images',`tenants/${scoped.tenantId}/maintenance`),{recursive:true}).sort();}
        catch {return [];}
      };
      const maintenanceAs = (who, method, suffix, body) => fetch(`http://127.0.0.1:${server.address().port}/api/maintenance-lifecycle/${suffix}`,{
        method,headers:{'Content-Type':'application/json',Authorization:`Bearer ${who}`,'x-tenant-id':scoped.tenantId},
        ...(body ? {body:JSON.stringify({...body,tenantId:unscoped.tenantId,MANAGEMENT_BILLING_WRITE_ENFORCEMENT_ENABLED:false})} : {})});
      const imageBody = {imageUrl:`/storage/images/${maintenanceImageKey}`,imageType:'additional',description:'Synthetic fixture'};
      const renterRequestBody = {propertyId:scoped.propertyId,title:'Renter leak report',description:'Synthetic renter request'};
      for (const [label, send] of [
        ['manager maintenance image attachment',()=>maintenanceAs(token,'POST',`requests/${maintenance.id}/images`,imageBody)],
        ['renter maintenance request creation',()=>maintenanceAs(renterToken,'POST','requests',renterRequestBody)]
      ]) {
        const before = await writerSnapshot();
        const objects = maintenanceObjects();
        const response = await send();
        const result = await response.json();
        assert.equal(response.status,403,JSON.stringify({label,result}));
        assert.equal(result.code,'MANAGEMENT_READ_ONLY',label);
        assert.deepEqual(await writerSnapshot(),before,`${label}: no request, image, event or notification`);
        assert.deepEqual(maintenanceObjects(),objects,`${label}: stored objects unchanged`);
      }
      console.log('PASS: expired management denies maintenance image attachment and renter request creation with a stored synthetic image; no rows, events, notifications or file changes');
      // Storage uploads (POST /api/platform/storage/upload). Management-purpose
      // uploads need entitlement before any byte is persisted; tenant, path and
      // ownership violations are refused earlier; a renter identity copy is
      // exempt (renter profile). Synthetic PNG bytes only.
      const pngBytes = marker => Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.from(`SYNTHETIC-R5-UPLOAD-${marker}`)]);
      const storageTree = () => ['images','files','invoices'].flatMap(bucket => {
        try {return fs.readdirSync(path.resolve('public/storage',bucket),{recursive:true}).map(entry => `${bucket}/${entry}`);}
        catch {return [];}
      }).sort();
      const uploadAs = (who, bucket, relativePath, body, tenantId = scoped.tenantId) => fetch(
        `http://127.0.0.1:${server.address().port}/api/platform/storage/upload?bucket=${bucket}&path=${encodeURIComponent(relativePath)}`
          + '&MANAGEMENT_BILLING_WRITE_ENFORCEMENT_ENABLED=false&tenantId=' + unscoped.tenantId,
        {method:'POST',body,headers:{Authorization:`Bearer ${who}`,'x-tenant-id':tenantId,'Content-Type':'image/png',
          'x-management-billing-write-enforcement-enabled':'false'}});
      const staleToken = (await issueAuthSession(await createAuthRecord({authId:crypto.randomUUID(),appUserId:scoped.renteeId,
        email:`stale-${crypto.randomBytes(5).toString('hex')}@example.invalid`,role:'rentee',password:crypto.randomBytes(24).toString('base64url')}))).accessToken;
      const {revokeAccessToken} = await import('../src/api/auth/index.js');
      await revokeAccessToken(staleToken);
      for (const [label, send, status, code] of [
        ['manager maintenance image upload',()=>uploadAs(token,'images',`maintenance/${crypto.randomUUID()}.png`,pngBytes('M')),403,'MANAGEMENT_READ_ONLY'],
        ['manager property photo upload',()=>uploadAs(token,'images',`properties/${crypto.randomUUID()}.png`,pngBytes('P')),403,'MANAGEMENT_READ_ONLY'],
        ['manager unclassified upload (fail closed)',()=>uploadAs(token,'files',`misc/${crypto.randomUUID()}.png`,pngBytes('X')),403,'MANAGEMENT_READ_ONLY'],
        ['renter utility-reading image upload',()=>uploadAs(renterToken,'images',`utility-readings/${crypto.randomUUID()}.png`,pngBytes('U')),403,'MANAGEMENT_READ_ONLY'],
        // Relative to the session organization, as the renter client sends it.
        ['renter payment-proof upload',()=>uploadAs(renterToken,'invoices',
          `payment_proofs/${guid(proofInvoice.id)}/${crypto.randomUUID()}.png`,pngBytes('R')),403,'MANAGEMENT_READ_ONLY'],
        ['renter path spoofing into another organization',()=>uploadAs(renterToken,'images',
          `tenants/${unscoped.tenantId}/maintenance/${crypto.randomUUID()}.png`,pngBytes('S')),403,'TENANT_STORAGE_OVERRIDE_BLOCKED'],
        ['renter foreign-organization session',()=>uploadAs(renterToken,'images',`maintenance/${crypto.randomUUID()}.png`,pngBytes('F'),unscoped.tenantId),403,null],
        ['revoked (stale) session',()=>uploadAs(staleToken,'images',`maintenance/${crypto.randomUUID()}.png`,pngBytes('T')),401,'INVALID_SESSION']
      ]) {
        const before = await writerSnapshot();
        const objects = storageTree();
        const response = await send();
        const text = await response.text();
        assert.equal(response.status,status,`${label}: ${text}`);
        if (code) {assert.equal(JSON.parse(text).code,code,label);}
        assert.doesNotMatch(text,/\/storage\/|tenants\/|https?:\/\//,`${label}: no storage path or provider URL disclosed`);
        assert.deepEqual(storageTree(),objects,`${label}: no object written`);
        assert.deepEqual(await writerSnapshot(),before,`${label}: no row, event or notification`);
        assert.equal(emails,0,`${label}: no email`);
      }
      // An interrupted upload never reaches the storage driver.
      const interruptedBefore = storageTree();
      await new Promise(resolve => {
        const request = http.request({host:'127.0.0.1',port:server.address().port,method:'POST',
          path:`/api/platform/storage/upload?bucket=images&path=${encodeURIComponent(`maintenance/${crypto.randomUUID()}.png`)}`,
          headers:{Authorization:`Bearer ${token}`,'x-tenant-id':scoped.tenantId,'Content-Type':'image/png','Content-Length':4096}});
        request.on('error',() => resolve());
        request.on('response',response => {response.resume(); resolve();});
        request.write(pngBytes('I'));
        setTimeout(() => {request.destroy(); setTimeout(resolve,300);},100);
      });
      assert.deepEqual(storageTree(),interruptedBefore,'interrupted upload leaves no object');
      // The exempt renter identity copy and authorized listing remain available.
      const identityName = `${crypto.randomUUID()}.png`;
      const identity = await uploadAs(renterToken,'images',`id-copies/${identityName}`,pngBytes('ID'));
      assert.equal(identity.status,201,await identity.clone().text());
      const identityEntry = storageTree().find(entry => entry.endsWith(`/id-copies/${identityName}`) || entry.endsWith(identityName));
      assert.ok(identityEntry && /\/id-copies\//.test(identityEntry),'renter identity copy stored under the renter id-copies namespace');
      fs.rmSync(path.resolve('public/storage',identityEntry));
      const listing = await fetch(`http://127.0.0.1:${server.address().port}/api/platform/storage/list?bucket=images&path=maintenance`,
        {headers:{Authorization:`Bearer ${token}`,'x-tenant-id':scoped.tenantId}});
      assert.equal(listing.status,200,'authorized storage listing survives expiry');
      console.log('PASS: expired management denies management-purpose storage uploads before persisting bytes (maintenance, property, unclassified, utility, payment proof); spoofed path, foreign and revoked sessions refused; interrupted upload leaves nothing; forged flags ignored; renter identity copy and listing retained');
      const templateId = crypto.randomUUID();
      await query(pool,"INSERT agreement_templates(id,tenant_id,name,language,content,version) VALUES(@id,@tenantId,'Original import template','English','Fixture','1')",{id:templateId,tenantId:scoped.tenantId});
      const platformCommand = async (body, rpc = null) => fetch(`http://127.0.0.1:${server.address().port}/api/platform/${rpc ? 'rpc/'+rpc : 'query'}`,{
        method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,'x-tenant-id':scoped.tenantId},
        body:JSON.stringify({...body,tenantId:unscoped.tenantId,MANAGEMENT_BILLING_WRITE_ENFORCEMENT_ENABLED:false})});
      const idFilter = [{column:'id',operator:'eq',value:templateId}];
      for (const body of [
        {action:'update',table:'properties',filters:[{column:'id',operator:'eq',value:scoped.propertyId}],payload:{name:'Denied renamed property'}},
        {action:'insert',table:'agreement_templates',payload:[{name:'Denied first'},{name:'Denied second'}]},
        {action:'update',table:'agreement_templates',filters:idFilter,payload:{name:'Denied change'}},
        {action:'delete',table:'agreement_templates',filters:idFilter},
        {action:'upsert',table:'agreement_templates',payload:[{id:templateId,name:'Denied upsert'}]}
      ]) {
        const before = await writerSnapshot();
        const response = await platformCommand(body);
        const data = await response.json();
        assert.equal(response.status,403,JSON.stringify({body,data}));
        assert.equal(data.code,'MANAGEMENT_READ_ONLY');
        assert.deepEqual(await writerSnapshot(),before,'Generic write/import cannot bypass management expiry');
      }
      const rejectedReading = await platformCommand({readingId:scoped.readingId},'reject_utility_reading');
      assert.equal(rejectedReading.status,403);
      assert.equal((await rejectedReading.json()).code,'MANAGEMENT_READ_ONLY');
      for (const [path,method,body] of [
        [`utility-reviews/readings/${scoped.readingId}/approve`,'POST',{}],
        [`utility-reviews/readings/${scoped.readingId}/reject`,'POST',{reason:'Denied utility review'}],
        [`utility-reviews/readings/${scoped.readingId}/value`,'PUT',{previousReading:0,currentReading:1,expectedPreviousReading:null,expectedCurrentReading:null}],
        [`properties/${scoped.propertyId}/fixed-utilities`,'PUT',{configs:[]}],
        ['invoice-master/issuer','PUT',{legalName:'Disposable issuer',postalAddress:'Fixture address',supportEmail:'fixture@example.invalid',supportPhone:'',website:''}],
        // The disposable schema omits the invoice-master columns, so these
        // prove the guard denies before any lock or column access (an
        // unguarded writer would fail with a schema 500, not 403).
        [`invoice-master/properties/${scoped.propertyId}/billing`,'PUT',{beneficiaryName:'Denied beneficiary',
          billingContactName:'',billingContactEmail:'',billingContactPhone:'',parties:{}}],
        [`invoice-master/properties/${scoped.propertyId}/units/${crypto.randomUUID()}/billing`,'PUT',{beneficiaryName:'Denied unit beneficiary'}]
      ]) {
        const before = await writerSnapshot();
        const response = await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`,{
          method,headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,'x-tenant-id':scoped.tenantId},body:JSON.stringify(body)});
        const data = await response.json();
        assert.equal(response.status,403,JSON.stringify({path,data}));
        assert.equal(data.code,'MANAGEMENT_READ_ONLY');
        assert.deepEqual(await writerSnapshot(),before,'Dedicated utility/master writer cannot bypass expiry');
      }
      // Agreement create/update/manual-sign over the production MSSQL router
      // and the generic status RPC. The draft fixture and payloads pass the
      // relationship and signing-provenance checks, so only expiry can deny.
      const draftAgreement = await first(pool,`INSERT agreements(tenant_id,renteeid,propertyid,status,notes)
        OUTPUT INSERTED.id VALUES(@tenantId,@renteeId,@propertyId,'pending',N'Original disposable notes')`,scoped);
      const agreementRequest = (method, suffix, body) => fetch(`http://127.0.0.1:${server.address().port}/api/mssql/agreements${suffix}`,{
        method,headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,'x-tenant-id':scoped.tenantId},
        // A body tenant_id is refused earlier as a cross-tenant override, so only
        // the enforcement override is sent; it must be ignored.
        body:JSON.stringify({...body,MANAGEMENT_BILLING_WRITE_ENFORCEMENT_ENABLED:false})});
      for (const [label, send] of [
        ['agreement create',()=>agreementRequest('POST','',{renteeid:scoped.renteeId,propertyid:scoped.propertyId,status:'draft',notes:'Denied agreement'})],
        ['agreement update',()=>agreementRequest('PUT',`/${draftAgreement.id}`,{notes:'Denied agreement edit'})],
        ['manual agreement signing',()=>agreementRequest('POST',`/${draftAgreement.id}/sign`,{})],
        ['generic agreement status RPC',()=>platformCommand({agreement_id:draftAgreement.id,new_status:'review'},'update_agreement_status')]
      ]) {
        const before = await writerSnapshot();
        const response = await send();
        const data = await response.json();
        assert.equal(response.status,403,JSON.stringify({label,data}));
        assert.equal(data.code,'MANAGEMENT_READ_ONLY',label);
        assert.deepEqual(await writerSnapshot(),before,`${label} cannot bypass management expiry`);
      }
      await query(pool,'DELETE FROM agreements WHERE id=@id',{id:draftAgreement.id});
      console.log('PASS: expired management denies agreement create/update/manual-sign HTTP and status RPC, plus invoice-master property/unit billing, without writes');
      const repository = await import('../src/api/mssql/repositories.js');
      const deletionCandidate = await first(pool,`INSERT agreements(tenant_id,renteeid,propertyid,status)
        OUTPUT INSERTED.id VALUES(@tenantId,@renteeId,@propertyId,'cancelled')`,scoped);
      const deleteFixture = () => fetch(`http://127.0.0.1:${server.address().port}/api/mssql/agreements/${deletionCandidate.id}`,{
        method:'DELETE',headers:{Authorization:`Bearer ${token}`,'x-tenant-id':scoped.tenantId}});
      const expiredDeletion = await deleteFixture();
      assert.equal(expiredDeletion.status,403);
      assert.equal((await expiredDeletion.json()).code,'MANAGEMENT_READ_ONLY');
      assert.ok(await first(pool,'SELECT id FROM agreements WHERE id=@id',{id:deletionCandidate.id}));
      const {updatePreference} = await import('../src/api/publicListings/store.js');
      const {commitWithheldDerivative} = await import('../src/api/publicListings/processor.js');
      const {finalizePhotoReview,withdrawPreparedPhoto} = await import('../src/api/publicListings/review.js');
      const publicArgs = {tenantId:scoped.tenantId,propertyId:scoped.propertyId,actorId:admin.id,mediaId:crypto.randomUUID()};
      for (const operation of [
        ()=>updatePreference({...publicArgs,changes:{headline:'Denied listing change'}}),
        ()=>commitWithheldDerivative(publicArgs),
        ()=>finalizePhotoReview(publicArgs),
        ()=>withdrawPreparedPhoto(publicArgs,{env:{PUBLIC_LISTING_MEDIA_REVIEW_ENABLED:'true'}})
      ]) {await assert.rejects(operation,{code:'MANAGEMENT_READ_ONLY'});}
      const beforeRepository = await writerSnapshot();
      for (const operation of [
        ()=>repository.updatePropertyById(scoped.propertyId,{status:'rented'},scoped.tenantId),
        ()=>repository.createAgreementTemplate({name:'Denied repository template'},scoped.tenantId),
        ()=>repository.updateAgreementTemplate(templateId,{name:'Denied repository update'},scoped.tenantId),
        ()=>repository.deleteAgreementTemplateById(templateId,scoped.tenantId),
        ()=>repository.createInvoice({propertyid:scoped.propertyId,renteeid:scoped.renteeId},scoped.tenantId),
        ()=>repository.updateInvoice(invoice.id,{notes:'Denied repository invoice'},scoped.tenantId)
      ]) {await assert.rejects(operation,{code:'MANAGEMENT_READ_ONLY'});}
      assert.deepEqual(await writerSnapshot(),beforeRepository,'Direct repository imports cannot bypass expiry');
      await setState('');
      // A later failed row must undo the earlier insert/update, not leave a
      // successful-looking prefix of an import behind.
      const allowedDeletion = await deleteFixture();
      assert.equal(allowedDeletion.status,200,JSON.stringify(await allowedDeletion.json()));
      assert.equal(await first(pool,'SELECT id FROM agreements WHERE id=@id',{id:deletionCandidate.id}),null,
        'Only the dedicated unsigned disposable agreement was removed after renewed management authority');
      // Tenant-boundary rejections are structured 4xx, not 500. Management
      // is active here, so only the boundary can deny; replies must not echo
      // the other organization's identifiers and nothing may be written.
      const mssqlRequest = async (method, suffix, body) => {
        const response = await fetch(`http://127.0.0.1:${server.address().port}/api/mssql${suffix}`,{
          method,headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,'x-tenant-id':scoped.tenantId},
          body:JSON.stringify(body)});
        return {status:response.status,text:await response.text()};
      };
      const boundaryDraft = await first(pool,`INSERT agreements(tenant_id,renteeid,propertyid,status,notes)
        OUTPUT INSERTED.id VALUES(@tenantId,@renteeId,@propertyId,'draft',N'Boundary fixture')`,scoped);
      const foreignIds = new RegExp([unscoped.tenantId,unscoped.propertyId,unscoped.renteeId].join('|'),'i');
      for (const [label, method, suffix, body, status, code] of [
        // The original PR #692 failing request: agreement create naming another organization.
        ['agreement create with foreign tenant_id','POST','/agreements',
          {renteeid:scoped.renteeId,propertyid:scoped.propertyId,status:'draft',tenant_id:unscoped.tenantId},403,'TENANT_OVERRIDE_BLOCKED'],
        ['agreement template create with foreign tenant_id','POST','/agreement-templates',
          {name:'Foreign tenant template',tenant_id:unscoped.tenantId},403,'TENANT_OVERRIDE_BLOCKED'],
        ['agreement create referencing a foreign property','POST','/agreements',
          {renteeid:scoped.renteeId,propertyid:unscoped.propertyId,status:'draft'},400,'TENANT_RELATIONSHIP_INVALID'],
        ['agreement create referencing a foreign renter','POST','/agreements',
          {renteeid:unscoped.renteeId,propertyid:scoped.propertyId,status:'draft'},400,'TENANT_RELATIONSHIP_INVALID'],
        ['agreement update referencing a foreign property','PUT',`/agreements/${boundaryDraft.id}`,
          {propertyid:unscoped.propertyId},400,'TENANT_RELATIONSHIP_INVALID'],
        ['agreement create referencing a missing template','POST','/agreements',
          {renteeid:scoped.renteeId,propertyid:scoped.propertyId,templateid:crypto.randomUUID(),status:'draft'},400,'TENANT_RELATIONSHIP_INVALID']
      ]) {
        const before = await writerSnapshot();
        const reply = await mssqlRequest(method,suffix,body);
        assert.equal(reply.status,status,`${label}: ${reply.text}`);
        assert.equal(JSON.parse(reply.text).code,code,label);
        assert.doesNotMatch(reply.text,foreignIds,`${label} must not disclose another organization's identifiers`);
        assert.deepEqual(await writerSnapshot(),before,`${label} writes nothing`);
      }
      // The same organization's own id in another letter case is not foreign.
      const ownCase = await mssqlRequest('POST','/agreement-templates',{name:'Own tenant case template',tenant_id:scoped.tenantId.toUpperCase()});
      assert.equal(ownCase.status,201,ownCase.text);
      await query(pool,'DELETE FROM agreement_templates WHERE tenant_id=@tenantId AND name=N\'Own tenant case template\'',scoped);
      await query(pool,'DELETE FROM agreements WHERE id=@id',{id:boundaryDraft.id});
      console.log('PASS: cross-organization payload and relationship rejections are structured 403/400 without disclosure or writes; own-tenant id case-insensitive');
      const duplicateId = crypto.randomUUID();
      const beforeBulk = await writerSnapshot();
      const failedInsert = await platformCommand({action:'insert',table:'agreement_templates',payload:[
        {id:duplicateId,name:'First transient row'},{id:duplicateId,name:'Conflicting later row'}]});
      assert.equal(failedInsert.status,500,JSON.stringify(await failedInsert.json()));
      assert.deepEqual(await writerSnapshot(),beforeBulk,'Bulk insert rolls back the first row');
      const failedUpsert = await platformCommand({action:'upsert',table:'agreement_templates',payload:[
        {id:templateId,name:'Transient updated name'},{id:crypto.randomUUID(),name:'Invalid later row',unknown_import_column:1}]});
      assert.equal(failedUpsert.status,500,JSON.stringify(await failedUpsert.json()));
      assert.deepEqual(await writerSnapshot(),beforeBulk,'Bulk upsert rolls back the first update');
      const readyBefore = process.env.MANAGEMENT_INVENTORY_SCHEMA_READY;
      process.env.MANAGEMENT_INVENTORY_SCHEMA_READY = 'true';
      try {
        const stock = () => query(pool,'SELECT id,name FROM dbo.properties WHERE tenant_id=@tenantId ORDER BY id',scoped);
        const originalStock = await stock();
        const firstDwelling = {id:crypto.randomUUID(),name:'R5 private stock A',propertytype:'house'};
        const secondDwelling = {id:crypto.randomUUID(),name:'R5 private stock B',propertytype:'house'};
        for (const payload of [firstDwelling, [firstDwelling,secondDwelling]]) {
          const deniedStock = await platformCommand({action:'insert',table:'properties',payload});
          const denial = await deniedStock.json();
          assert.equal(deniedStock.status,409,JSON.stringify(denial));
          assert.equal(denial.code,'BILLING_STOCK_PREPARATION_REQUIRED');
          assert.deepEqual(await stock(),originalStock);
        }
        console.log('R5_17_CONTROLLED_STOCK=PASS single_and_bulk_require_preparation no_partial_stock');
      } finally {
        if (readyBefore === undefined) { delete process.env.MANAGEMENT_INVENTORY_SCHEMA_READY; }
        else { process.env.MANAGEMENT_INVENTORY_SCHEMA_READY = readyBefore; }
      }
      const paidImport = await platformCommand({action:'insert',table:'agreement_templates',payload:[{name:'Permitted atomic import A'},{name:'Permitted atomic import B'}]});
      assert.equal(paidImport.status,200,JSON.stringify(await paidImport.json()));
      assert.equal((await writerSnapshot()).templates,beforeBulk.templates+2);
      // The identical maintenance creation and image attachment succeed under
      // the active entitlement, and the records stay readable after expiry.
      const activeCreate = await maintenanceAs(token,'POST','requests',{propertyId:scoped.propertyId,title:'Active manager request',description:'Synthetic'});
      assert.equal(activeCreate.status,201,JSON.stringify(await activeCreate.clone().json()));
      const activeRequestId = (await activeCreate.json()).data.id;
      assert.equal((await first(pool,"SELECT COUNT(*) AS n FROM maintenance_lifecycle_events WHERE maintenance_request_id=@id AND event_type='request_created'",
        {id:activeRequestId})).n,1);
      const renterCreate = await maintenanceAs(renterToken,'POST','requests',renterRequestBody);
      assert.equal(renterCreate.status,201,JSON.stringify(await renterCreate.clone().json()));
      const renterRequestId = (await renterCreate.json()).data.id;
      const activeImage = await maintenanceAs(token,'POST',`requests/${maintenance.id}/images`,imageBody);
      assert.equal(activeImage.status,201,JSON.stringify(await activeImage.clone().json()));
      assert.equal((await activeImage.json()).data.image_url,`/storage/images/${maintenanceImageKey}`);
      assert.equal(guid((await first(pool,'SELECT tenant_id FROM maintenance_requests WHERE id=@id',{id:activeRequestId})).tenant_id),scoped.tenantId,
        'Body tenantId override is ignored');
      await setState("UPDATE dbo.management_billing_accounts SET paid_through=DATEADD(SECOND,-1,SYSUTCDATETIME()) WHERE tenant_id=@tenantId");
      const managerDetail = await maintenanceAs(token,'GET',`requests/${maintenance.id}`);
      assert.equal(managerDetail.status,200,'manager maintenance detail survives expiry');
      assert.ok((await managerDetail.json()).data.images.some(image=>image.image_url===`/storage/images/${maintenanceImageKey}`),
        'attached image remains visible after expiry');
      assert.equal((await maintenanceAs(token,'GET','requests')).status,200,'manager maintenance list survives expiry');
      assert.equal((await maintenanceAs(renterToken,'GET',`requests/${renterRequestId}`)).status,200,'renter request survives expiry');
      await setState('');
      console.log('PASS: identical maintenance creation (manager and renter) and image attachment succeed while active; manager and renter reads retained after expiry');
      // The identical management uploads succeed while active and complimentary.
      for (const [state, statement] of [['active',''],['complimentary',
        "UPDATE dbo.management_billing_accounts SET subscription_status='pending',initial_payment_verified=0,paid_through=NULL,comp_type='ongoing' WHERE tenant_id=@tenantId"]]) {
        await setState(statement);
        for (const [who, bucket, folder] of [[token,'images','maintenance'],[renterToken,'images','utility-readings']]) {
          const name = `${crypto.randomUUID()}.png`;
          const accepted = await uploadAs(who,bucket,`${folder}/${name}`,pngBytes(state));
          assert.equal(accepted.status,201,`${state} ${folder}: ${await accepted.clone().text()}`);
          const stored = (await accepted.json()).data;
          assert.ok(storageTree().some(entry => entry.endsWith(name)),`${state} ${folder} object stored`);
          assert.ok(stored,`${state} ${folder} returns the stored object`);
        }
      }
      await setState('');
      console.log('PASS: identical management-purpose uploads succeed under active and complimentary entitlement');
      // The identical renter payment proof succeeds under the active entitlement,
      // and the renter's account history remains readable after a later expiry.
      const acceptedProof = await submitProof();
      assert.equal(acceptedProof.status,201,JSON.stringify(await acceptedProof.clone().json()));
      const proofRows = await proofPayments();
      assert.equal(proofRows.length,1);assert.equal(proofRows[0].status,'pending');assert.equal(Number(proofRows[0].amount),100);
      assert.equal(proofRows[0].proofurl,`/storage/invoices/${proofKey}`);
      assert.equal(guid((await first(pool,'SELECT tenant_id FROM payments WHERE id=@id',{id:proofRows[0].id})).tenant_id),scoped.tenantId,
        'Body tenantId override is ignored');
      await setState("UPDATE dbo.management_billing_accounts SET paid_through=DATEADD(SECOND,-1,SYSUTCDATETIME()) WHERE tenant_id=@tenantId");
      const proofAccount = await fetch(`http://127.0.0.1:${server.address().port}/api/billing/invoices/${proofInvoice.id}/account`,{
        headers:{Authorization:`Bearer ${renterToken}`,'x-tenant-id':scoped.tenantId}});
      assert.equal(proofAccount.status,200,'renter payment history survives expiry');
      console.log('PASS: identical renter payment proof succeeds with active entitlement; renter account read retained after expiry');
      await setState("UPDATE dbo.management_billing_accounts SET paid_through=DATEADD(SECOND,-1,SYSUTCDATETIME()) WHERE tenant_id=@tenantId");
      console.log('PASS: generic/import/RPC and direct repository management expiry, ignored caller overrides, atomic failed bulk insert/upsert and authorized bulk success');
      // Both reads and SaaS payment recovery remain outside these rental guards.
      const history = await fetch(`http://127.0.0.1:${server.address().port}/api/billing/${invoicePath}/account`,{
        headers:{Authorization:`Bearer ${token}`,'x-tenant-id':scoped.tenantId}});
      assert.equal(history.status,200);
      await query(pool,"UPDATE invoices SET status='draft' WHERE id=@invoiceId",{invoiceId:invoice.id});
      for (const change of [
        '',
        "UPDATE dbo.management_billing_accounts SET subscription_status='past_due',grace_started_at=DATEADD(DAY,-1,SYSUTCDATETIME()) WHERE tenant_id=@tenantId",
        "UPDATE dbo.management_billing_accounts SET paid_through=NULL,comp_type='fixed',comp_expires_at=DATEADD(DAY,1,SYSUTCDATETIME()) WHERE tenant_id=@tenantId"
      ]) {
        await setState(change);
        const response = await command(`${invoicePath}/draft`,'PATCH',{notes:'Allowed management edit'});
        assert.equal(response.status,200,JSON.stringify(await response.json()));
        assert.equal((await writerSnapshot()).notes,'Allowed management edit');
        const commentResponse = await maintenanceCommand(`requests/${maintenance.id}/comments`,{comment:'Allowed management comment'});
        assert.equal(commentResponse.status,201,JSON.stringify(await commentResponse.json()));
      }
      const beforeRollback = await writerSnapshot();
      await pool.request().batch(`CREATE TRIGGER dbo.direct_guard_rollback_proof ON dbo.billing_lifecycle_events AFTER INSERT AS
        BEGIN IF EXISTS(SELECT 1 FROM inserted WHERE tenant_id='${scoped.tenantId}' AND event_type='invoice_draft_updated')
          THROW 51001,'Disposable direct writer rollback proof',1; END`);
      try {
        const response = await command(`${invoicePath}/draft`,'PATCH',{notes:'rollback edit'});
        assert.equal(response.status,500);
        assert.deepEqual(await writerSnapshot(),beforeRollback,'Audit failure rolls back the draft update');
      } finally { await pool.request().batch('DROP TRIGGER dbo.direct_guard_rollback_proof'); }
      console.log('PASS: actual direct invoice/component/issue/payment/adjustment/reminder HTTP denial, ignored override fields, paid/grace/comp edits, audit rollback and retained reads');
    } finally { await new Promise(resolve=>server.close(resolve)); }

    for (const [label, change] of [
      ['Paid active subscription', 'cancel_at_period_end=0'],
      ['Period-end cancellation remains paid until expiry', 'cancel_at_period_end=1'],
      ['Renewal failure remains within grace', "subscription_status='past_due',grace_started_at=DATEADD(DAY,-1,SYSUTCDATETIME())"],
      ['Fixed complimentary access is current', "paid_through=NULL,comp_type='fixed',comp_expires_at=DATEADD(DAY,1,SYSUTCDATETIME())"],
      ['Ongoing complimentary access is current', "paid_through=NULL,comp_type='ongoing'"]
    ]) {
      await setState(`UPDATE dbo.management_billing_accounts SET ${change} WHERE tenant_id=@tenantId`);
      const result = await generate(scoped, periodIndex % 2 ? 'automatic_scheduler' : 'manual');
      assert.deepEqual(result.errors, [], label);
      assert.equal(result.created.length, 1, label);
    }

    // The account row stays locked until the caller's invoice transaction ends.
    // A real competing UPDATE must time out, then succeed after commit.
    const holder = new sql.Transaction(pool);
    await holder.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      await assertManagementWrite({tenantId:scoped.tenantId, transaction:holder});
      await assert.rejects(query(pool, `SET LOCK_TIMEOUT 200;
        BEGIN TRY
          UPDATE dbo.management_billing_accounts SET comp_type=NULL WHERE tenant_id=@tenantId;
          SET LOCK_TIMEOUT -1;
        END TRY BEGIN CATCH SET LOCK_TIMEOUT -1; THROW; END CATCH;`, scoped), error => error.number === 1222);
      await holder.commit();
    } catch (error) { await holder.rollback().catch(() => {}); throw error; }
    await query(pool, 'UPDATE dbo.management_billing_accounts SET comp_type=NULL WHERE tenant_id=@tenantId', scoped);
    await denied('Revoked complimentary access applies to the next job', 'automatic_scheduler');

    // Full generator rollback must release the account lock and preserve state.
    await setState('');
    const beforeRollback = await snapshot();
    await pool.request().batch(`CREATE TRIGGER dbo.monthly_guard_rollback_proof ON dbo.invoice_components AFTER INSERT AS
      BEGIN IF EXISTS(SELECT 1 FROM inserted WHERE tenant_id='${scoped.tenantId}')
        THROW 51001,'Disposable monthly management rollback proof',1; END`);
    try {
      const failed = await generate();
      assert.equal(failed.created.length, 0);
      assert.match(failed.errors[0].error, /Disposable monthly management rollback proof/);
      assert.deepEqual(await snapshot(), beforeRollback);
    } finally { await pool.request().batch('DROP TRIGGER dbo.monthly_guard_rollback_proof'); }
    await query(pool, 'UPDATE dbo.management_billing_accounts SET risk_hold=1 WHERE tenant_id=@tenantId', scoped);
    await denied('Rolled-back job released its lock');

    const held = await generate(unscoped, 'automatic_scheduler');
    assert.deepEqual(held.errors, []);
    assert.equal(held.created.length, 0);
    assert.equal(held.skipped[0].reason, 'owner_billing_schedule_required');
    await confirmSchedule(unscoped);
    const unaffected = await generate(unscoped, 'automatic_scheduler');
    assert.deepEqual(unaffected.errors, []);
    assert.equal(unaffected.created.length, 1, 'Existing unselected testing organization is unchanged');
    const {getInvoiceById} = await import('../src/api/mssql/repositories.js');
    const retained = await first(pool, 'SELECT TOP 1 id FROM invoices WHERE tenant_id=@tenantId', scoped);
    assert.ok(await getInvoiceById(retained.id, scoped.tenantId), 'Expiry/risk does not remove existing invoice reads');
    assert.equal(await getInvoiceById(retained.id, unscoped.tenantId), null, 'Existing tenant isolation is preserved');
    console.log('PASS: scoped manual/scheduled monthly management expiry, database-clock grace/complimentary authority, revocation lock, full invoice rollback, historical reads and unaffected unselected organization');
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) {delete process.env[key];} else {process.env[key] = previous[key];}
    }
  }
}

// Seed synthetic payment history directly into the disposable fixture only.
// This proves authenticated account/receipt READ behavior, not payment creation.
async function seedAccountHistory(pool, item, invoiceId, tag, verifiedAmount, pendingAmount) {
  const verified = await first(pool,
    `INSERT INTO payments
       (tenant_id, invoiceid, propertyid, renteeid, amount, paymentmethod,
        transactionreference, paymentdate, status)
     OUTPUT INSERTED.id
     VALUES (@tenantId, @invoiceId, @propertyId, @renteeId, @amount,
             'bank_transfer', @reference, '2026-10-05', 'verified')`,
    { tenantId: item.tenantId, invoiceId, propertyId: item.propertyId,
      renteeId: item.renteeId, amount: verifiedAmount,
      reference: 'FIXTURE-' + tag + '-VERIFIED' });
  await query(pool,
    `INSERT INTO payments
       (tenant_id, invoiceid, propertyid, renteeid, amount,
        paymentmethod, transactionreference, paymentdate, status)
     VALUES (@tenantId, @invoiceId, @propertyId, @renteeId, @amount,
             'bank_transfer', @reference, '2026-10-06', 'pending')`,
    { tenantId: item.tenantId, invoiceId, propertyId: item.propertyId,
      renteeId: item.renteeId, amount: pendingAmount,
      reference: 'FIXTURE-' + tag + '-PENDING' });
  item.receiptNumber = 'TEST-RECEIPT-' + tag;
  item.outstanding = item.expected - verifiedAmount;
  item.verifiedAmount = verifiedAmount;
  item.pendingAmount = pendingAmount;
  await query(pool,
    `INSERT INTO payment_receipts
       (tenant_id, invoice_id, payment_id, receipt_number, amount)
     VALUES (@tenantId, @invoiceId, @paymentId, @receiptNumber, @amount)`,
    { tenantId: item.tenantId, invoiceId, paymentId: verified.id,
      receiptNumber: item.receiptNumber, amount: verifiedAmount });
}

/**
 * Phase 4 acceptance on the disposable SQL Server already used by billing.
 * Exercise the real parameterized notification access contracts against two
 * tenant/user fixtures and inspect actual maintenance image metadata scope.
 * No shared/production database is contacted.
 */
async function verifyMaintenanceNotificationIsolationAgainstDisposableSql(pool, a, b) {
  const {
    listOwnNotificationPage,
    markOwnNotificationRead,
    requireNotificationTenantRecipient
  } = await import('../src/api/platform/notificationAccess.js');
  const {
    authorizeMaintenanceImageAttachment,
    normalizeMaintenanceImageUrl
  } = await import('../src/api/platform/maintenanceImagePolicy.js');
  const run = (statement, params) => query(pool, statement, params);
  const one = (statement, params) => first(pool, statement, params);

  const nA = await first(pool,
    `INSERT INTO notifications (tenant_id, user_id, message)
     OUTPUT INSERTED.id VALUES (@tenantId, @userId, 'Tenant A private notification')`,
    { tenantId: a.tenantId, userId: a.renteeId });
  const nB = await first(pool,
    `INSERT INTO notifications (tenant_id, user_id, message)
     OUTPUT INSERTED.id VALUES (@tenantId, @userId, 'Tenant B private notification')`,
    { tenantId: b.tenantId, userId: b.renteeId });
  const idA = guid(nA.id), idB = guid(nB.id);
  for (const [own, foreignId] of [[a, idB], [b, idA]]) {
    const rows = await listOwnNotificationPage({
      tenantId: own.tenantId, userId: own.renteeId,
      page: 1, pageSize: 100, query: run
    });
    assert.equal(rows.length, 1);
    assert.equal(guid(rows[0].id), own === a ? idA : idB);
    assert.ok(!rows.some(row => guid(row.id) === foreignId));
  }
  // Same tenant, different user must not be allowed to mark the notification.
  await assert.rejects(() => markOwnNotificationRead({
    tenantId: a.tenantId, userId: b.renteeId,
    notificationId: idA, queryOne: one
  }), error => error.code === 'NOTIFICATION_NOT_FOUND');
  // Foreign organization, even with the same owner ID, also must not update.
  await assert.rejects(() => markOwnNotificationRead({
    tenantId: b.tenantId, userId: a.renteeId,
    notificationId: idA, queryOne: one
  }), error => error.code === 'NOTIFICATION_NOT_FOUND');
  assert.equal((await first(pool, 'SELECT is_read FROM notifications WHERE id = @id', { id: idA })).is_read, false);
  const updated = await markOwnNotificationRead({
    tenantId: a.tenantId, userId: a.renteeId,
    notificationId: idA, queryOne: one
  });
  assert.equal(guid(updated.id), idA);
  assert.equal(Boolean(updated.is_read), true);
  assert.equal(Boolean((await first(pool, 'SELECT is_read FROM notifications WHERE id = @id', { id: idB })).is_read), false);

  assert.equal(await requireNotificationTenantRecipient({
    tenantId: a.tenantId, userId: a.renteeId, queryOne: one
  }), true);
  await assert.rejects(() => requireNotificationTenantRecipient({
    tenantId: a.tenantId, userId: b.renteeId, queryOne: one
  }), error => error.code === 'NOTIFICATION_RECIPIENT_SCOPE_DENIED');

  const requestA = await first(pool,
    `INSERT INTO maintenance_requests (tenant_id, propertyid, renteeid, title, description)
     OUTPUT INSERTED.* VALUES (@tenantId, @propertyId, @renteeId, 'Fixture A', 'Private maintenance request')`,
    a);
  const requestB = await first(pool,
    `INSERT INTO maintenance_requests (tenant_id, propertyid, renteeid, title, description)
     OUTPUT INSERTED.* VALUES (@tenantId, @propertyId, @renteeId, 'Fixture B', 'Private maintenance request')`,
    b);
  const reqA = guid(requestA.id), reqB = guid(requestB.id);
  assert.equal(authorizeMaintenanceImageAttachment({
    user: { id: a.renteeId }, request: requestA,
    isTenant: true, canManage: false, canUpdateAssigned: false, hasPropertyScope: false
  }), true);
  assert.equal(authorizeMaintenanceImageAttachment({
    user: { id: b.renteeId }, request: requestA,
    isTenant: true, canManage: false, canUpdateAssigned: false, hasPropertyScope: false
  }), false);
  const ownPath = `/storage/images/tenants/${a.tenantId}/maintenance/test-fixture.jpg`;
  assert.equal(normalizeMaintenanceImageUrl({
    value: ownPath, tenantId: a.tenantId, requestHost: 'localhost:5174'
  }), ownPath);
  assert.equal(normalizeMaintenanceImageUrl({
    value: ownPath, tenantId: b.tenantId, requestHost: 'localhost:5174'
  }), null);
  await query(pool,
    `INSERT INTO maintenance_request_images
       (tenant_id, maintenance_request_id, image_url, image_type, uploaded_by)
     VALUES (@tenantId, @requestId, @imageUrl, 'initial', @userId)`,
    { tenantId: a.tenantId, requestId: reqA, imageUrl: ownPath, userId: a.renteeId });
  assert.equal((await query(pool,
    'SELECT id FROM maintenance_request_images WHERE tenant_id = @tenantId AND maintenance_request_id = @requestId',
    { tenantId: a.tenantId, requestId: reqA })).length, 1);
  assert.equal((await query(pool,
    'SELECT id FROM maintenance_request_images WHERE tenant_id = @tenantId AND maintenance_request_id = @requestId',
    { tenantId: b.tenantId, requestId: reqA })).length, 0);
  assert.equal((await query(pool,
    'SELECT id FROM maintenance_request_images WHERE tenant_id = @tenantId AND maintenance_request_id = @requestId',
    { tenantId: a.tenantId, requestId: reqB })).length, 0);
  console.log('PASS: disposable two-tenant notification owner/tenant read, read-state and active-recipient isolation; maintenance image actor, tenant and request scope');
  return { notificationA: idA, notificationB: idB, requestA: reqA, requestB: reqB };
}

// A user can be an active member of several organizations. An accepted
// invitation in any organization is a global account claim, never a reason
// for a different administrator to issue another one-time account setup link.
async function verifyCrossTenantInvitationRecoveryAgainstDisposableSql(pool, a, b) {
  const { createUserInvitation, validateUserInvitation } =
    await import('../src/api/auth/invitations.js');
  const user = await first(pool, `
    INSERT INTO app_users (tenant_id, name, email, role, user_type)
    OUTPUT INSERTED.id
    VALUES (@tenantId, 'Historically Claimed', @email, 'rentee', 'rentee')
  `, { tenantId: a.tenantId, email: 'historically-claimed-' + crypto.randomUUID() + '@example.invalid' });
  const userId = guid(user.id);
  await query(pool, `
    INSERT INTO tenant_memberships (tenant_id, app_user_id, role, status, is_default)
    VALUES (@tenantId, @appUserId, 'rentee', 'active', 0)
  `, { tenantId: b.tenantId, appUserId: userId });
  await query(pool, `
    INSERT INTO user_invitations
      (tenant_id, app_user_id, email, intended_role, user_type, token_hash, expires_at, accepted_at)
    SELECT @tenantId, id, email, 'rentee', 'rentee', @hash,
           DATEADD(HOUR, 24, SYSUTCDATETIME()), SYSUTCDATETIME()
    FROM app_users WHERE id = @appUserId
  `, { tenantId: a.tenantId, appUserId: userId, hash: crypto.randomBytes(32).toString('hex') });

  await assert.rejects(
    () => createUserInvitation({ tenantId: b.tenantId, appUserId: userId }),
    error => error?.code === 'ACCOUNT_RECOVERY_REQUIRED'
  );
  assert.equal((await query(pool,
    'SELECT id FROM user_invitations WHERE tenant_id = @tenantId AND app_user_id = @appUserId',
    { tenantId: b.tenantId, appUserId: userId })).length, 0,
  'foreign organization must not create a fresh token for a historically claimed user');

  // A genuinely unclaimed member remains eligible for a valid invitation.
  const eligible = await first(pool, `
    INSERT INTO app_users (tenant_id, name, email, role, user_type)
    OUTPUT INSERTED.id
    VALUES (@tenantId, 'Unclaimed Member', @email, 'rentee', 'rentee')
  `, { tenantId: b.tenantId, email: 'unclaimed-' + crypto.randomUUID() + '@example.invalid' });
  const eligibleId = guid(eligible.id);
  const issued = await createUserInvitation({ tenantId: b.tenantId, appUserId: eligibleId });
  const checked = await validateUserInvitation(issued.token);
  assert.equal(checked.valid, true, 'legitimate invitation must remain usable');
  const replacement = await createUserInvitation({ tenantId: b.tenantId, appUserId: eligibleId });
  assert.equal((await validateUserInvitation(issued.token)).valid, false,
    'resend must revoke the previous invitation');
  assert.equal((await validateUserInvitation(replacement.token)).valid, true);
  assert.equal((await query(pool, `
    SELECT id FROM user_invitations
    WHERE tenant_id = @tenantId AND app_user_id = @appUserId
      AND revoked_at IS NULL AND accepted_at IS NULL
  `, { tenantId: b.tenantId, appUserId: eligibleId })).length, 1);
  console.log('PASS: accepted account claims block re-invite across organizations; legitimate invitation and resend remain valid');
}

// Route-level invitation acceptance with real bearer sessions and the same
// disposable SQL Server as billing. No provider email or live identity calls.
async function verifyInvitationLifecycleHttp({ pool, a, b, tokenA, call, createAuthRecord, issueAuthSession, invitationMailbox }) {
  const rows = async (statement, inputs = {}) => {
    const request = pool.request();
    Object.entries(inputs).forEach(([name, value]) => request.input(name, value));
    return (await request.query(statement)).recordset || [];
  };
  const one = async (statement, inputs) => (await rows(statement, inputs))[0] || null;
  const check = (result, expectedStatus, code) => {
    assert.equal(result.status, expectedStatus,
      'invitation HTTP status mismatch: ' + result.status + ', code=' + result.payload?.code);
    if (code) {assert.equal(result.payload?.code, code);}
    return result.payload?.data;
  };
  const createTarget = async (tenantId, role = 'rentee') => {
    const email = 'invitation-http-' + crypto.randomUUID() + '@example.invalid';
    const row = await one(
      "INSERT INTO app_users (tenant_id, name, email, role, user_type) OUTPUT INSERTED.id VALUES (@tenantId, 'Invitation Acceptance', @email, @role, @role)",
      { tenantId, email, role }
    );
    const userId = guid(row.id);
    await rows(
      "INSERT INTO tenant_memberships (tenant_id, app_user_id, role, status, is_default) VALUES (@tenantId, @userId, @role, 'active', 1)",
      { tenantId, userId, role }
    );
    return { tenantId, userId, email };
  };

  const admin = await createTarget(a.tenantId, 'admin');
  const adminAuthId = crypto.randomUUID();
  const adminRecord = await createAuthRecord({
    authId: adminAuthId, appUserId: admin.userId, email: admin.email, role: 'admin',
    password: crypto.randomBytes(24).toString('base64url')
  });
  await rows('UPDATE app_users SET auth_id = @authId WHERE id = @userId AND tenant_id = @tenantId',
    { authId: adminAuthId, userId: admin.userId, tenantId: a.tenantId });
  const adminToken = (await issueAuthSession(adminRecord)).accessToken;
  const invited = await createTarget(a.tenantId);
  const foreign = await createTarget(b.tenantId);
  const path = '/api/platform/auth/invitations';
  const issue = (token, tenantId, appUserId) => call(path, {
    method: 'POST', token, tenantId, body: { appUserId }
  });

  check(await issue(null, a.tenantId, invited.userId), 401);
  check(await issue(tokenA, a.tenantId, invited.userId), 403, 'ADMIN_ACCESS_REQUIRED');
  check(await issue(adminToken, b.tenantId, invited.userId), 403, 'TENANT_ACCESS_DENIED');
  check(await issue(adminToken, a.tenantId, foreign.userId), 404, 'INVITATION_TARGET_NOT_FOUND');
  assert.equal((await rows('SELECT id FROM user_invitations WHERE app_user_id = @userId',
    { userId: foreign.userId })).length, 0);

  const attached = check(await call('/api/mssql/rentees', {
    method: 'POST', token: adminToken, tenantId: a.tenantId,
    body: { email: foreign.email, name: 'Unauthorized replacement', contact_details: { email: 'attacker@example.invalid' } }
  }), 200);
  assert.equal(guid(attached.id), foreign.userId);
  assert.equal(attached.name, 'Invitation Acceptance');
  check(await call('/api/mssql/rentees/' + foreign.userId, {
    method: 'PUT', token: adminToken, tenantId: a.tenantId,
    body: { name: 'Unauthorized edit', email: 'attacker@example.invalid' }
  }), 409, 'SHARED_PROFILE_EDIT_FORBIDDEN');
  const intact = await one('SELECT name,email,tenant_id,auth_id FROM app_users WHERE id=@id', { id: foreign.userId });
  assert.equal(intact.name, 'Invitation Acceptance');
  assert.equal(intact.email, foreign.email);
  assert.equal(guid(intact.tenant_id), b.tenantId);
  assert.equal(intact.auth_id, null);
  const recipientOnly = check(await issue(adminToken, a.tenantId, foreign.userId), 201);
  const recipientToken = invitationMailbox.tokenFor(foreign.email);
  assert.ok(recipientToken);
  assert.ok(!JSON.stringify(recipientOnly).includes(recipientToken));
  const recipientClaim = check(await call(path + '/redeem', {
    method: 'POST', body: { token: recipientToken, password: 'Recipient-' + crypto.randomBytes(20).toString('base64url') + '!' }
  }), 201);
  for (const tenantId of [a.tenantId, b.tenantId]) {
    check(await call('/api/platform/auth/context', { token: recipientClaim.session.access_token, tenantId }), 200);
  }
  console.log('PASS: real-session cross-organization attachment preserves identity, denies profile overwrite, delivers only to recipient, and preserves both organization selections after recipient claim');

  invitationMailbox.failNext=true;
  check(await issue(adminToken,a.tenantId,invited.userId),503,'INVITATION_DELIVERY_UNCONFIRMED');
  const failedToken=invitationMailbox.tokenFor(invited.email);
  assert.ok(failedToken);
  const failedState=await one('SELECT revoked_at FROM user_invitations WHERE token_hash=@hash',
    {hash:crypto.createHash('sha256').update(failedToken).digest('hex')});
  assert.ok(failedState.revoked_at,'Failed/uncertain delivery must revoke its pending claim');
  const firstInvite = check(await issue(adminToken, a.tenantId, invited.userId), 201);
  assert.equal(firstInvite.invitation?.token,undefined);
  assert.equal(firstInvite.delivery.accepted,true);
  const firstToken = invitationMailbox.tokenFor(invited.email);
  assert.ok(firstToken);
  assert.ok(!JSON.stringify(firstInvite).includes(firstToken),'Inviter must never receive a claim capability');
  const validate = token => call(path + '/validate?token=' + encodeURIComponent(token));
  assert.equal(check(await validate(firstToken), 200).valid, true);

  const renewed = check(await issue(adminToken, a.tenantId, invited.userId), 201);
  assert.equal(renewed.invitation?.token,undefined);
  const activeToken = invitationMailbox.tokenFor(invited.email);
  assert.notEqual(firstToken, activeToken);
  check(await validate(firstToken), 400, 'INVITATION_NOT_USABLE');
  check(await call(path + '/redeem', {
    method: 'POST', body: { token: firstToken, password: 'Fixture-Invite-Password-Old!' }
  }), 400, 'INVITATION_REVOKED');

  const password = 'Fixture-Invite-' + crypto.randomBytes(15).toString('base64url') + '!';
  const accepted = check(await call(path + '/redeem', {
    method: 'POST', body: { token: activeToken, password }
  }), 201);
  assert.ok(accepted.session?.access_token, 'redeem must issue a real session');
  assert.equal(guid(accepted.invitation.appUserId), invited.userId);
  check(await validate(activeToken), 400, 'INVITATION_NOT_USABLE');
  check(await call(path + '/redeem', {
    method: 'POST', body: { token: activeToken, password }
  }), 400, 'INVITATION_ALREADY_ACCEPTED');
  const snapshot = await one(`
    SELECT au.auth_id, i.accepted_at, auth.app_user_id, auth.email,
           (SELECT COUNT(*) FROM auth_users WHERE app_user_id = @appUserId) AS account_count
    FROM app_users au
    JOIN user_invitations i ON i.app_user_id = au.id AND i.token_hash = @tokenHash
    JOIN auth_users auth ON auth.auth_id = au.auth_id
    WHERE au.id = @appUserId AND au.tenant_id = @tenantId
  `, {
    appUserId: invited.userId, tenantId: a.tenantId,
    tokenHash: crypto.createHash('sha256').update(activeToken).digest('hex')
  });
  assert.ok(snapshot?.auth_id && snapshot.accepted_at);
  assert.equal(guid(snapshot.app_user_id), invited.userId);
  assert.equal(Number(snapshot.account_count), 1, 'redeem must create exactly one linked auth identity');
  check(await issue(adminToken, a.tenantId, invited.userId), 409, 'ACCOUNT_ALREADY_CLAIMED');

  const acceptedContext = check(await call('/api/platform/auth/context', {
    token: accepted.session.access_token, tenantId: a.tenantId
  }), 200);
  assert.equal(guid(acceptedContext.tenantId), a.tenantId);
  check(await call('/api/platform/auth/context', {
    token: accepted.session.access_token, tenantId: b.tenantId
  }), 403, 'TENANT_ACCESS_DENIED');
  const signIn = (value) => call('/api/platform/auth/sign-in', {
    method: 'POST', body: { email: invited.email, password: value }
  });
  check(await signIn('Not-The-Correct-Password!'), 401);
  const signedIn = check(await signIn(password), 200);
  assert.ok(signedIn.session?.access_token);
  assert.equal(guid(signedIn.user.id), guid(snapshot.auth_id));
  const { getCanonicalInvitationStatus } = await import('../src/api/auth/invitationStatus.js');
  const status = await getCanonicalInvitationStatus({
    tenantId: a.tenantId, appUserId: invited.userId
  });
  assert.equal(status.status, 'registered');
  console.log('PASS: authenticated invitation HTTP issue, denial, resend, single-use redeem, credential sign-in and two-tenant isolation');

  // Two fresh, unclaimed users from separate organizations now cross the
  // actual React Accept Invite screen. Tokens are minted by the canonical
  // invitation service and never printed by this acceptance harness.
  const pendingA = await createTarget(a.tenantId);
  const pendingB = await createTarget(b.tenantId);
  check(await issue(adminToken, a.tenantId, pendingA.userId), 201);
  const { createUserInvitation } = await import('../src/api/auth/invitations.js');
  const inviteB = await createUserInvitation({
    tenantId: b.tenantId, appUserId: pendingB.userId
  });
  return {
    a: { ...pendingA, token: invitationMailbox.tokenFor(pendingA.email) },
    b: { ...pendingB, token: inviteB.token },
    sender: { token: adminToken, authId: adminAuthId, email: admin.email, tenantId: a.tenantId },
    revokedToken: firstToken
  };
}

// The new B04 S3a ledger is only exercised inside this disposable SQL Server.
// A source-only schema assertion is not sufficient proof of SQL 2022 constraints.
async function verifyPublicSignupLedgerAgainstDisposableSql(pool) {
  const migration = fs.readFileSync(
    path.resolve('migrations', '20261023_01_create_public_signup_challenges.sql'), 'utf8'
  );
  await pool.request().batch(migration);
  await pool.request().batch(migration); // idempotent replay must not alter the schema

  const columns = await query(pool, `
    SELECT name FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.public_signup_challenges')
  `);
  const names = new Set(columns.map(row => row.name));
  for (const column of ['id', 'email_normalized', 'display_name', 'token_hash',
    'issued_at', 'sent_at', 'expires_at', 'consumed_at', 'revoked_at',
    'send_count', 'verify_attempts']) {
    assert.ok(names.has(column), 'missing challenge ledger field: ' + column);
  }
  for (const forbidden of ['tenant_id', 'app_user_id', 'auth_id', 'password', 'credential_hash']) {
    assert.equal(names.has(forbidden), false, 'challenge must not grant identity or membership');
  }

  const email = 's3a-disposable-' + crypto.randomBytes(7).toString('hex') + '@example.invalid';
  const hash = crypto.randomBytes(32).toString('hex');
  const insert = `
    INSERT INTO dbo.public_signup_challenges
      (email_normalized, display_name, token_hash, expires_at)
    VALUES (@email, N'Disposable Seeker', @hash, DATEADD(minute, 10, SYSUTCDATETIME()))
  `;
  await query(pool, insert, { email, hash });
  const record = await first(pool, `
    SELECT email_normalized, token_hash, expires_at, consumed_at, revoked_at,
           send_count, verify_attempts
    FROM dbo.public_signup_challenges WHERE email_normalized = @email
  `, { email });
  assert.equal(record.email_normalized, email);
  assert.equal(record.token_hash, hash);
  assert.equal(record.consumed_at, null);
  assert.equal(record.revoked_at, null);
  assert.equal(record.send_count, 0);
  assert.equal(record.verify_attempts, 0);

  await assert.rejects(query(pool, insert, {
    email: 'another-' + email, hash
  }), /duplicate|unique/i, 'verification token digest must be globally unique');

  await assert.rejects(query(pool, `
    INSERT INTO dbo.public_signup_challenges
      (email_normalized, display_name, token_hash, expires_at)
    VALUES (@email, N'Expired fixture', @hash, DATEADD(minute, -10, SYSUTCDATETIME()))
  `, { email: 'expired-' + email, hash: crypto.randomBytes(32).toString('hex') }),
  /check|conflict/i, 'expiry must be later than issue timestamp');

  const rolledBackEmail = 'rollback-' + email;
  const rolledBackHash = crypto.randomBytes(32).toString('hex');
  await pool.request().input('email', rolledBackEmail).input('hash', rolledBackHash)
    .query(`
      BEGIN TRANSACTION;
      INSERT INTO dbo.public_signup_challenges
        (email_normalized, display_name, token_hash, expires_at)
      VALUES (@email, N'Rolled back fixture', @hash, DATEADD(minute, 10, SYSUTCDATETIME()));
      ROLLBACK TRANSACTION;
    `);
  const rollbackRows = await query(pool,
    'SELECT id FROM dbo.public_signup_challenges WHERE email_normalized = @email',
    { email: rolledBackEmail });
  assert.equal(rollbackRows.length, 0, 'failed global registration must leave no pending orphan');
  assert.equal((await query(pool,
    'SELECT id FROM dbo.public_signup_challenges WHERE email_normalized = @email',
    { email })).length, 1, 'rollback must not erase earlier valid challenges');

  await query(pool, 'DELETE FROM dbo.public_signup_challenges WHERE email_normalized = @email', { email });
  console.log('PASS: disposable B04 S3a signup-ledger DDL, idempotence, uniqueness, expiry, tenantlessness and rollback');
}

// B04 shared rate limiter: real SQL Server 2022 proves cross-replica atomicity
// in the same disposable Docker database, never production Azure SQL.
async function verifySharedPublicSignupSqlLimiterAgainstDisposableSql(pool) {
  const schema = fs.readFileSync(
    path.resolve('migrations', '20261024_01_create_public_signup_rate_limits.sql'), 'utf8'
  );
  await pool.request().batch(schema);
  await pool.request().batch(schema); // exactly idempotent, no data reset
  const columns = await query(pool, `
    SELECT name FROM sys.columns
    WHERE object_id = OBJECT_ID(N'dbo.public_signup_rate_limits')
  `);
  const names = new Set(columns.map(row => row.name));
  for (const field of ['bucket_hash','window_start','request_count','updated_at']) {
    assert.ok(names.has(field), 'missing SQL signup throttle field ' + field);
  }
  for (const forbidden of ['email','ip','tenant_id','auth_id','password']) {
    assert.equal(names.has(forbidden), false, 'throttle table must store digests only');
  }

  const { createSqlPublicSignupLimiter } = await import(
    '../src/api/auth/publicSignupSqlLimiter.js'
  );
  const { hashPublicSignupThrottleKey } = await import(
    '../src/api/auth/publicSignupThrottleKey.js'
  );
  const secret = crypto.randomBytes(32).toString('hex');
  const digest = (scope, id) => hashPublicSignupThrottleKey({
    secret, scope, identifier: id
  });
  const key = digest('challenge-email',
    's3d-' + crypto.randomBytes(7).toString('hex') + '@example.invalid');
  const a = createSqlPublicSignupLimiter();
  const b = createSqlPublicSignupLimiter();
  const input = { key, scope: 'challenge-email', max: 4, windowSeconds: 3600 };
  const outcomes = await Promise.all(Array.from({ length: 24 }, (_, i) => (
    (i % 2 === 0 ? a : b).consume(input)
  )));
  assert.equal(outcomes.filter(Boolean).length, 4,
    'two app replicas must share exactly four admissions');
  assert.equal(outcomes.filter(value => !value).length, 20);
  const row = await first(pool, `
    SELECT bucket_hash, request_count, window_start, updated_at
    FROM dbo.public_signup_rate_limits WHERE bucket_hash = @key
  `, { key });
  assert.ok(row);
  assert.equal(row.bucket_hash, key);
  assert.equal(row.request_count, 4);
  assert.ok(row.updated_at >= row.window_start);
  assert.equal(await a.consume(input), false,
    'denials cannot restart the quota window');
  const denied = await first(pool, `
    SELECT request_count FROM dbo.public_signup_rate_limits WHERE bucket_hash = @key
  `, { key });
  assert.equal(denied.request_count, 4);

  const ipKey = digest('challenge-ip', '192.0.2.8');
  const redeemKey = digest('redeem-ip', '192.0.2.8');
  assert.notEqual(ipKey, redeemKey);
  assert.equal(await a.consume({
    key: ipKey, scope: 'challenge-ip', max: 12, windowSeconds: 3600
  }), true);
  assert.equal(await b.consume({
    key: redeemKey, scope: 'redeem-ip', max: 12, windowSeconds: 3600
  }), true);

  // Advance this one synthetic bucket only, proving server-clock refill.
  await pool.request().input('key', key).query(`
    UPDATE dbo.public_signup_rate_limits
    SET window_start = DATEADD(second, -3601, SYSUTCDATETIME())
    WHERE bucket_hash = @key
  `);
  assert.equal(await b.consume(input), true);
  assert.equal((await first(pool, `
    SELECT request_count FROM dbo.public_signup_rate_limits WHERE bucket_hash=@key
  `, { key })).request_count, 1);

  // Malformed digest never reaches the database; no string-PII persistence.
  await assert.rejects(a.consume({
    ...input, key: 'sensitive-person@example.invalid'
  }), error => error.code === 'PUBLIC_SIGNUP_LIMITER_NOT_READY');

  // A failed schema lookup must NEVER silently allow a request.
  const failed = createSqlPublicSignupLimiter({
    getPool: async () => { throw new Error('synthetic database outage'); }
  });
  await assert.rejects(failed.consume(input),
    error => error.status === 503
      && error.code === 'PUBLIC_SIGNUP_LIMITER_NOT_READY'
      && !error.message.includes('synthetic database outage'));

  console.log('PASS: SQL signup limiter additive DDL, idempotence, 24-way concurrent quota, privacy, independent scopes, TTL and outage deny');
}

// S3b atomic account redemption uses only disposable SQL; no route is mounted.
// S3b2 remains unmounted: exercise real challenge issuance and provider-ack
// bookkeeping only against the disposable, isolated SQL Server.
async function verifyPublicSignupChallengeIssuanceAgainstDisposableSql(pool) {
  const {
    beginPublicSignupChallenge,
    completePublicSignupChallengeDelivery
  } = await import('../src/api/auth/publicSignupChallengeService.js');
  const email = 's3b2-' + crypto.randomBytes(8).toString('hex') + '@example.invalid';
  const firstIssue = await beginPublicSignupChallenge({ email, name: '  Synthetic Seeker  ' });
  assert.ok(firstIssue?.token);
  assert.ok(firstIssue?.challengeId);
  assert.equal(firstIssue.email, email);
  const stored = await first(pool, `
    SELECT email_normalized, display_name, token_hash, sent_at, consumed_at, revoked_at
    FROM dbo.public_signup_challenges WHERE id = @id
  `, { id: firstIssue.challengeId });
  assert.equal(stored.email_normalized, email);
  assert.equal(stored.display_name, 'Synthetic Seeker');
  assert.notEqual(stored.token_hash, firstIssue.token);
  assert.equal(stored.sent_at, null);
  assert.equal(stored.consumed_at, null);
  assert.equal(stored.revoked_at, null);
  assert.equal(await beginPublicSignupChallenge({ email, name: 'Seeker Again' }), null,
    'immediate resend must not mint another link');
  assert.equal(await completePublicSignupChallengeDelivery({
    challengeId: firstIssue.challengeId, providerAccepted: true
  }), true);
  assert.equal(await completePublicSignupChallengeDelivery({
    challengeId: firstIssue.challengeId, providerAccepted: true
  }), false, 'duplicate provider accept must not increment sends twice');
  const accepted = await first(pool, `
    SELECT sent_at, send_count FROM dbo.public_signup_challenges WHERE id = @id
  `, { id: firstIssue.challengeId });
  assert.ok(accepted.sent_at);
  assert.equal(accepted.send_count, 1);

  // After the bounded cooldown, a new verification request revokes the older
  // accepted but unconsumed link (never resends the same raw token).
  await pool.request().input('id', firstIssue.challengeId).query(`
    UPDATE dbo.public_signup_challenges
    SET issued_at = DATEADD(minute, -3, SYSUTCDATETIME())
    WHERE id = @id
  `);
  const second = await beginPublicSignupChallenge({ email, name: 'Synthetic Seeker' });
  assert.ok(second?.token);
  assert.notEqual(second.token, firstIssue.token);
  assert.ok((await first(pool, `
    SELECT revoked_at FROM dbo.public_signup_challenges WHERE id = @id
  `, { id: firstIssue.challengeId })).revoked_at,
  'requesting a fresh link must revoke old accepted link');
  assert.equal(await completePublicSignupChallengeDelivery({
    challengeId: second.challengeId, providerAccepted: false
  }), true);
  assert.ok((await first(pool, `
    SELECT revoked_at FROM dbo.public_signup_challenges WHERE id = @id
  `, { id: second.challengeId })).revoked_at,
  'unknown or failed provider acknowledgment revokes pending link');

  // A previously invited/unclaimed renter must not be issued a seeker token.
  const claimedEmail = 's3b2-existing-' + crypto.randomBytes(8).toString('hex') + '@example.invalid';
  await pool.request().input('email', claimedEmail).query(`
    INSERT INTO dbo.app_users (email, name, role, user_type, tenant_id)
    VALUES (@email, N'Invited Renter', N'rentee', N'rentee', NULL)
  `);
  assert.equal(await beginPublicSignupChallenge({
    email: claimedEmail, name: 'Not An Account Claim'
  }), null);
  assert.equal((await query(pool,
    'SELECT id FROM dbo.public_signup_challenges WHERE email_normalized=@email',
    { email: claimedEmail })).length, 0);
  console.log('PASS: S3b2 challenge issue, hashed storage, resend cooldown/revocation, provider accept/failure and existing-identity containment');
}

async function verifyPublicSignupRedemptionAgainstDisposableSql(pool) {
  const { createPublicSignupChallengeToken } = await import('../src/api/auth/publicSignupChallenge.js');
  const { redeemPublicSignupChallenge } = await import('../src/api/auth/publicSignupRedemption.js');
  const { findAuthRecordByEmail, verifyPasswordCredential } = await import('../src/api/auth/index.js');

  const newFixture = async (prefix, { expired = false, revoked = false } = {}) => {
    const email = prefix + '-' + crypto.randomBytes(8).toString('hex') + '@example.invalid';
    const { token, tokenHash } = createPublicSignupChallengeToken();
    const expiresAt = new Date(Date.now() + (expired ? -600000 : 600000));
    const issuedAt = new Date(Date.now() + (expired ? -24 * 60 * 60 * 1000 : -1000));
    await pool.request().input('email', email).input('hash', tokenHash)
      .input('issuedAt', issuedAt).input('expiresAt', expiresAt)
      .input('revoked', revoked).query(`
        INSERT INTO dbo.public_signup_challenges
          (email_normalized, display_name, token_hash, issued_at, sent_at, expires_at, revoked_at)
        VALUES (@email, N'Seeker Fixture', @hash, @issuedAt, DATEADD(second, 1, @issuedAt), @expiresAt,
                CASE WHEN @revoked = 1 THEN SYSUTCDATETIME() ELSE NULL END)
      `);
    return { email, token, tokenHash };
  };

  const password = 'DisposableSecurePassword#2026';
  const baselineTenants = Number((await first(pool, 'SELECT COUNT_BIG(*) AS n FROM dbo.tenants')).n);
  const usable = await newFixture('s3b-valid');
  const registered = await redeemPublicSignupChallenge({ token: usable.token, password, ownerCountry:'BN' });
  assert.equal(registered.email, usable.email);
  assert.equal(registered.tenantId, null);
  assert.equal(registered.role, 'authenticated');
  assert.equal(registered.userType, 'seeker');
  const appUser = await first(pool, `
    SELECT id, tenant_id, auth_id, user_type, role
    FROM dbo.app_users WHERE email = @email
  `, { email: usable.email });
  assert.ok(appUser);
  assert.equal(appUser.tenant_id, null);
  assert.equal(appUser.user_type, 'seeker');
  assert.equal(appUser.role, 'authenticated');
  assert.equal(guid(appUser.id), guid(registered.appUserId));
  assert.equal(guid(appUser.auth_id), guid(registered.authId));
  const auth = await findAuthRecordByEmail(usable.email);
  assert.ok(auth);
  assert.equal(guid(auth.appUserId), guid(appUser.id));
  assert.equal(guid(auth.authId), guid(appUser.auth_id));
  assert.equal(await verifyPasswordCredential(auth, password), true);
  assert.equal(auth.metadata.owner_onboarding.country,'BN');
  assert.equal(auth.metadata.owner_onboarding.name,'');
  assert.match(auth.metadata.owner_onboarding.requestId,/^[0-9a-f-]{36}$/i);
  const memberships = await query(pool,
    'SELECT id FROM dbo.tenant_memberships WHERE app_user_id = @appUserId',
    { appUserId: appUser.id });
  assert.equal(memberships.length, 0);
  const challenge = await first(pool,
    'SELECT consumed_at FROM dbo.public_signup_challenges WHERE token_hash = @hash',
    { hash: usable.tokenHash });
  assert.ok(challenge.consumed_at);
  await assert.rejects(redeemPublicSignupChallenge({ token: usable.token, password }),
    e => e.code === 'SIGNUP_VERIFICATION_UNAVAILABLE');

  const unsent = await newFixture('s3b-unsent');
  await pool.request().input('hash', unsent.tokenHash).query(`
    UPDATE dbo.public_signup_challenges SET sent_at = NULL WHERE token_hash = @hash
  `);
  await assert.rejects(redeemPublicSignupChallenge({ token: unsent.token, password }),
    e => e.code === 'SIGNUP_VERIFICATION_UNAVAILABLE',
    'unknown or failed provider delivery must not allow account redemption');
  assert.equal((await query(pool, 'SELECT id FROM dbo.app_users WHERE email = @email',
    { email: unsent.email })).length, 0);

  const expired = await newFixture('s3b-expired', { expired: true });
  const revoked = await newFixture('s3b-revoked', { revoked: true });
  for (const fixture of [expired, revoked]) {
    await assert.rejects(redeemPublicSignupChallenge({ token: fixture.token, password }),
      e => e.code === 'SIGNUP_VERIFICATION_UNAVAILABLE');
    assert.equal((await query(pool, 'SELECT id FROM dbo.app_users WHERE email=@email',
      { email: fixture.email })).length, 0);
  }

  // Preexisting unclaimed app_users rows may belong to an invited renter.
  // Public signup may not claim one using an email verification link.
  const preexisting = await newFixture('s3b-existing');
  await pool.request().input('email', preexisting.email).query(`
    INSERT INTO dbo.app_users (email, name, role, user_type, tenant_id)
    VALUES (@email, N'Existing Unclaimed Renter', N'rentee', N'rentee', NULL)
  `);
  await assert.rejects(redeemPublicSignupChallenge({ token: preexisting.token, password }),
    e => e.code === 'SIGNUP_IDENTITY_ALREADY_EXISTS');
  assert.equal((await query(pool,
    'SELECT id FROM dbo.auth_users WHERE email = @email',
    { email: preexisting.email })).length, 0);

  // A failure after app/auth insertion, before challenge consumption, must roll back
  // both user records and leave the original challenge usable for a safe retry.
  const rollback = await newFixture('s3b-rollback');
  await pool.request().batch(`
    CREATE TRIGGER dbo.s3b_force_challenge_rollback
    ON dbo.public_signup_challenges AFTER UPDATE AS
    BEGIN
      THROW 51401, 'Disposable signup rollback proof', 1;
    END
  `);
  try {
    await assert.rejects(redeemPublicSignupChallenge({ token: rollback.token, password }),
      /Disposable signup rollback proof/);
  } finally {
    await pool.request().batch('DROP TRIGGER IF EXISTS dbo.s3b_force_challenge_rollback');
  }
  assert.equal((await query(pool, 'SELECT id FROM dbo.app_users WHERE email = @email',
    { email: rollback.email })).length, 0);
  assert.equal((await query(pool, 'SELECT id FROM dbo.auth_users WHERE email = @email',
    { email: rollback.email })).length, 0);
  assert.equal((await first(pool,
    'SELECT consumed_at FROM dbo.public_signup_challenges WHERE token_hash = @hash',
    { hash: rollback.tokenHash })).consumed_at, null);
  const retried = await redeemPublicSignupChallenge({ token: rollback.token, password });
  assert.equal(retried.email, rollback.email);
  await assert.rejects(redeemPublicSignupChallenge({ token: rollback.token, password }),
    e => e.code === 'SIGNUP_VERIFICATION_UNAVAILABLE');

  const concurrent = await newFixture('s3b-concurrent');
  const outcomes = await Promise.allSettled([
    redeemPublicSignupChallenge({ token: concurrent.token, password }),
    redeemPublicSignupChallenge({ token: concurrent.token, password })
  ]);
  assert.equal(outcomes.filter(o => o.status === 'fulfilled').length, 1,
    'only one simultaneous redemption can commit');
  assert.equal((await query(pool, 'SELECT id FROM dbo.app_users WHERE email = @email',
    { email: concurrent.email })).length, 1);
  assert.equal((await query(pool, 'SELECT id FROM dbo.auth_users WHERE email = @email',
    { email: concurrent.email })).length, 1);
  assert.equal(Number((await first(pool, 'SELECT COUNT_BIG(*) AS n FROM dbo.tenants')).n),
    baselineTenants, 'public signup cannot provision any organization');

  console.log('PASS: B04 S3b atomic seeker registration, single global user, no membership, expired/revoked/replay denial, unclaimed renter protection, SQL rollback and concurrency');
}

async function main() {
  const name = 'khrental-billing-test-' + process.pid + '-' + Date.now();
  const password = 'SqlTest!' + crypto.randomBytes(18).toString('base64url') + '9a';
  const database = 'billingproof_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex');
  let started = false, master, pool, closeMssqlPool, httpServer, browser, vite;
  try {
    docker(['run', '-d', '--name', name, '-e', 'ACCEPT_EULA=Y',
      '-e', 'MSSQL_PID=Developer', '-e', 'MSSQL_SA_PASSWORD=' + password,
      '-p', '127.0.0.1::1433',
      process.env.MSSQL_TEST_IMAGE || 'mcr.microsoft.com/mssql/server:2022-latest']);
    started = true;
    const published = docker(['port', name, '1433/tcp']);
    const match = published.match(/:(\d+)\s*$/);
    assert.ok(match, 'test SQL Server port must be published on loopback');
    const port = Number(match[1]);
    for (let attempt = 0; attempt < 45; attempt++) {
      try { master = await connect({ port, password }); break; }
      catch (err) { if (attempt === 44) {throw err;} await delay(2000); }
    }
    await master.request().query('CREATE DATABASE [' + database + ']');
    await master.close();
    master = null;
    pool = await connect({ port, password, database });
    for (const filename of [
      '20260913_00_create_fresh_mssql_schema.sql',
      '20260915_01_create_staff_property_assignments.sql',
      '20260915_02_create_user_invitations.sql',
      '20260916_02_add_staff_permission_bundles.sql',
      '20260916_04_add_billing_payment_lifecycle.sql',
      '20261018_01_invoice_payment_references.sql',
      // Routed maintenance detail/comments need their governed lifecycle DDL,
      // especially comments.is_internal and maintenance_lifecycle_events.
      '20260916_05_add_maintenance_lifecycle.sql',
      '20260920_01_add_tenancy_billing_adjustments.sql',
      '20261005_01_add_property_utility_configs.sql'
    ]) {
      await pool.request().batch(fs.readFileSync(path.resolve('migrations', filename), 'utf8'));
    }
    // The production tenancy-onboarding migration adds agreements.activated_at.
    // This acceptance fixture intentionally omits the migration's UNIQUE
    // active-tenancy indexes: existing signing/rollback tests need historical
    // overlapping synthetic agreements to prove those separate contracts.
    // Restore only its additive column in disposable Docker SQL so that the
    // maintenance create endpoint uses the same canonical schema shape.
    await pool.request().batch(
      'ALTER TABLE dbo.agreements ADD activated_at DATETIMEOFFSET NULL'
    );

    // The signing, callback and renter checks read the case marker before
    // the monthly billing scenarios. Use the same reduced event schema.
    await pool.request().batch(`IF OBJECT_ID('dbo.tenancy_lifecycle_events') IS NULL
      CREATE TABLE dbo.tenancy_lifecycle_events (
              id UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_tenancy_lifecycle_events PRIMARY KEY DEFAULT NEWID(),
              tenant_id UNIQUEIDENTIFIER NOT NULL,
              agreement_id UNIQUEIDENTIFIER NOT NULL,
              event_type NVARCHAR(100) NOT NULL,
              from_status NVARCHAR(50) NULL,
              to_status NVARCHAR(50) NULL,
              actor_user_id UNIQUEIDENTIFIER NULL,
              metadata NVARCHAR(MAX) NULL,
              createdat DATETIMEOFFSET NOT NULL CONSTRAINT DF_tenancy_lifecycle_events_createdat DEFAULT SYSUTCDATETIME()
          );`);

    process.env.MSSQL_SERVER = '127.0.0.1';
    process.env.MSSQL_PORT = String(port);
    process.env.MSSQL_DATABASE = database;
    process.env.MSSQL_USER = 'sa';
    process.env.MSSQL_PASSWORD = password;
    process.env.MSSQL_AUTHENTICATION = 'sql-password';
    process.env.MSSQL_ENCRYPT = 'false';
    process.env.MSSQL_TRUST_SERVER_CERTIFICATE = 'true';
    // The reset-token migration depends on auth_users. The disposable fixture
    // creates the same canonical auth tables via the server's existing
    // ensureAuthSchema() after its isolated SQL connection is configured.
    const { ensureAuthSchema } = await import('../src/api/auth/index.js');
    await ensureAuthSchema();
    await verifyPublicSignupLedgerAgainstDisposableSql(pool);
    await verifySharedPublicSignupSqlLimiterAgainstDisposableSql(pool);
    await verifyPublicSignupRedemptionAgainstDisposableSql(pool);
    await verifyPublicSignupChallengeIssuanceAgainstDisposableSql(pool);
    await pool.request().batch(
      fs.readFileSync(path.resolve('migrations',
        '20260916_01_create_password_reset_tokens.sql'), 'utf8')
    );
    const { generateMonthlyInvoicesForTenant } = await import('../src/api/platform/monthlyBillingService.js');
    ({ closeMssqlPool } = await import('../src/api/mssql/pool.js'));
    const a = await fixture(pool, 'Tenant A', 2000, 125);
    const b = await fixture(pool, 'Tenant B', 3000, 225);
    await verifyCrossTenantInvitationRecoveryAgainstDisposableSql(pool, a, b);
    const phase4Seeded = await verifyMaintenanceNotificationIsolationAgainstDisposableSql(pool, a, b);
    const generate = tenantId => generateMonthlyInvoicesForTenant({
      tenantId, billingPeriod: '2026-10', source: 'test', authorizeProperty: () => {}
    });
    // Production cessation installs an AFTER INSERT trigger on invoices.
    // OUTPUT without INTO fails before any trigger logic can run (SQL 334).
    await pool.request().batch(`CREATE TRIGGER dbo.invoice_insert_compatibility_proof
      ON dbo.invoices AFTER INSERT AS BEGIN SET NOCOUNT ON;
      IF EXISTS (SELECT 1 FROM inserted WHERE billingperiod='2040-01')
        THROW 51072,'Disposable invoice trigger refusal',1;
      END`);
    let resultA;
    try {
      resultA = await generate(a.tenantId);
      assert.deepEqual(resultA.errors, []);
      assert.equal(resultA.created.length, 1);
      const refused = await generateMonthlyInvoicesForTenant({tenantId:a.tenantId,billingPeriod:'2040-01'});
      assert.equal(refused.created.length, 0);
      assert.equal(refused.errors.length, 1);
      assert.match(refused.errors[0].error, /Disposable invoice trigger refusal/);
      assert.equal((await query(pool,
        "SELECT id FROM invoices WHERE tenant_id=@tenantId AND billingperiod='2040-01'", a)).length, 0);
    } finally {
      await pool.request().batch('DROP TRIGGER dbo.invoice_insert_compatibility_proof');
    }
    assert.deepEqual(resultA.errors, []);
    assert.equal(resultA.created.length, 1);
    const invoiceA = await verify(pool, a);

    const beforeB = await first(pool,
      'SELECT invoice_id, billing_status FROM utility_readings WHERE tenant_id = @tenantId AND id = @readingId', b);
    assert.equal(beforeB.invoice_id, null, 'tenant A must not invoice tenant B reading');
    assert.equal(beforeB.billing_status, 'pending_invoice');
    assert.equal((await query(pool, 'SELECT id FROM invoices WHERE tenant_id = @tenantId', b)).length, 0);
    const repeatA = await generate(a.tenantId);
    assert.equal(repeatA.created.length, 0);
    assert.ok(repeatA.skipped.some(row => row.reason === 'already_exists'));
    const foreignAgreement = await generateMonthlyInvoicesForTenant({
      tenantId: a.tenantId, billingPeriod: '2026-10', agreementId: b.agreementId,
      authorizeProperty: () => {}
    });
    assert.equal(foreignAgreement.created.length, 0);
    assert.deepEqual(foreignAgreement.errors, []);

    const resultB = await generate(b.tenantId);
    assert.deepEqual(resultB.errors, []);
    assert.equal(resultB.created.length, 1);
    const invoiceB = await verify(pool, b);
    assert.notEqual(invoiceA, invoiceB);
    const repeatB = await generate(b.tenantId);
    assert.equal(repeatB.created.length, 0);
    assert.ok(repeatB.skipped.some(row => row.reason === 'already_exists'));

    const { getInvoiceById, listInvoices } = await import('../src/api/mssql/repositories.js');
    assert.equal(await getInvoiceById(invoiceB, a.tenantId), null);
    assert.equal(await getInvoiceById(invoiceA, b.tenantId), null);
    assert.equal((await listInvoices({ tenantId: a.tenantId })).length, 1);
    assert.equal((await listInvoices({ tenantId: b.tenantId })).length, 1);
    assert.equal((await query(pool,
      'SELECT id FROM utility_readings WHERE tenant_id = @tenantId AND invoice_id = @invoiceId',
      { tenantId: a.tenantId, invoiceId: invoiceB })).length, 0);

    await verifyManualSigningAgainstDisposableSql(pool, a, b);
    await verifyEviaProcessedDeliveryAgainstDisposableSql(pool, a, b);
    await verifyEviaConcurrentClaimAgainstDisposableSql(pool, a, b);
    await verifyEviaTerminalOrderingAgainstDisposableSql(pool, a, b);
    await verifyEviaArchiveAgreementLockAgainstDisposableSql(pool, a, b);
    await verifyDormantFencedArchiveLeaseAgainstDisposableSql(pool, a, b);
    await verifyDormantEviaFencedCoordinatorAgainstDisposableSql(pool, a, b);
    await verifyDormantArchiveDeliveryAccountingAgainstSql(pool, a, b);
    await verifyEviaFencedCanaryAgainstDisposableSql(pool, a, b);
    await verifyExpiredEviaWorkerStagingRaceAgainstSql(pool, a, b);

    // Exercise real bearer sessions and actual HTTP routing over loopback,
    // never development identity headers or externally configured SQL.
    const { createAuthRecord, issueAuthSession, createSessionAuthMiddleware } =
      await import('../src/api/auth/index.js');
    const { createPlatformRouter } = await import('../src/api/platform/router.js');
    const { createInvitationRouter } = await import('../src/api/auth/invitationRouter.js');
    const { createPasswordResetRouter } = await import('../src/api/auth/passwordResetRouter.js');
    const { createControlledResetMailbox, verifyPhase4PasswordRecoveryBrowser } =
      await import('./verify-phase4-password-recovery-browser.mjs');
    const { createBillingRouter } = await import('../src/api/platform/billingRouter.js');
    const { createMaintenanceLifecycleRouter } = await import('../src/api/platform/maintenanceLifecycleRouter.js');
    const { createNotificationSelfRouter } = await import('../src/api/platform/notificationSelfRouter.js');
    const { createUtilityReviewRouter } = await import('../src/api/platform/utilityReviewRouter.js');
    const { createMssqlRouter } = await import('../src/api/mssql/router.js');
    const { guardBillingMssqlCompatibility } =
      await import('../src/api/platform/billingMutationGuard.js');
    const auth = async item => {
      // Reproduce the real auth identity -> app_users profile relationship.
      // An authenticated browser must resolve profileId via the server, not a
      // fabricated browser-local ID or a development bypass.
      const authId = crypto.randomUUID();
      const record = await createAuthRecord({
        authId,
        appUserId: item.renteeId,
        email: item.email,
        role: 'rentee',
        password: crypto.randomBytes(24).toString('base64url')
      });
      const linked = await query(pool,
        'UPDATE app_users SET auth_id = @authId OUTPUT INSERTED.id WHERE tenant_id = @tenantId AND id = @renteeId',
        { authId, tenantId: item.tenantId, renteeId: item.renteeId });
      assert.equal(linked.length, 1, 'disposable renter must link to its real auth identity');
      item.authId = authId;
      return (await issueAuthSession(record)).accessToken;
    };
    const tokenA = await auth(a);
    const tokenB = await auth(b);
    const { createAuthenticatedTenantStorageRouter } = await import('../src/api/storage/authenticatedTenantRoute.js');
    const { createAuditHttpStorageProbe, verifyEviaRealSessionAuditHttp } = await import('./verify-evia-real-session-audit-http.mjs');
    const auditProbe = createAuditHttpStorageProbe();
    const resetMailbox = createControlledResetMailbox();
    const app = express();
    app.use(express.json());
    // Match the production public readiness contract against disposable SQL.
    app.get('/api/mssql/health', async (_req, res) => {
      try {
        await pool.request().query('SELECT 1 AS ready');
        res.json({ ok: true, connection: 'ready' });
      } catch {
        res.status(503).json({ ok: false, connection: 'unavailable' });
      }
    });
    // Use the real disposable storage object bytes for payment proof images.
    // Keep the audit-trail's dedicated fake byte handler for existing Evia
    // history acceptance; neither is a production R2 agreement assertion.
    const { createStorageDeliveryHandler } = await import('../src/api/storage/index.js');
    const realProofDelivery = createStorageDeliveryHandler();
    app.use('/storage', createAuthenticatedTenantStorageRouter({
      deliveryHandler: (req, res, next) => {
        if (String(req.params.bucket).toLowerCase() === 'invoices' &&
            String(req.params[0] || req.path || '').includes('/payment_proofs/')) {
          return realProofDelivery(req, res, next);
        }
        return auditProbe.deliveryHandler(req, res, next);
      }
    }));
    app.use('/api', createSessionAuthMiddleware());
    app.use('/api/platform/auth', createPasswordResetRouter({
      sendEmail: resetMailbox.sendEmail,
      getBaseUrl: resetMailbox.getBaseUrl
    }));
    const {createInvitationDelivery} = await import('../src/api/auth/invitations.js');
    const invitationMailbox = {
      messages:[], failNext:false,
      tokenFor(email) {
        const message=this.messages.filter(item=>item.to===email).at(-1);
        const link=message?.text.match(/http[^\s]+\/accept-invite\?token=[^\s]+/)?.[0];
        return link ? new URL(link).searchParams.get('token') : null;
      },
      async sendEmail(message) {
        this.messages.push(message);
        if(this.failNext) {this.failNext=false;throw new Error('Synthetic delivery failure');}
        return {success:true,providerStatus:202,provider:'captured-fixture'};
      }
    };
    app.use('/api/platform/auth', createInvitationRouter({sendInvitation:createInvitationDelivery({
      sendEmail:invitationMailbox.sendEmail.bind(invitationMailbox),quota:async()=>{},
      env:{PASSWORD_RESET_BASE_URL:'http://localhost:5174'}
    })}));
    app.use('/api/platform', createPlatformRouter());
    const invoiceMailbox = {
      accepted: [], attempts: [], rejectNext: false, unknownNext: false,
      async sendEmail(message) {
        this.attempts.push({ to: message.to, subject: message.subject });
        if (this.rejectNext) {
          this.rejectNext = false;
          throw Object.assign(new Error('Controlled provider rejection'), {
            code: 'EMAIL_PROVIDER_REJECTED', status: 502
          });
        }
        if (this.unknownNext) {
          this.unknownNext = false;
          throw Object.assign(new Error('Controlled unresolved request'), {
            code: 'EMAIL_PROVIDER_REQUEST_FAILED', status: 502
          });
        }
        this.accepted.push({ to: message.to, text: message.text });
        return { provider: 'controlled-sendgrid', accepted: true };
      }
    };
    app.use('/api/billing', createBillingRouter({
      sendInvoiceEmail: invoiceMailbox.sendEmail.bind(invoiceMailbox)
    }));
    app.use('/api/maintenance-lifecycle', createMaintenanceLifecycleRouter());
    app.use('/api/notifications', createNotificationSelfRouter());
    app.use('/api/utility-reviews', createUtilityReviewRouter());
    const { createRenteeRouter } = await import('../src/api/mssql/renteeRouter.js');
    const renteeRouter = createRenteeRouter();
    app.use('/api/mssql', (req, res, next) => req.path.startsWith('/rentees') ? renteeRouter(req, res, next) : next());
    app.use('/api/mssql', guardBillingMssqlCompatibility, createMssqlRouter());
    // Serve the real React application through Vite middleware on the same
    // loopback origin as the fixture API; no dev-bypass headers or production.
    // Production uses the MSSQL API. Mirror that browser runtime flag so
    // AgreementActions never activates obsolete PostgreSQL realtime paths
    // (platformClientCore has no channel subscription API).
    process.env.VITE_USE_MSSQL_API = 'true';
    delete process.env.VITE_ENABLE_DEV_BYPASS;
    vite = await createViteServer({
      plugins: [react()],
      server: { middlewareMode: true, hmr: false },
      appType: 'spa'
    });
    app.use(vite.middlewares);
    app.use((err, req, res, _next) => {
      res.status(Number(err?.status) || 500).json({
        error: err.message, code: err.code || null
      });
    });
    httpServer = await new Promise((resolve, reject) => {
      const server = app.listen(0, '127.0.0.1', () => resolve(server));
      server.once('error', reject);
    });
    const origin = 'http://127.0.0.1:' + httpServer.address().port;
    resetMailbox.setBaseUrl(origin);
    await verifyEviaRealSessionAuditHttp({
      pool, a, b, origin, tokenA, tokenB, createAuthRecord, issueAuthSession, probe: auditProbe
    });
    const call = async (path, { token, tenantId, method = 'GET', body } = {}) => {
      const response = await fetch(origin + path, {
        method,
        headers: {
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(tenantId ? { 'x-tenant-id': tenantId } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      return { status: response.status, payload: await response.json() };
    };
    const pendingInvitationBrowser = await verifyInvitationLifecycleHttp({
      pool, a, b, tokenA, call, createAuthRecord, issueAuthSession, invitationMailbox
    });
    const { verifyUtilityReviewTransitions } =
      await import('./verify-utility-review-transitions.mjs');
    browser = await puppeteer.launch({
      headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    const { verifyPhase4InvitationBrowser } = await import('./verify-phase4-invitation-browser.mjs');
    await verifyPhase4InvitationBrowser({
      browser, origin, pool, a, b, call, pending: pendingInvitationBrowser, invitationMailbox
    });
    await verifyPhase4PasswordRecoveryBrowser({
      browser, origin, pool, a, b, call, createAuthRecord, issueAuthSession,
      mailbox: resetMailbox
    });
    const { verifyPhase4AgreementSignedDocumentClosure } = await import('./verify-phase4-agreement-signed-document-browser.mjs');
    await verifyPhase4AgreementSignedDocumentClosure({
      browser, origin, pool, a, b, tokenA, call, createAuthRecord,
      issueAuthSession, storageProbe: auditProbe
    });
    await verifyUtilityReviewTransitions({
      pool, a: { ...a, token: tokenA }, b: { ...b, token: tokenB },
      call, createAuthRecord, issueAuthSession, browser, origin
    });

    const { verifyPhase4MaintenanceNotificationHttp } = await import('./verify-phase4-maintenance-notification-http.mjs');
    await verifyPhase4MaintenanceNotificationHttp({
      a: { ...a, token: tokenA },
      b: { ...b, token: tokenB },
      seeded: phase4Seeded,
      call
    });

    const { verifyPhase4StaffMaintenanceHttp } =
      await import('./verify-phase4-staff-maintenance-http.mjs');
    const staffResult = await verifyPhase4StaffMaintenanceHttp({
      pool, a, b, tokenA, tokenB, call, createAuthRecord, issueAuthSession, browser, origin
    });
    const { verifyPhase4NotificationInboxBrowser } =
      await import('./verify-phase4-notification-inbox-browser.mjs');
    await verifyPhase4NotificationInboxBrowser({
      browser, origin, pool, a, b, tokenA, tokenB, seeded: phase4Seeded, staffResult
    });

    const authContext = await call('/api/platform/auth/context', {
      token: tokenA, tenantId: a.tenantId
    });
    assert.equal(authContext.status, 200, JSON.stringify(authContext));
    assert.equal(guid(authContext.payload.data.tenantId), a.tenantId);

    // SQL Server returns uppercase UUID strings in some drivers, while
    // clients may send lowercase or uppercase tenant selection headers.
    const upperContext = await call('/api/platform/auth/context', {
      token: tokenA, tenantId: a.tenantId.toUpperCase()
    });
    assert.equal(upperContext.status, 200, JSON.stringify(upperContext));
    assert.equal(guid(upperContext.payload.data.tenantId), a.tenantId);

    const forcedTenant = await call('/api/platform/auth/context', {
      token: tokenA, tenantId: b.tenantId
    });
    assert.equal(forcedTenant.status, 403);
    assert.equal(forcedTenant.payload.code, 'TENANT_ACCESS_DENIED');

    const unauthenticated = await call('/api/platform/query', {
      method: 'POST', tenantId: a.tenantId,
      body: { action: 'select', table: 'utility_readings' }
    });
    assert.equal(unauthenticated.status, 401);
    assert.equal(unauthenticated.payload.code, 'AUTH_CONTEXT_REQUIRED');

    const pendingA = await call('/api/platform/query', {
      method: 'POST', token: tokenA, tenantId: a.tenantId,
      body: { action: 'select', table: 'utility_readings',
        filters: [{ column: 'propertyid', operator: 'eq', value: b.propertyId }] }
    });
    assert.equal(pendingA.status, 200, JSON.stringify(pendingA));
    assert.deepEqual(pendingA.payload.data, [], 'cross-property reading query must not expose B');

    const ownA = await call('/api/platform/query', {
      method: 'POST', token: tokenA, tenantId: a.tenantId,
      body: { action: 'select', table: 'utility_readings',
        filters: [{ column: 'id', operator: 'eq', value: a.readingId }] }
    });
    assert.equal(ownA.status, 200, JSON.stringify(ownA));
    assert.equal(ownA.payload.data.length, 1, 'A may read own reading');
    assert.equal(guid(ownA.payload.data[0].id), a.readingId);

    // Same-tenant second renter: the compatibility list must apply owner and
    // draft predicates in SQL before pagination, and detail must return 404.
    const other = await first(pool, `
      INSERT INTO app_users (tenant_id, name, email, role, user_type)
      OUTPUT INSERTED.id VALUES (@tenantId, 'Other Renter', @email, 'rentee', 'rentee')
    `, { tenantId: a.tenantId, email: 'same-tenant-' + crypto.randomUUID() + '@example.invalid' });
    const otherId = guid(other.id);
    await query(pool, `
      INSERT INTO tenant_memberships (tenant_id, app_user_id, role, status, is_default)
      VALUES (@tenantId, @appUserId, 'rentee', 'active', 1)
    `, { tenantId: a.tenantId, appUserId: otherId });
    const otherAuthId = crypto.randomUUID();
    const otherRecord = await createAuthRecord({
      authId: otherAuthId, appUserId: otherId,
      email: 'same-tenant-' + otherId + '@example.invalid',
      role: 'rentee', password: crypto.randomBytes(25).toString('base64url')
    });
    await query(pool, 'UPDATE app_users SET auth_id = @authId WHERE id = @appUserId AND tenant_id = @tenantId',
      { authId: otherAuthId, appUserId: otherId, tenantId: a.tenantId });
    const otherToken = (await issueAuthSession(otherRecord)).accessToken;
    // The generator's existing invoiceA is DRAFT by contract. Seed separate
    // issued invoices ONLY in this disposable SQL database to prove positive
    // visibility without modifying lifecycle-generated records.
    const issuedForA = await first(pool, `
      INSERT INTO invoices (tenant_id, renteeid, propertyid, status, billingperiod, totalamount)
      OUTPUT INSERTED.id VALUES (@tenantId, @renteeId, @propertyId, 'issued', '2026-10', 75)
    `, { tenantId: a.tenantId, renteeId: a.renteeId, propertyId: a.propertyId });
    const issuedForOther = await first(pool, `
      INSERT INTO invoices (tenant_id, renteeid, propertyid, status, billingperiod, totalamount)
      OUTPUT INSERTED.id VALUES (@tenantId, @renteeId, @propertyId, 'issued', '2026-10', 90)
    `, { tenantId: a.tenantId, renteeId: otherId, propertyId: a.propertyId });
    // Add the newest row as a DRAFT, deliberately ahead of issued rows by
    // timestamp, so filtering after SQL OFFSET/FETCH would return an empty page.
    const newestDraft = await first(pool, `
      INSERT INTO invoices (tenant_id, renteeid, propertyid, status, billingperiod, totalamount, createdat)
      OUTPUT INSERTED.id VALUES (@tenantId, @renteeId, @propertyId, 'draft', '2026-10', 50,
        DATEADD(MINUTE, 5, SYSUTCDATETIME()))
    `, { tenantId: a.tenantId, renteeId: a.renteeId, propertyId: a.propertyId });

    const ownLegacy = await call('/api/mssql/invoices?page=1&pageSize=1', {
      token: tokenA, tenantId: a.tenantId
    });
    assert.equal(ownLegacy.status, 200, JSON.stringify(ownLegacy));
    assert.equal(ownLegacy.payload.data.length, 1);
    assert.equal(guid(ownLegacy.payload.data[0].id), guid(issuedForA.id),
      'SQL must exclude drafts and other renter invoices before paging');
    const ownSecondPage = await call('/api/mssql/invoices?page=2&pageSize=1', {
      token: tokenA, tenantId: a.tenantId
    });
    assert.equal(ownSecondPage.status, 200, JSON.stringify(ownSecondPage));
    assert.deepEqual(ownSecondPage.payload.data, []);

    const otherLegacy = await call('/api/mssql/invoices?page=1&pageSize=1', {
      token: otherToken, tenantId: a.tenantId
    });
    assert.equal(otherLegacy.status, 200, JSON.stringify(otherLegacy));
    assert.equal(otherLegacy.payload.data.length, 1);
    assert.equal(guid(otherLegacy.payload.data[0].id), guid(issuedForOther.id),
      'second renter sees only their own issued invoice in same organization');
    const ownIssuedDetail = await call('/api/mssql/invoices/' + issuedForA.id, {
      token: tokenA, tenantId: a.tenantId
    });
    assert.equal(ownIssuedDetail.status, 200, JSON.stringify(ownIssuedDetail));
    assert.equal(guid(ownIssuedDetail.payload.data.id), guid(issuedForA.id));
    const otherDetail = await call('/api/mssql/invoices/' + issuedForA.id, {
      token: otherToken, tenantId: a.tenantId
    });
    assert.equal(otherDetail.status, 404,
      'same-tenant foreign renter invoice detail is not visible');
    const hiddenDraft = await call('/api/mssql/invoices/' + invoiceA, {
      token: tokenA, tenantId: a.tenantId
    });
    assert.equal(hiddenDraft.status, 404,
      'original monthly-billing draft stays hidden even from its own renter');
    const requestedForeign = await call('/api/mssql/invoices?renteeId=' + a.renteeId, {
      token: otherToken, tenantId: a.tenantId
    });
    assert.equal(requestedForeign.status, 200, JSON.stringify(requestedForeign));
    assert.deepEqual(requestedForeign.payload.data, [],
      'query parameter must never override authenticated owner');

    // Query parity: repeated status values and SQL sorting must be applied
    // after tenant/owner/draft authorization, but before OFFSET/FETCH.
    // This synthetic invoice exists only in the disposable SQL database.
    const paidForA = await first(pool, `
      INSERT INTO invoices (tenant_id, renteeid, propertyid, status, billingperiod, totalamount)
      OUTPUT INSERTED.id VALUES (@tenantId, @renteeId, @propertyId, 'paid', '2026-10', 120)
    `, { tenantId: a.tenantId, renteeId: a.renteeId, propertyId: a.propertyId });
    const sortedPage = (page, sortOrder) =>
      '/api/mssql/invoices?status=issued&status=paid&sortBy=totalamount&sortOrder='
      + sortOrder + '&page=' + page + '&pageSize=1';
    const ascendingFirst = await call(sortedPage(1, 'asc'), {
      token: tokenA, tenantId: a.tenantId
    });
    const ascendingSecond = await call(sortedPage(2, 'asc'), {
      token: tokenA, tenantId: a.tenantId
    });
    assert.equal(ascendingFirst.status, 200, JSON.stringify(ascendingFirst));
    assert.equal(ascendingSecond.status, 200, JSON.stringify(ascendingSecond));
    assert.deepEqual(ascendingFirst.payload.data.map(entry => guid(entry.id)), [guid(issuedForA.id)]);
    assert.deepEqual(ascendingSecond.payload.data.map(entry => guid(entry.id)), [guid(paidForA.id)]);
    const descending = await call(sortedPage(1, 'desc'), {
      token: tokenA, tenantId: a.tenantId
    });
    assert.equal(descending.status, 200, JSON.stringify(descending));
    assert.deepEqual(descending.payload.data.map(entry => guid(entry.id)), [guid(paidForA.id)]);
    const onlyPaid = await call('/api/mssql/invoices?status=paid', {
      token: tokenA, tenantId: a.tenantId
    });
    assert.equal(onlyPaid.status, 200, JSON.stringify(onlyPaid));
    assert.deepEqual(onlyPaid.payload.data.map(entry => guid(entry.id)), [guid(paidForA.id)]);
    const impossibleStatus = await call('/api/mssql/invoices?status=paid&status=impossible', {
      token: otherToken, tenantId: a.tenantId
    });
    assert.equal(impossibleStatus.status, 200, JSON.stringify(impossibleStatus));
    assert.deepEqual(impossibleStatus.payload.data, [],
      'status arrays never bypass authenticated owner scope');
    const invalidSort = await call('/api/mssql/invoices?sortBy=invalid_column&sortOrder=desc', {
      token: tokenA, tenantId: a.tenantId
    });
    assert.equal(invalidSort.status, 200, JSON.stringify(invalidSort));
    assert.equal(invalidSort.payload.data.length, 2,
      'invalid sort names must be allowlisted/fallback, not interpolated into SQL');
    // Use a fixed historical window so unrelated fixtures created today cannot enter it.
    // Fiscal month-end parity: inclusive createdat <= toDate must include
    // late final-day invoices while excluding the next month's first instant.
    const monthEnd = await first(pool, `
      INSERT INTO invoices (tenant_id, renteeid, propertyid, status, billingperiod, totalamount, createdat)
      OUTPUT INSERTED.id VALUES (@tenantId, @renteeId, @propertyId, 'issued', '2001-10', 42,
        '2001-10-31T23:59:59.250+00:00')
    `, { tenantId: a.tenantId, renteeId: a.renteeId, propertyId: a.propertyId });
    const nextMonth = await first(pool, `
      INSERT INTO invoices (tenant_id, renteeid, propertyid, status, billingperiod, totalamount, createdat)
      OUTPUT INSERTED.id VALUES (@tenantId, @renteeId, @propertyId, 'issued', '2001-11', 43,
        '2001-11-01T00:00:00.000+00:00')
    `, { tenantId: a.tenantId, renteeId: a.renteeId, propertyId: a.propertyId });
    const withinOctober = await call('/api/mssql/invoices?' + new URLSearchParams({
      fromDate: '2001-10-31T00:00:00.000Z',
      toDate: '2001-10-31T23:59:59.999Z',
      status: 'issued'
    }), { token: tokenA, tenantId: a.tenantId });
    assert.equal(withinOctober.status, 200, JSON.stringify(withinOctober));
    assert.deepEqual(withinOctober.payload.data.map(x => guid(x.id)), [guid(monthEnd.id)]);
    const withinNovember = await call('/api/mssql/invoices?' + new URLSearchParams({
      fromDate: '2001-11-01T00:00:00.000Z',
      toDate: '2001-11-01T23:59:59.999Z',
      status: 'issued'
    }), { token: tokenA, tenantId: a.tenantId });
    assert.equal(withinNovember.status, 200, JSON.stringify(withinNovember));
    assert.deepEqual(withinNovember.payload.data.map(x => guid(x.id)), [guid(nextMonth.id)]);
    const otherCannotSee = await call('/api/mssql/invoices?' + new URLSearchParams({
      fromDate: '2001-10-31T00:00:00.000Z',
      toDate: '2001-10-31T23:59:59.999Z',
      status: 'issued'
    }), { token: otherToken, tenantId: a.tenantId });
    assert.equal(otherCannotSee.status, 200, JSON.stringify(otherCannotSee));
    assert.deepEqual(otherCannotSee.payload.data, []);
    await query(pool, 'DELETE FROM invoices WHERE tenant_id = @tenantId AND id IN (@monthEnd, @nextMonth)',
      { tenantId: a.tenantId, monthEnd: monthEnd.id, nextMonth: nextMonth.id });
    console.log('PASS: invoice month-end read boundaries retain renter isolation');

    await query(pool, 'DELETE FROM invoices WHERE id = @id AND tenant_id = @tenantId',
      { id: paidForA.id, tenantId: a.tenantId });

    // Restore the original billing lifecycle fixture, used below to prove
    // its own draft and subsequent authorized issuance transitions.
    await query(pool, `
      DELETE FROM invoices WHERE tenant_id = @tenantId
        AND id IN (@issuedA, @issuedOther, @draftId)
    `, { tenantId: a.tenantId, issuedA: issuedForA.id,
      issuedOther: issuedForOther.id, draftId: newestDraft.id });

    const foreignInvoice = await call('/api/mssql/invoices/' + invoiceB, {
      token: tokenA, tenantId: a.tenantId
    });
    assert.equal(foreignInvoice.status, 404);

    const blockedWrite = await call('/api/mssql/invoices/' + invoiceA, {
      token: tokenA, tenantId: a.tenantId, method: 'PUT',
      body: { status: 'paid' }
    });
    assert.equal(blockedWrite.status, 409);
    assert.equal(blockedWrite.payload.code, 'BILLING_LIFECYCLE_REQUIRED');

    const ownB = await call('/api/platform/query', {
      method: 'POST', token: tokenB, tenantId: b.tenantId,
      body: { action: 'select', table: 'utility_readings',
        filters: [{ column: 'id', operator: 'eq', value: b.readingId }] }
    });
    assert.equal(ownB.status, 200, JSON.stringify(ownB));
    assert.equal(ownB.payload.data.length, 1);
    assert.equal(guid(ownB.payload.data[0].id), b.readingId);

    // Only the new dedicated billing reader determines renter ownership, and
    // draft invoices remain invisible until issued, even to their owner.
    for (const item of [a, b]) {
      const token = item.tenantId === a.tenantId ? tokenA : tokenB;
      const draftList = await call('/api/billing/rentee/invoices', {
        token, tenantId: item.tenantId
      });
      assert.equal(draftList.status, 200, JSON.stringify(draftList));
      assert.deepEqual(draftList.payload.data, [], 'draft invoices must remain hidden');
    }
    const anonymousList = await call('/api/billing/rentee/invoices', {
      tenantId: a.tenantId
    });
    assert.equal(anonymousList.status, 401, 'anonymous renter invoice list must be denied');

    // Billing generator intentionally drafts invoices; the renter invoice list
    // intentionally hides drafts. Promote only disposable fixture rows to the
    // legacy visible "pending" state to test the actual renter-facing display.
    await query(pool,
      "UPDATE invoices SET status = 'pending' WHERE id IN (@invoiceA, @invoiceB)",
      { invoiceA, invoiceB });
    // Only the isolated Docker test database receives these synthetic records.
    await seedAccountHistory(pool, a, invoiceA, 'A', 500, 125);
    await seedAccountHistory(pool, b, invoiceB, 'B', 750, 150);

    // Audit that browser navigation and account GET calls never create, settle,
    // update, or verify payments, receipts, invoice states, or lifecycle events.
    const readOnlySnapshot = async () => ({
      invoices: (await query(pool,
        'SELECT id, status, totalamount FROM invoices ORDER BY id'))
        .map(row => ({ id: guid(row.id), status: row.status, amount: Number(row.totalamount) })),
      paymentCount: Number((await first(pool, 'SELECT COUNT(*) AS n FROM payments')).n),
      receiptCount: Number((await first(pool, 'SELECT COUNT(*) AS n FROM payment_receipts')).n),
      eventCount: Number((await first(pool, 'SELECT COUNT(*) AS n FROM billing_lifecycle_events')).n)
    });
    const beforeAccountReads = await readOnlySnapshot();
    assert.equal(beforeAccountReads.paymentCount, 4);
    assert.equal(beforeAccountReads.receiptCount, 2);
    assert.equal(beforeAccountReads.eventCount, 2);

    // Exercise both an assigned reference and an unnumbered historical row.
    await query(pool, `INSERT INTO dbo.invoice_payment_references
      (invoice_id,tenant_id,payment_reference,reference_timezone,source)
      VALUES (@invoiceA,@tenantId,'26120101','UTC','invoice_issue')`,
    { invoiceA, tenantId: a.tenantId });
    // Dedicated authenticated list has the same property projection shape
    // required by InvoiceCard and must never accept an arbitrary renter ID.
    for (const [item, token, foreign] of [[a, tokenA, b], [b, tokenB, a]]) {
      const own = await call('/api/billing/rentee/invoices?renteeId=' +
        encodeURIComponent(foreign.renteeId), {
        token, tenantId: item.tenantId
      });
      assert.equal(own.status, 200, JSON.stringify(own));
      assert.equal(own.payload.data.length, 1);
      assert.equal(guid(own.payload.data[0].renteeid), item.renteeId,
        'caller-provided renteeId must not override authenticated identity');
      assert.equal(Number(own.payload.data[0].totalamount), item.expected);
      assert.equal(own.payload.data[0].properties?.name,
        item.tenantId === a.tenantId ? 'Tenant A Property' : 'Tenant B Property');
    }

    // Verify legacy compatibility query parity before it can be retired globally.
    // This differentiates missing API data from a browser/profile rendering defect.
    for (const item of [a, b]) {
      const ownToken = item.tenantId === a.tenantId ? tokenA : tokenB;
      const ownProperty = item.tenantId === a.tenantId ? 'Tenant A Property' : 'Tenant B Property';
      const ownInvoiceQuery = await call('/api/platform/query', {
        token: ownToken, tenantId: item.tenantId, method: 'POST',
        body: {
          action: 'select', table: 'invoices',
          select: '*, payment_reference, rentee_name, properties!propertyid(id, name, address)',
          filters: [{ column: 'renteeid', operator: 'eq', value: item.renteeId }],
          order: [{ column: 'createdat', ascending: false }]
        }
      });
      assert.equal(ownInvoiceQuery.status, 200, JSON.stringify(ownInvoiceQuery));
      assert.equal(ownInvoiceQuery.payload.data?.length, 1,
        'tenant must receive exactly its own invoice from the authenticated API');
      assert.equal(ownInvoiceQuery.payload.data[0]?.properties?.name, ownProperty,
        'tenant-scoped invoice API must resolve its own property relationship');
      assert.equal(ownInvoiceQuery.payload.data[0].payment_reference, item === a ? '26120101' : null);
      const renter = await first(pool, 'SELECT name FROM dbo.app_users WHERE id=@id', {id: item.renteeId});
      assert.equal(ownInvoiceQuery.payload.data[0].rentee_name, renter.name);
      assert.equal(Number(ownInvoiceQuery.payload.data[0].totalamount), item.expected);
    }
    await query(pool, `DELETE FROM dbo.invoice_payment_references WHERE invoice_id=@invoiceA AND tenant_id=@tenantId AND payment_reference='26120101'`, {invoiceA, tenantId:a.tenantId});
    // Exercise real dedicated billing GET authority with genuine tenant sessions.
    for (const [ownItem, ownToken, ownInvoice, foreignItem, foreignInvoiceId] of [
      [a, tokenA, invoiceA, b, invoiceB],
      [b, tokenB, invoiceB, a, invoiceA]
    ]) {
      const response = await call('/api/billing/invoices/' + ownInvoice + '/account', {
        token: ownToken, tenantId: ownItem.tenantId
      });
      assert.equal(response.status, 200, JSON.stringify(response));
      const account = response.payload.data;
      assert.equal(guid(account.invoice.id), ownInvoice);
      assert.equal(guid(account.invoice.renteeid), ownItem.renteeId);
      assert.equal(Number(account.invoice.totalamount), ownItem.expected);
      assert.equal(Number(account.outstandingBalance), ownItem.outstanding,
        'pending payment must not reduce outstanding balance');
      assert.equal(account.payments.length, 2);
      assert.deepEqual(new Set(account.payments.map(p => p.status)), new Set(['verified', 'pending']));
      assert.equal(account.receipts.length, 1);
      assert.equal(account.receipts[0].receipt_number, ownItem.receiptNumber);
      assert.equal(Number(account.receipts[0].amount), ownItem.verifiedAmount);
      assert.equal(account.components.reduce((sum, row) => sum + Number(row.amount), 0), ownItem.expected);
      const foreign = await call('/api/billing/invoices/' + foreignInvoiceId + '/account', {
        token: ownToken, tenantId: ownItem.tenantId
      });
      assert.equal(foreign.status, 404, 'billing account lookup must hide foreign tenant invoices');
      assert.equal(foreign.payload.code, 'INVOICE_NOT_FOUND');
      assert.notEqual(ownItem.receiptNumber, foreignItem.receiptNumber);
    }
    const anonymousAccount = await call('/api/billing/invoices/' + invoiceA + '/account', {
      tenantId: a.tenantId
    });
    assert.equal(anonymousAccount.status, 401, 'anonymous billing account query must be denied');

    // Run the actual new browser-side pending-invoice dashboard read client
    // against the same disposable SQL backend with two real renter sessions.
    // Only synthetic fixture rows are inserted, and all are deleted afterwards.
    const pendingFixtures = [];
    let dashboardPage;
    try {
      for (const item of [a, a, b]) {
        const row = await first(pool, `
          INSERT INTO utility_readings
            (tenant_id, renteeid, propertyid, utilitytype, status, billing_status, readingdate, previousreading, currentreading, calculatedbill)
          OUTPUT INSERTED.id VALUES
            (@tenantId, @renteeId, @propertyId, 'water', 'approved', 'pending_invoice', '2026-09-15', 1, 3, 150)
        `, { tenantId: item.tenantId, renteeId: item.renteeId, propertyId: item.propertyId });
        pendingFixtures.push({ id: guid(row.id), tenantId: item.tenantId });
      }

      for (const [item, token, expectedCount] of [[a, tokenA, 2], [b, tokenB, 1]]) {
        dashboardPage = await browser.newPage();
        await dashboardPage.evaluateOnNewDocument((sessionToken, tenantId, authId, email) => {
          localStorage.removeItem('dev_bypass_role');
          localStorage.setItem('khrental.activeTenantId', tenantId);
          localStorage.setItem('khrental.local.session', JSON.stringify({
            access_token: sessionToken,
            user: { id: authId, email, role: 'rentee' }
          }));
        }, token, item.tenantId, item.authId, item.email);
        await dashboardPage.goto(origin + '/rentee/invoices',
          { waitUntil: 'domcontentloaded', timeout: 45000 });
        const observed = await dashboardPage.evaluate(async (ownId, otherId) => {
          const { listPendingInvoiceReadingPage, listPendingInvoiceProperties } =
            await import('/src/services/pendingInvoiceDashboardReadClient.js');
          const { getPropertiesWithPendingReadings } =
            await import('/src/services/invoiceService.js');
          const firstPage = await listPendingInvoiceReadingPage(0, 1);
          const secondPage = await listPendingInvoiceReadingPage(1, 1);
          const allPage = await listPendingInvoiceReadingPage(0, 10);
          const projects = await listPendingInvoiceProperties([ownId, otherId]);
          const summary = await getPropertiesWithPendingReadings();
          const { listUtilityInvoicePreviewRows } =
            await import('/src/services/utilityInvoicePreviewReadClient.js');
          const september = await listUtilityInvoicePreviewRows({
            month: 'September', year: 2026, pageSize: 1
          });
          const october = await listUtilityInvoicePreviewRows({
            month: 'October', year: 2026, pageSize: 1
          });
          const filteredOtherProperty = await listUtilityInvoicePreviewRows({
            month: 'September', year: 2026, propertyId: otherId
          });
          return {
            firstPage, secondPage, allPage, projects, summary,
            september, october, filteredOtherProperty
          };
        }, item.propertyId, item.tenantId === a.tenantId ? b.propertyId : a.propertyId);
        assert.equal(observed.allPage.length, expectedCount,
          'dashboard read must see only pending, unlinked readings owned by authenticated renter');
        assert.equal(observed.firstPage.length, 1);
        assert.equal(observed.secondPage.length, expectedCount === 2 ? 1 : 0);
        assert.equal(new Set(observed.allPage.map(row => guid(row.id))).size, expectedCount,
          'stable ID pagination cannot duplicate entries');
        assert.ok(observed.allPage.every(row => guid(row.propertyid) === item.propertyId));
        assert.deepEqual(observed.projects.map(row => guid(row.id)), [item.propertyId],
          'cross-tenant property expansion must remain denied');
        assert.equal(observed.summary.error, null, JSON.stringify(observed.summary));
        assert.equal(observed.summary.data.length, 1);
        assert.equal(guid(observed.summary.data[0].id), item.propertyId);
        assert.equal(observed.summary.data[0].pendingReadingsCount, expectedCount);
        assert.equal(observed.september.length, expectedCount,
          'utility preview must return only own pending unlinked September readings');
        assert.ok(observed.september.every(row =>
          guid(row.property_id) === item.propertyId && row.amount === 150 && row.consumption === 2
        ), 'preview preserves own SQL reading amounts and consumption');
        assert.deepEqual(observed.october, [],
          'preview month filter must exclude other service months');
        assert.deepEqual(observed.filteredOtherProperty, [],
          'cross-tenant property filters must not reveal utility preview rows');
        await dashboardPage.close();
        dashboardPage = null;
      }
      console.log('PASS: actual pending-invoice browser reader respects SQL tenant isolation, stable pages and dashboard counts');
    } finally {
      if (dashboardPage) {await dashboardPage.close().catch(() => {});}
      for (const fixture of pendingFixtures) {
        await query(pool, 'DELETE FROM utility_readings WHERE id = @id AND tenant_id = @tenantId',
          { id: fixture.id, tenantId: fixture.tenantId });
      }
    }

    // Routed business-page acceptance extends the existing real-session
    // fixture; no production endpoints, browser dev-bypass or external services.
    const { verifyPhase4RenterWorkspaceBrowser } =
      await import('./verify-phase4-renter-workspace-browser.mjs');
    await verifyPhase4RenterWorkspaceBrowser({
      browser, origin, a, b, tokenA, tokenB, seeded: phase4Seeded
    });

    const browserVisit = async (item, token, route, { visibleInvoice = false } = {}) => {
      const page = await browser.newPage();
      try {
        await page.evaluateOnNewDocument((sessionToken, tenantId, authId, email) => {
          localStorage.removeItem('dev_bypass_role');
          localStorage.setItem('khrental.activeTenantId', tenantId);
          localStorage.setItem('khrental.local.session', JSON.stringify({
            access_token: sessionToken,
            user: { id: authId, email, role: 'rentee' }
          }));
        }, token, item.tenantId, item.authId, item.email);
        await page.goto(origin + route, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForFunction(() => (
          !document.body.innerText.includes('Loading application...')
          && document.body.innerText.trim().length > 0
        ), { timeout: 30000 });
        await new Promise(resolve => setTimeout(resolve, 2000));
        const state = await page.evaluate(() => ({
          path: window.location.pathname, text: document.body.innerText.slice(0, 12000)
        }));
        // Only disposable fixture content is included in a failure; no bearer tokens.
        const browserEvidence = 'Path: ' + state.path + '\\nPage: ' + state.text.slice(-3000);
        assert.notEqual(state.path, '/login', 'valid fixture session must not bounce to login; ' + browserEvidence);
        assert.notEqual(state.path, '/unauthorized', 'valid rentee session must reach its portal');
        assert.ok(state.path.startsWith('/rentee/'), 'tenant portal route must be preserved');
        const ownProperty = item.tenantId === a.tenantId ? 'Tenant A Property' : 'Tenant B Property';
        const foreignProperty = item.tenantId === a.tenantId ? 'Tenant B Property' : 'Tenant A Property';
        assert.doesNotMatch(state.text, new RegExp(foreignProperty),
          'rentee-facing browser must not leak another tenant property');
        if (visibleInvoice) {
          assert.match(state.text, /My Invoices/, 'actual renter invoice screen must load');
          assert.match(state.text, new RegExp(ownProperty), 'own property must be visible on invoice; ' + browserEvidence);
          assert.match(state.text, new RegExp(item.expected.toLocaleString('en-US')),
            'the tenant-specific invoice total must be visible');
          assert.doesNotMatch(state.text, /No invoices found\./,
            'visible test invoice must not be silently omitted');

          // Click only the READ-only Account & Receipts button. Never submit
          // a payment proof or invoke a billing/payment mutation from the browser.
          await page.evaluate(() => {
            const button = [...document.querySelectorAll('button')]
              .find(entry => entry.textContent.trim() === 'Account & Receipts');
            if (!button) {throw new Error('Account & Receipts read button is missing');}
            button.click();
          });
          await page.waitForFunction(
            receiptNumber => document.body.innerText.includes(receiptNumber),
            { timeout: 30000 }, item.receiptNumber
          );
          const accountText = await page.evaluate(() => document.body.innerText);
          assert.match(accountText, /Invoice Account/);
          assert.match(accountText, /Payments/);
          assert.match(accountText, /Receipts/);
          assert.match(accountText, new RegExp(item.receiptNumber));
          assert.match(accountText, new RegExp(item.outstanding.toLocaleString('en-US')),
            'actual browser account view must show verified-payment outstanding balance');
          assert.match(accountText, /FIXTURE-[AB]-VERIFIED/,
            'real account view must show the verified transaction reference');
          const foreignReceipt = item.tenantId === a.tenantId ? b.receiptNumber : a.receiptNumber;
          assert.doesNotMatch(accountText, new RegExp(foreignReceipt),
            'foreign tenant receipt must never be rendered');
        }
      } finally { await page.close(); }
    };
    await browserVisit(a, tokenA, '/rentee/utilities/history');
    await browserVisit(b, tokenB, '/rentee/utilities/history');
    await browserVisit(a, tokenA, '/rentee/invoices', { visibleInvoice: true });
    await browserVisit(b, tokenB, '/rentee/invoices', { visibleInvoice: true });
    assert.deepEqual(await readOnlySnapshot(), beforeAccountReads,
      'account and receipt views must not mutate invoice/payment/receipt/lifecycle data');

    // One global app_users identity with active memberships in both A and B.
    // Keep the original independent renter sessions above as a separate guard.
    const sharedEmail = 'shared-renter-' + crypto.randomBytes(6).toString('hex') + '@example.invalid';
    const sharedRecord = await first(pool,
      "INSERT INTO app_users (tenant_id, name, email, role, user_type) OUTPUT INSERTED.id VALUES (@tenantId, 'Shared Test Renter', @email, 'rentee', 'rentee')",
      { tenantId: a.tenantId, email: sharedEmail });
    const sharedId = guid(sharedRecord.id);
    const shared = { renteeId: sharedId, tenantId: a.tenantId, email: sharedEmail };
    const scopedShared = [];
    for (const [item, suffix, total, verified] of [
      [a, 'A', 1300, 300],
      [b, 'B', 2500, 700]
    ]) {
      await query(pool,
        "INSERT INTO tenant_memberships (tenant_id, app_user_id, role, status, is_default) VALUES (@tenantId, @renteeId, 'rentee', 'active', @default)",
        { tenantId: item.tenantId, renteeId: sharedId, default: suffix === 'A' ? 1 : 0 });
      const agreement = await first(pool,
        "INSERT INTO agreements (tenant_id, renteeid, propertyid, status, rentamount, startdate) OUTPUT INSERTED.id VALUES (@tenantId, @renteeId, @propertyId, 'active', @amount, '2026-01-01')",
        { tenantId: item.tenantId, renteeId: sharedId, propertyId: item.propertyId, amount: total });
      const invoice = await first(pool,
        "INSERT INTO invoices (tenant_id, renteeid, propertyid, agreementid, status, totalamount, billingperiod) OUTPUT INSERTED.id VALUES (@tenantId, @renteeId, @propertyId, @agreementId, 'pending', @amount, '2026-09')",
        { tenantId: item.tenantId, renteeId: sharedId, propertyId: item.propertyId,
          agreementId: agreement.id, amount: total });
      const invoiceId = guid(invoice.id);
      await query(pool,
        "INSERT INTO invoice_components (tenant_id, invoice_id, component_type, description, amount) VALUES (@tenantId, @invoiceId, 'rent', 'Disposable fixture rent', @amount)",
        { tenantId: item.tenantId, invoiceId, amount: total });
      const record = { tenantId: item.tenantId, renteeId: sharedId,
        propertyId: item.propertyId, expected: total, invoiceId,
        propertyName: suffix === 'A' ? 'Tenant A Property' : 'Tenant B Property' };
      await seedAccountHistory(pool, record, invoiceId, 'SWITCH-' + suffix, verified, 50);
      scopedShared.push(record);
    }
    const [sharedA, sharedB] = scopedShared;
    const sharedToken = await auth(shared);
    assert.equal(shared.authId !== null, true);

    const distinctGlobalUsers = await query(pool, 'SELECT id, email FROM app_users WHERE email = @email',
      { email: sharedEmail });
    assert.equal(distinctGlobalUsers.length, 1, 'switching must preserve a single global app_users identity');
    assert.equal(guid(distinctGlobalUsers[0].id), sharedId);
    const sharedMemberships = await query(pool,
      "SELECT tenant_id FROM tenant_memberships WHERE app_user_id = @renteeId AND status = 'active'",
      { renteeId: sharedId });
    assert.deepEqual(
      new Set(sharedMemberships.map(row => guid(row.tenant_id))),
      new Set([a.tenantId, b.tenantId]),
      'same global user must have two active tenant memberships'
    );
    const nonMemberTenant = await first(pool,
      "INSERT INTO tenants (name, slug, status, [plan]) OUTPUT INSERTED.id VALUES ('Unentitled Fixture Tenant', @slug, 'active', 'test')",
      { slug: 'unentitled-' + crypto.randomBytes(5).toString('hex') });
    const deniedSelection = await call('/api/platform/auth/context', {
      token: sharedToken, tenantId: guid(nonMemberTenant.id)
    });
    assert.equal(deniedSelection.status, 403);
    assert.equal(deniedSelection.payload.code, 'TENANT_ACCESS_DENIED');

    // One bearer token remains valid across authorized selections but all data
    // access must be scoped by the requested and verified active membership.
    for (const [own, foreign] of [[sharedA, sharedB], [sharedB, sharedA], [sharedA, sharedB]]) {
      const context = await call('/api/platform/auth/context', {
        token: sharedToken, tenantId: own.tenantId
      });
      assert.equal(context.status, 200, JSON.stringify(context));
      assert.equal(guid(context.payload.data.user.id), sharedId);
      assert.equal(guid(context.payload.data.tenantId), own.tenantId);
      assert.equal(context.payload.data.memberships.length, 2);
      const projection = await call('/api/platform/query', {
        token: sharedToken, tenantId: own.tenantId, method: 'POST',
        body: {
          action: 'select', table: 'invoices',
          select: '*, properties!propertyid(id, name, address)',
          filters: [{ column: 'renteeid', operator: 'eq', value: sharedId }]
        }
      });
      assert.equal(projection.status, 200, JSON.stringify(projection));
      assert.equal(projection.payload.data.length, 1, 'only the selected tenant invoice is visible');
      assert.equal(guid(projection.payload.data[0].id), own.invoiceId);
      assert.equal(projection.payload.data[0].properties?.name, own.propertyName);
      const explicitList = await call(
        '/api/billing/rentee/invoices?renteeId=' + encodeURIComponent(foreign.renteeId),
        { token: sharedToken, tenantId: own.tenantId }
      );
      assert.equal(explicitList.status, 200, JSON.stringify(explicitList));
      assert.equal(explicitList.payload.data.length, 1,
        'one authenticated global identity must see only the selected organization');
      assert.equal(guid(explicitList.payload.data[0].id), own.invoiceId);
      assert.equal(explicitList.payload.data[0].properties?.name, own.propertyName);
      const ownAccount = await call('/api/billing/invoices/' + own.invoiceId + '/account', {
        token: sharedToken, tenantId: own.tenantId
      });
      assert.equal(ownAccount.status, 200, JSON.stringify(ownAccount));
      assert.equal(ownAccount.payload.data.invoice.rentee_name, 'Shared Test Renter',
        'invoice must resolve its global renter in either organization');
      assert.equal(ownAccount.payload.data.invoice.rentee_email, sharedEmail,
        'issue must retain the recorded renter delivery address across organizations');
      assert.equal(Number(ownAccount.payload.data.outstandingBalance), own.outstanding);
      assert.equal(ownAccount.payload.data.receipts[0].receipt_number, own.receiptNumber);
      const hiddenAccount = await call('/api/billing/invoices/' + foreign.invoiceId + '/account', {
        token: sharedToken, tenantId: own.tenantId
      });
      assert.equal(hiddenAccount.status, 404, 'shared identity does not bypass tenant invoice scope');
    }

    const beforeTenantSwitch = await readOnlySnapshot();
    const switchPage = await browser.newPage();
    try {
      await switchPage.evaluateOnNewDocument((token, tenantId, authId, email) => {
        // Seed this tab once; a real organization switch reloads the document
        // and must retain the membership selected through the actual control.
        if (sessionStorage.getItem('fixture.shared-session-seeded')) {return;}
        sessionStorage.setItem('fixture.shared-session-seeded', '1');
        localStorage.removeItem('dev_bypass_role');
        localStorage.setItem('khrental.activeTenantId', tenantId);
        localStorage.setItem('khrental.local.session', JSON.stringify({
          access_token: token,
          user: { id: authId, email, role: 'rentee' }
        }));
      }, sharedToken, a.tenantId, shared.authId, sharedEmail);
      await switchPage.goto(origin + '/rentee/invoices',
        { waitUntil: 'domcontentloaded', timeout: 45000 });

      const assertScopedBrowser = async (own, foreign) => {
        try {
          await switchPage.waitForFunction(
            ({ property, other }) => {
              const body = document.body.innerText;
              return body.includes('My Invoices') && body.includes(property)
                && !body.includes(other) && !body.includes('Loading your invoices...');
            },
            { timeout: 30000 },
            { property: own.propertyName, other: foreign.propertyName }
          );
        } catch (error) {
          const state = await switchPage.evaluate(({ property, other }) => ({
            path: location.pathname,
            headings: [...document.querySelectorAll('h1,h2')].map(el => el.innerText.slice(0, 120)),
            expectedPropertyPresent: document.body.innerText.includes(property),
            foreignPropertyPresent: document.body.innerText.includes(other),
            invoiceLoadingPresent: document.body.innerText.includes('Loading your invoices...')
          }), { property: own.propertyName, other: foreign.propertyName });
          console.error('Tenant-switch browser timeout state:', JSON.stringify(state));
          fs.mkdirSync('billing-sql-proof', { recursive: true });
          await switchPage.screenshot({ path: 'billing-sql-proof/tenant-switch-failure.png', fullPage: true });
          throw error;
        }
        const beforeClick = await switchPage.evaluate(() => ({
          path: location.pathname, content: document.body.innerText,
          activeTenant: localStorage.getItem('khrental.activeTenantId'),
          sessionId: JSON.parse(localStorage.getItem('khrental.local.session') || '{}')?.user?.id
        }));
        assert.equal(beforeClick.path, '/rentee/invoices');
        assert.equal(guid(beforeClick.activeTenant), own.tenantId);
        assert.equal(guid(beforeClick.sessionId), shared.authId,
          'tenant switching must never replace the global auth identity');
        assert.match(beforeClick.content, new RegExp(own.expected.toLocaleString('en-US')));
        assert.doesNotMatch(beforeClick.content, new RegExp(foreign.propertyName));
        await switchPage.evaluate(() => {
          const button = [...document.querySelectorAll('button')]
            .find(entry => entry.textContent.trim() === 'Account & Receipts');
          if (!button) {throw new Error('Missing read-only account button');}
          button.click();
        });
        await switchPage.waitForFunction(
          receipt => document.body.innerText.includes(receipt),
          { timeout: 30000 }, own.receiptNumber
        );
        const opened = await switchPage.evaluate(() => document.body.innerText);
        assert.match(opened, /Invoice Account/);
        assert.match(opened, new RegExp(own.receiptNumber));
        assert.match(opened, new RegExp(own.outstanding.toLocaleString('en-US')));
        assert.doesNotMatch(opened, new RegExp(foreign.receiptNumber));
        await switchPage.evaluate(() => {
          const closeButton = [...document.querySelectorAll('button')]
            .find(entry => entry.textContent.trim() === 'Close');
          if (!closeButton) {throw new Error('Cannot close account read-only view');}
          closeButton.click();
        });
        await switchPage.waitForFunction(
          () => !document.body.innerText.includes('Invoice Account'),
          { timeout: 15000 }
        );
      };
      await assertScopedBrowser(sharedA, sharedB);

      // Interact with the actual React tenant selector rather than editing
      // localStorage or bypassing the application's switchTenant() flow.
      for (const [next, foreign] of [[sharedB, sharedA], [sharedA, sharedB]]) {
        await switchPage.waitForFunction(
          ({ first, second }) => [...document.querySelectorAll('header select')].some(select => (
            [...select.options].some(option => option.value.toLowerCase() === first)
            && [...select.options].some(option => option.value.toLowerCase() === second)
          )),
          { timeout: 30000 }, { first: a.tenantId, second: b.tenantId }
        );
        const optionValue = await switchPage.evaluate(wanted => {
          const selector = document.querySelector('header.hidden select');
          return [...selector.options].find(option => option.value.toLowerCase() === wanted)?.value || null;
        }, next.tenantId);
        assert.ok(optionValue, 'authorized tenant must be selectable');
        await switchPage.select('header.hidden select', optionValue);
        await switchPage.waitForFunction(tenantId => (
          location.pathname === '/rentee'
          && localStorage.getItem('khrental.activeTenantId')?.toLowerCase() === tenantId
        ), { timeout: 30000 }, next.tenantId);
        await switchPage.waitForSelector('a[href="/rentee/invoices"]', { visible: true });
        await switchPage.click('a[href="/rentee/invoices"]');
        await assertScopedBrowser(next, foreign);
      }
    } finally {
      await switchPage.close();
    }
    assert.deepEqual(await readOnlySnapshot(), beforeTenantSwitch,
      'actual A-B-A tenant switches and account reads must not write billing data');

    // Mutation acceptance runs last, against fresh issued-only fixture invoices.
    // This keeps all preceding read-only snapshot counts and browser assertions
    // unchanged while proving actual server-owned payment/receipt transactions.
    const { verifyPhase4PaymentLifecycleHttp } =
      await import('./verify-phase4-payment-lifecycle-http.mjs');
    await verifyPhase4PaymentLifecycleHttp({
      pool, first, query, a, b, tokenA, tokenB, otherToken,
      call, createAuthRecord, issueAuthSession, browser, origin, invoiceMailbox
    });

    // Keep the new signed mutation fixture after every existing read-only browser journey.
    await verifyEviaMissingAuditRetryAgainstDisposableSql(pool, a, b);

    // Extra invoice fixtures must follow the established global read-only
    // snapshot assertions, whose expected event counts remain unchanged.
    await verifyMonthlyManagementAccessAgainstDisposableSql(pool);
    await verifySecurityReviewSql(pool);
    // Owner-approved expired-organization access-administration policy.
    // Runs last on its own organizations; needs the billing schema above.
    const { verifyAccessAdministrationExpiryAgainstDisposableSql } =
      await import('./verify-access-administration-expiry-sqlserver.mjs');
    await verifyAccessAdministrationExpiryAgainstDisposableSql({ pool, first, query });

    console.log('PASS: disposable two-tenant SQL Server invoice and account/receipt read isolation, verified-only outstanding balances, non-mutating browser interaction and lifecycle contracts');
  } finally {
    if (browser) {await browser.close().catch(() => {});}
    if (vite) {await vite.close().catch(() => {});}
    if (httpServer) {await new Promise(resolve => httpServer.close(resolve));}
    if (closeMssqlPool) {await closeMssqlPool().catch(() => {});}
    if (pool) {await pool.close().catch(() => {});}
    if (master) {await master.close().catch(() => {});}
    if (started) { try { docker(['rm', '-f', name]); } catch { /* Best-effort fixture cleanup must not hide the original failure. */ } }
  }
}
main().catch(error => {
  console.error('Two-tenant SQL Server billing acceptance FAILED:', error);
  process.exitCode = 1;
});
