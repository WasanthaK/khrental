// Run against an isolated SQL Server Developer instance on a nonstandard
// loopback port. No app config, environment file or shared database is used.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import sql from 'mssql';
import {practiceSqlStore} from '../src/api/leaseCompletion/storage.js';
import {verifyHandoffs} from '../tests/lease-handoff-checks.js';
import {rehearseHome} from '../tests/lease-rehearsal-journey.js';
import {commands} from '../src/api/leaseCompletion/index.js';
import {professionalAccess} from '../src/api/leaseCompletion/professionals.js';
import {complete,fixture,fullAdvice,home,workspace,now} from '../tests/lease-completion-fixture.js';

const port=Number(process.env.LEASE_TEST_PORT);
const password=process.env.LEASE_TEST_PASSWORD;
assert.ok(Number.isInteger(port) && port>1024 && port<65536 && port!==1433 && password,
  'Supply LEASE_TEST_PORT and LEASE_TEST_PASSWORD for an isolated loopback SQL Server Developer instance.');
const config={server:'127.0.0.1',user:'sa',password,port,options:{encrypt:true,trustServerCertificate:true}};
const database='leaseproof_'+randomBytes(6).toString('hex');
const admin=await new sql.ConnectionPool({...config,database:'master'}).connect();
let created=false,pool;
try {
  const info=(await admin.request().query("SELECT SERVERPROPERTY('Edition') AS edition, CONNECTIONPROPERTY('local_net_address') AS address")).recordset[0];
  assert.match(info.edition,/Developer/);
  assert.equal(info.address,'127.0.0.1');
  await admin.request().query('CREATE DATABASE ['+database+']');
  created=true;
  pool=await new sql.ConnectionPool({...config,database}).connect();
  await pool.request().query('CREATE TABLE dbo.practice_workspaces (workspace nvarchar(100) PRIMARY KEY, state nvarchar(max) NOT NULL CHECK (ISJSON(state)=1))');
  for (const id of ['sample','other','journey','handoffs']) {
    await pool.request().input('workspace',sql.NVarChar(100),id).input('state',sql.NVarChar(sql.MAX),JSON.stringify(workspace(id)))
      .query('INSERT INTO dbo.practice_workspaces VALUES (@workspace,@state)');
  }
  const read=async()=>JSON.parse((await pool.request().query("SELECT state FROM dbo.practice_workspaces WHERE workspace='sample'")).recordset[0].state);
  const options={store:practiceSqlStore(pool),handlers:commands,professionalAccess};
  const handoffs=fixture({...options,authenticate:async id=>({workspace:'handoffs',id})});
  await verifyHandoffs(handoffs);
  console.log('LEASE_HANDOFF_SQL=PASS proposed_credit carry_forward repeat_assignment payment_hold local_midnight reconvene preserve_signature pause');
  const f=fixture(options);
  const elsewhere=fixture({...options,authenticate:async()=>({workspace:'other',id:'renter'})});
  const independent=fixture({...options,authenticate:async id=>({workspace:'journey',id})});
  await rehearseHome(independent);
  console.log('LEASE_FULL_CASE_SQL=PASS draft replace_lawyer amend reapprove reject_proof reschedule correct_filing handover hold');
  const first=await f.start();
  const link=await f.link(first);
  const edits=await Promise.allSettled(['A','B'].map(label=>f.act('owner',first,'revise',{...link,
    package:{...home().package,body:home().package.body+'\n'+label}})));
  assert.equal(edits.filter(e=>e.status==='fulfilled').length,1);
  assert.equal(edits.find(e=>e.status==='rejected').reason.code,'REVISION_CHANGED');
  await assert.rejects(f.act('owner',first,'approve',{...link,confirm:true}),{status:404});
  await assert.rejects(elsewhere.act('renter',first,'view'),{status:404});
  assert.equal((await read()).cases[0].versions.length,2);
  console.log('LEASE_REVISION_SQL=PASS concurrent_edit stale_approval separate_workspaces');
  const second=await f.start();
  const {doc}=await fullAdvice(f,second);
  assert.equal((await f.act('lawyer',second,'download',doc)).content,'Private sample');
  await assert.rejects(elsewhere.act('renter',second,'download',doc),{status:404});
  await f.act('operations',second,'suspend',{person:'lawyer'});
  await assert.rejects(f.act('lawyer',second,'download',doc),{status:404});
  const credit={version:1,amount:1000000,payer:'renter',payee:'owner',confirmed:true,currency:'LKR',reference:'Sample credit',kind:'booking'};
  await Promise.all([1,2].map(()=>f.act('finance',second,'post',credit)));
  assert.equal((await f.act('renter',second,'costs')).due,14000000);
  assert.equal((await read()).cases[1].charges.length,1);
  console.log('LEASE_CONSENT_SQL=PASS bilateral_quote file_scope suspension booking_credit_once');
  const a=await f.start(),b=await f.start();
  await complete(f,a);
  await complete(f,b);
  const firstProof=(await read()).cases[2].receipts[0];
  const proof={...firstProof,kind:'official-duty',caseId:b,reference:'Example '+a};
  await assert.rejects(f.act('finance',b,'proof',proof),{code:'CHECK_OFFICIAL_PROOF'});
  const race=await Promise.all([a,b,a,b].map(id=>f.act('operations',id,'activate')));
  assert.equal(race.filter(r=>r.active && !r.replay).length,1);
  assert.equal(race.filter(r=>r.replay).length,1);
  const state=await read();
  assert.equal(state.effects.length,1);
  assert.equal(state.occupancy.length,1);
  const winner=state.occupancy[0].caseId;
  assert.deepEqual(await f.act('renter',winner,'copy'),await f.act('owner',winner,'copy'));
  assert.equal(state.occupancy[0].at,now);
  console.log('LEASE_HANDOVER_SQL=PASS duplicate_proof_denied two_cases four_writes one_occupancy one_effect');
  await f.act('operations',winner,'pause');
  const snapshot=await read();
  // Simulate loss of the application row. Restore from a separate SQL copy.
  await pool.request().query("SELECT * INTO dbo.practice_restore FROM dbo.practice_workspaces WHERE workspace='sample'");
  await pool.request().query("DELETE FROM dbo.practice_workspaces WHERE workspace='sample'");
  await assert.rejects(f.act('owner',winner,'copy'),{status:404});
  await pool.request().query('INSERT INTO dbo.practice_workspaces SELECT * FROM dbo.practice_restore');
  assert.deepEqual(await read(),snapshot);
  const recovered=fixture(options);
  await assert.rejects(recovered.start(),{status:404});
  await assert.rejects(recovered.act('owner',winner,'manual-sign'),{status:404});
  assert.deepEqual(await recovered.act('operations',winner,'activate'),{active:true,replay:true});
  assert.equal((await recovered.act('operations',winner,'decision')).status,'hold');
  assert.equal((await read()).effects.length,1);
  assert.doesNotMatch(JSON.stringify((await read()).audit),/Sample tenant|Private sample|Example Road/);
  console.log('LEASE_RESTORE_SQL=PASS missing_row restore_exact paused retained_copy audit no_duplicate');
} finally {
  try {
    if (pool) {await pool.close();}
    if (created) {
      await admin.request().query('DROP DATABASE ['+database+']');
      assert.equal((await admin.request().input('db',sql.NVarChar(128),database).query('SELECT DB_ID(@db) AS id')).recordset[0].id,null);
      console.log('LEASE_CLEANUP_SQL=PASS');
    }
  } finally {await admin.close();}
}
