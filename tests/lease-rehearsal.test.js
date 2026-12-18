import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { assertOutsideRehearsal, isRehearsalOffer, rehearsalExists } from '../src/api/leaseRehearsal.js';
import { authorizePlatformQuery } from '../src/api/platform/authorization.js';

const enquiry = { tenant_id: randomUUID(), id: randomUUID(), country_code: 'LK' };
const scope = {
  NODE_ENV: 'test',
  LEASE_REHEARSAL_TENANT_ID: enquiry.tenant_id.toUpperCase(),
  LEASE_REHEARSAL_ENQUIRY_ID: enquiry.id
};

test('only one explicit workspace and offer in a test process may start a practice lease', () => {
  assert.equal(isRehearsalOffer(enquiry, scope), true);
  for (const env of [{}, { ...scope, NODE_ENV: 'production' }, { ...scope, LEASE_REHEARSAL_TENANT_ID: '' }]) {
    assert.equal(isRehearsalOffer(enquiry, env), false);
  }
  for (const other of [{ tenant_id: randomUUID() }, { id: randomUUID() }, { country_code: 'BN' }]) {
    assert.equal(isRehearsalOffer({ ...enquiry, ...other }, scope), false);
  }
  assert.throws(() => rehearsalExists('request_input'));
});

test('a practice case stays blocked without the switch and logs only the operation', t => {
  const logged = t.mock.method(console, 'warn', () => {});
  const example = { lease_rehearsal: true, notes: 'Private advice', id: randomUUID() };
  assert.throws(() => assertOutsideRehearsal(example, 'manual_sign'), { status: 409, code: 'LEASE_REHEARSAL_ONLY' });
  assert.deepEqual(logged.mock.calls[0].arguments, ['[Lease] rehearsal_action_blocked', { operation: 'manual_sign' }]);
  assertOutsideRehearsal({ terms: example }, 'manual_sign');
  assert.equal(logged.mock.callCount(), 1);
});

test('ordinary agreements pass the rehearsal guard without being reclassified', () => {
  for (const status of ['draft', 'review', 'pending', 'signed', 'active', 'closed']) {
    const record = Object.freeze({ status, lease_rehearsal: false });
    assertOutsideRehearsal(record, 'activate');
    assert.equal(record.status, status);
  }
});

test('the case marker cannot be written or cleared through the platform API', () => {
  for (const action of ['insert', 'update', 'delete', 'upsert']) {
    assert.throws(() => authorizePlatformQuery({
      user: { id: randomUUID(), role: 'admin' }, membership: { role: 'admin', status: 'active' },
      action, table: 'tenancy_lifecycle_events', filters: [{ column: 'id', operator: 'eq', value: randomUUID() }],
      payload: { event_type: 'lease_rehearsal_started' }
    }), { status: 403 });
  }
});
