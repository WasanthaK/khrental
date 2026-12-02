import test from 'node:test';
import assert from 'node:assert/strict';
import { formatInvoiceTotal } from '../src/utils/helpers.js';
import { utilityReadingStatus } from '../src/utils/utilityReadingStatus.js';

test('invoice totals keep zero, currency and legacy numeric strings distinct from missing data', () => {
  assert.match(formatInvoiceTotal({totalamount: '1725.50', currency: 'BND'}), /BND.*1,725\.50/);
  assert.match(formatInvoiceTotal({totalamount: 0, totalAmount: 25}), /0\.00/);
  for (const value of [undefined, null, '', ' ', 'invalid', Infinity]) {
    assert.equal(formatInvoiceTotal({totalamount: value}), 'Amount not recorded');
  }
});

test('legacy and current utility review states use the same decision for queues and actions', () => {
  const pending = {status: 'pending', billing_status: 'pending', invoice_id: null};
  assert.equal(utilityReadingStatus(pending), 'pending');
  assert.equal(utilityReadingStatus({...pending, billing_data: '{"effective_status":"approved"}'}), 'approved');
  assert.equal(utilityReadingStatus({...pending, status: 'approved', billing_status: 'pending_invoice'}), 'approved');
  assert.equal(utilityReadingStatus({...pending, billing_status: 'pending_invoice'}), 'pending_invoice');
  assert.equal(utilityReadingStatus({...pending, billing_status: 'rejected', billing_data: {effective_status: 'approved'}}), 'rejected');
  assert.equal(utilityReadingStatus({...pending, invoice_id: 'linked', billing_data: {effective_status: 'approved'}}), 'invoiced');
  assert.equal(utilityReadingStatus({...pending, billing_data: 'invalid JSON'}), 'unknown');
});
