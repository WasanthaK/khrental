import assert from 'node:assert/strict';
import test from 'node:test';
import {commands} from '../src/api/leaseCompletion/index.js';
import {professionalAccess} from '../src/api/leaseCompletion/professionals.js';
import {fixture} from './lease-completion-fixture.js';
import {rehearseHome} from './lease-rehearsal-journey.js';

test('one practice home from the draft through a replacement lawyer, revision, rejected proof, missing witness, filing return and handover',async()=>{
  const f=fixture({handlers:commands,professionalAccess});
  const id=await rehearseHome(f);
  const db=f.inspect();
  assert.deepEqual(db.cases.map(c=>c.id),[id]);
  assert.equal(db.cases[0].versions.length,2);
  assert.equal(db.cases[0].receipts.length,1);
  assert.equal(db.occupancy.length,1);
  assert.equal(db.effects.length,1);
  assert.doesNotMatch(JSON.stringify(db.audit),/Private suggestion|Model receipt|Example Lane/);
});
