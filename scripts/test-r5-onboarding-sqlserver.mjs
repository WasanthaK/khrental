// Real HTTP/session/SQL regression; all records and funds below are disposable fixtures.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import sql from 'mssql';
import express from 'express';

const docker = args => execFileSync('docker', args, {encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const name = `khrental-r5-${process.pid}-${Date.now()}`;
const password = `SqlFixture!${crypto.randomBytes(20).toString('hex')}9`;
let pool, server, closeMssqlPool, started=false;
try {
  docker(['run','-d','--name',name,'-e','ACCEPT_EULA=Y','-e','MSSQL_PID=Developer','-e',`MSSQL_SA_PASSWORD=${password}`,'-p','127.0.0.1::1433','mcr.microsoft.com/mssql/server:2022-latest']);
  started=true;
  const port=Number(docker(['port',name,'1433/tcp']).match(/:(\d+)\s*$/)[1]);
  const config={server:'127.0.0.1',port,user:'sa',password,options:{encrypt:false,trustServerCertificate:true},requestTimeout:60000};
  for(let i=0;i<45;i++) {
    try {pool=await new sql.ConnectionPool(config).connect();break;}
    catch(error) {if(i===44){throw error;}await new Promise(r=>setTimeout(r,2000));}
  }
  await pool.request().query('CREATE DATABASE r5proof'); await pool.close();
  pool=await new sql.ConnectionPool({...config,database:'r5proof'}).connect();
  for(const file of ['20260913_00_create_fresh_mssql_schema.sql','20260915_01_create_staff_property_assignments.sql','20260915_02_create_user_invitations.sql','20260916_02_add_staff_permission_bundles.sql','20260916_03_add_tenancy_onboarding.sql','20260916_04_add_billing_payment_lifecycle.sql','20260916_05_add_maintenance_lifecycle.sql','20260916_06_add_tenancy_exit_settlement.sql','20261018_01_invoice_payment_references.sql','20261026_02_property_iso_country.sql','20261103_01_management_billing.sql']) {
    await pool.request().batch(fs.readFileSync(`migrations/${file}`,'utf8'));
  }
  Object.assign(process.env,{MSSQL_SERVER:'127.0.0.1',MSSQL_PORT:String(port),MSSQL_DATABASE:'r5proof',MSSQL_USER:'sa',MSSQL_PASSWORD:password,MSSQL_AUTHENTICATION:'sql-password',MSSQL_ENCRYPT:'false',MSSQL_TRUST_SERVER_CERTIFICATE:'true',ALLOW_LEGACY_AUTH_HEADERS:'false'});
  delete process.env.VITE_ENABLE_DEV_BYPASS;
  const {ensureAuthSchema,createAuthRecord,issueAuthSession,createSessionAuthMiddleware}=await import('../src/api/auth/index.js');
  const {createTenancyOnboardingRouter}=await import('../src/api/platform/tenancyOnboardingRouter.js');
  const {createMaintenanceLifecycleRouter}=await import('../src/api/platform/maintenanceLifecycleRouter.js');
  const {createTenancyExitRouter}=await import('../src/api/platform/tenancyExitRouter.js');
  const {listTenantRentees}=await import('../src/api/mssql/renteeRepository.js');
  ({closeMssqlPool}=await import('../src/api/mssql/pool.js'));
  await ensureAuthSchema();
  const q=async(text,params={})=>{const r=pool.request();for(const [k,v] of Object.entries(params)){r.input(k,v);}return (await r.query(text)).recordset||[];};
  const one=async(...args)=>(await q(...args))[0];
  const fixture=async(label,empty=false)=>{
    const t=await one("INSERT tenants(name,slug,status) OUTPUT INSERTED.id VALUES(@label,@label,'active')",{label});
    const tenantId=t.id;
    const person=async role=>{
      const email=`${label}-${role}@example.invalid`,authId=crypto.randomUUID();
      const u=await one("INSERT app_users(tenant_id,name,email,role,user_type,auth_id) OUTPUT INSERTED.id VALUES(@tenantId,@name,@email,@role,@role,@authId)",{tenantId,name:role,email,role,authId});
      await q("INSERT tenant_memberships(tenant_id,app_user_id,role,status) VALUES(@tenantId,@id,@role,'active')",{tenantId,id:u.id,role});
      const record=await createAuthRecord({authId,appUserId:u.id,email,role,password:crypto.randomBytes(24).toString('hex')});
      return {id:u.id,token:(await issueAuthSession(record)).accessToken};
    };
    const owner=await person('admin');
    if(empty){return {tenantId,owner};}
    const renter=await person('rentee');
    const p=await one("INSERT properties(tenant_id,name,status,checklistitems) OUTPUT INSERTED.id VALUES(@tenantId,@label,'available','[]')",{tenantId,label});
    const a=await one("INSERT agreements(tenant_id,renteeid,propertyid,status,depositamount,signature_status) OUTPUT INSERTED.id VALUES(@tenantId,@renteeId,@propertyId,'signed',125000,'completed')",{tenantId,renteeId:renter.id,propertyId:p.id});
    return {tenantId,owner,renter,propertyId:p.id,agreementId:a.id};
  };
  const a=await fixture('r5-a'),b=await fixture('r5-b');
  // Only this disposable organization is enrolled in write enforcement. The
  // production flags and existing unselected fixture remain unchanged.
  const {BILLING_ACCOUNT,BILLING_PRICE}=await import('../src/api/managementBilling/contract.js');
  Object.assign(process.env,{MANAGEMENT_BILLING_WRITE_ENFORCEMENT_ENABLED:'true',
    MANAGEMENT_BILLING_WRITE_ENFORCEMENT_TENANT_IDS:a.tenantId,MANAGEMENT_BILLING_SCHEMA_READY:'true'});
  await q(`INSERT dbo.management_billing_accounts(tenant_id,stripe_account_id,stripe_price_id,market,inventory_json,comp_type)
    VALUES(@tenantId,@account,@price,'LK','[]','ongoing')`,{tenantId:a.tenantId,account:BILLING_ACCOUNT,price:BILLING_PRICE});
  const domainSnapshot=async()=>{
    const state={};
    for(const table of ['agreements','properties','property_units','tenancy_deposit_transactions','tenancy_lifecycle_events',
      'tenancy_move_in_checklists','tenancy_move_in_checklist_items','tenancy_notices','tenancy_move_out_inspections',
      'tenancy_move_out_inspection_items','tenancy_settlements','tenancy_settlement_items']) {
      state[table]=await q(`SELECT * FROM dbo.${table} WHERE tenant_id=@tenantId ORDER BY id`,{tenantId:a.tenantId});
    }
    return state;
  };
  const denyExpired=async(label,operation)=>{
    await q("UPDATE dbo.management_billing_accounts SET comp_type='fixed',comp_expires_at=DATEADD(SECOND,-1,SYSUTCDATETIME()) WHERE tenant_id=@tenantId",{tenantId:a.tenantId});
    try {
      const before=await domainSnapshot();
      const result=await operation();
      assert.equal(result.status,403,label+': '+JSON.stringify(result.json));
      assert.equal(result.json.error.code,'MANAGEMENT_READ_ONLY',label);
      assert.deepEqual(await domainSnapshot(),before,label+': no partial writes, occupancy changes or audit gaps');
    } finally {
      await q("UPDATE dbo.management_billing_accounts SET comp_type='ongoing',comp_expires_at=NULL WHERE tenant_id=@tenantId",{tenantId:a.tenantId});
    }
  };

  const app=express();app.use(express.json());app.use('/api',createSessionAuthMiddleware());app.use('/api/tenancies',createTenancyOnboardingRouter());
  const {createBillingRouter}=await import('../src/api/platform/billingRouter.js');
  const capturedInvoices=[];
  app.use('/api/test-billing',createBillingRouter({sendInvoiceEmail:async message=>{
    capturedInvoices.push(message);return {accepted:true,provider:'capture'};
  }}));
  app.use('/api/tenancy-exit',createTenancyExitRouter());
  app.use('/api/maintenance',createMaintenanceLifecycleRouter());
  const {createMssqlRouter}=await import('../src/api/mssql/index.js');
  const {createPlatformRouter}=await import('../src/api/platform/router.js');
  app.use('/api/mssql',createMssqlRouter());
  app.use('/api/platform',createPlatformRouter());
  const {installLeaseSignatureProbe, verifyLeaseDraft}=await import('./test-lease-draft-sql.mjs');
  const checkSignatureProbe=installLeaseSignatureProbe(app);
  app.use((err,req,res,_next)=>res.status(err.status||500).json({error:{message:err.message,code:err.code}}));
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const origin=`http://127.0.0.1:${server.address().port}`;
  const call=async(suffix,body,who=a.owner,tenantId=a.tenantId,method=body?'POST':'GET')=>{
    const response=await fetch(`${origin}/api/tenancies/${a.agreementId}${suffix}`,{method,headers:{Authorization:`Bearer ${who.token}`,'x-tenant-id':tenantId,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    return {status:response.status,json:await response.json()};
  };

  // Enabled AFTER triggers reject bare OUTPUT even when no row changes.
  // Exercise the actual HTTP router against disposable SQL Server.
  await pool.request().batch("CREATE TRIGGER dbo.r5_maintenance_output ON dbo.maintenance_requests AFTER INSERT,UPDATE AS BEGIN SET NOCOUNT ON; END");
  const maintenance=async(path,body,who=a.owner,tenantId=a.tenantId)=>{
    const response=await fetch(origin+'/api/maintenance/requests'+path,{
      method:body?'POST':'GET',
      headers:{Authorization:`Bearer ${who.token}`,'x-tenant-id':tenantId,'Content-Type':'application/json'},
      ...(body?{body:JSON.stringify(body)}:{})
    });
    const json=await response.json();
    return {status:response.status,json};
  };
  const maintenanceBody={propertyId:a.propertyId,title:'Disposable trigger regression',description:'Synthetic maintenance only'};
  const createdMaintenance=await maintenance('',maintenanceBody);
  assert.equal(createdMaintenance.status,201,JSON.stringify(createdMaintenance.json));
  const maintenanceId=createdMaintenance.json.data.id;
  assert.equal((await maintenance('/'+maintenanceId,null,b.owner,b.tenantId)).status,404);
  const assignedMaintenance=await maintenance('/'+maintenanceId+'/assign',{staffUserId:a.owner.id});
  assert.equal(assignedMaintenance.status,200,JSON.stringify(assignedMaintenance.json));
  assert.equal(assignedMaintenance.json.data.assignedto,a.owner.id);
  assert.equal((await maintenance('/'+maintenanceId+'/start',{})).status,200);
  const completedMaintenance=await maintenance('/'+maintenanceId+'/complete',{completionCost:0});
  assert.equal(completedMaintenance.status,200,JSON.stringify(completedMaintenance.json));
  assert.equal(completedMaintenance.json.data.status,'completed');
  assert.equal((await maintenance('/'+maintenanceId+'/start',{})).status,409);
  const secondMaintenance=await maintenance('',maintenanceBody);
  assert.equal(secondMaintenance.status,201);
  const cancelledMaintenance=await maintenance('/'+secondMaintenance.json.data.id+'/cancel',{reason:'Disposable cancellation'});
  assert.equal(cancelledMaintenance.status,200,JSON.stringify(cancelledMaintenance.json));
  assert.equal(cancelledMaintenance.json.data.status,'cancelled');
  await pool.request().batch("CREATE TRIGGER dbo.r5_maintenance_audit_rollback ON dbo.maintenance_lifecycle_events AFTER INSERT AS BEGIN THROW 51099,'FIXTURE_MAINTENANCE_ROLLBACK',1; END");
  const maintenanceCount=(await one('SELECT COUNT(*) n FROM maintenance_requests')).n;
  assert.equal((await maintenance('',maintenanceBody)).status,500);
  assert.equal((await one('SELECT COUNT(*) n FROM maintenance_requests')).n,maintenanceCount,'audit failure rolls back maintenance creation');
  await pool.request().batch('DROP TRIGGER dbo.r5_maintenance_audit_rollback');
  console.log('R5_MAINTENANCE_TRIGGER_SQL=PASS create assign start complete cancel isolation terminal_conflict audit_rollback');

  assert.equal((await call('/onboarding',null,b.owner,b.tenantId)).status,404);
  assert.equal((await call('/onboarding',null,a.renter)).status,403);
  assert.equal((await call('/checklist',{})).status,409,'empty property cannot manufacture an inspection');
  const empty=await one("INSERT tenancy_move_in_checklists(tenant_id,agreement_id,propertyid,status) OUTPUT INSERTED.id VALUES(@tenantId,@agreementId,@propertyId,'completed')",{tenantId:a.tenantId,agreementId:a.agreementId,propertyId:a.propertyId});
  assert.equal((await call('/onboarding')).json.data.readiness.checks.moveInChecklistComplete,false,'legacy empty completed header is not evidence');
  await q('UPDATE properties SET checklistitems=@items WHERE id=@id',{id:a.propertyId,items:JSON.stringify(['Keys counted','Meter readings recorded','Room condition reviewed'])});
  await denyExpired('checklist creation',()=>call('/checklist',{}));
  const initialized=await Promise.all([call('/checklist',{}),call('/checklist',{})]);
  assert.deepEqual(initialized.map(x=>x.status),[201,201]);
  const checklist=(await call('/onboarding')).json.data.checklist;
  assert.equal(checklist.id,empty.id);assert.equal(checklist.items.length,3);assert.equal(checklist.status,'open');
  assert.equal((await call('/activate',{})).status,409);
  const deposit={transactionType:'security_deposit',amount:125000,paymentMethod:'SIMULATED TEST',paymentReference:'SIMULATED-R5-01',notes:'Disposable test only; no funds received.'};
  assert.equal((await call('/deposits',{...deposit,paymentReference:''})).status,400);
  assert.equal((await call('/deposits',deposit,b.owner,b.tenantId)).status,404);
  await denyExpired('deposit ledger',()=>call('/deposits',deposit));
  const repeats=await Promise.all([call('/deposits',deposit),call('/deposits',deposit)]);
  assert.deepEqual(repeats.map(x=>x.status).sort(),[200,201]);assert.equal(repeats[0].json.data.id,repeats[1].json.data.id);
  assert.equal((await call('/deposits',{...deposit,amount:1})).status,409);
  let projection=(await call('/onboarding')).json.data;
  assert.equal(projection.deposit.transactions.length,1);assert.equal(projection.deposit.securityDeposit,125000);
  assert.equal((await q("SELECT id FROM tenancy_lifecycle_events WHERE agreement_id=@id AND event_type='deposit_recorded'",{id:a.agreementId})).length,1);
  // Failed audit insert must roll back the associated money record.
  await pool.request().batch("CREATE TRIGGER dbo.r5_deposit_rollback ON dbo.tenancy_lifecycle_events AFTER INSERT AS BEGIN IF EXISTS(SELECT 1 FROM inserted WHERE event_type='deposit_recorded') THROW 51099,'FIXTURE_ROLLBACK',1; END");
  assert.equal((await call('/deposits',{...deposit,paymentReference:'ROLLBACK'})).status,500);
  await pool.request().batch('DROP TRIGGER dbo.r5_deposit_rollback');
  assert.equal((await call('/onboarding')).json.data.deposit.transactions.length,1);
  await denyExpired('move-in checklist item',()=>call(`/checklist/items/${checklist.items[0].id}`,{status:'completed'},a.owner,a.tenantId,'PATCH'));
  for(const item of checklist.items) {assert.equal((await call(`/checklist/items/${item.id}`,{status:'completed'},a.owner,a.tenantId,'PATCH')).status,200);}
  projection=(await call('/onboarding')).json.data;assert.equal(projection.readiness.canActivate,true);
  await denyExpired('tenancy activation',()=>call('/activate',{}));
  const activations=await Promise.all([call('/activate',{}),call('/activate',{})]);assert.deepEqual(activations.map(x=>x.status),[200,200]);
  assert.equal((await q("SELECT id FROM tenancy_lifecycle_events WHERE agreement_id=@id AND event_type='tenancy_activated'",{id:a.agreementId})).length,1);
  assert.equal((await call('/onboarding')).json.data.agreement.status,'active');
  assert.equal((await one('SELECT status FROM properties WHERE id=@id',{id:a.propertyId})).status,'rented');
  const currentRenter=(await listTenantRentees(a.tenantId)).find(row=>row.id===a.renter.id);
  assert.deepEqual(currentRenter.current_property_ids,[a.propertyId],'activation projects property association without changing global user fields');
  assert.equal((await listTenantRentees(b.tenantId)).some(row=>row.id===a.renter.id),false,'current association cannot leak across organizations');
  assert.equal((await call(`/checklist/items/${checklist.items[0].id}`,{status:'pending'},a.owner,a.tenantId,'PATCH')).status,404,'activated inspection retained');
  const schedule = {billingDay: 3, paymentDueDay: 18};
  const setSchedule = (body=schedule, who=a.owner, tenantId=a.tenantId) =>
    call('/billing-schedule', body, who, tenantId, 'PATCH');
  assert.deepEqual((await call('/onboarding')).json.data.billingSchedule, {});
  assert.equal((await setSchedule(schedule, a.renter)).status, 403);
  assert.equal((await setSchedule(schedule, b.owner, b.tenantId)).status, 404);
  assert.equal((await setSchedule({billingDay: 3})).status, 400);
  await denyExpired('owner billing schedule', () => setSchedule());
  assert.equal((await setSchedule()).status, 200);
  assert.deepEqual((await call('/onboarding')).json.data.billingSchedule, schedule);
  await pool.request().batch("CREATE TRIGGER dbo.r5_billing_day_rollback ON dbo.tenancy_lifecycle_events AFTER INSERT AS BEGIN IF EXISTS(SELECT 1 FROM inserted WHERE event_type='owner_billing_schedule') THROW 51099,'FIXTURE_DAY_ROLLBACK',1; END");
  try {
    assert.equal((await setSchedule({billingDay: 4, paymentDueDay: 16})).status, 500);
    assert.deepEqual((await call('/onboarding')).json.data.billingSchedule, schedule);
  } finally { await pool.request().batch('DROP TRIGGER dbo.r5_billing_day_rollback'); }
  const summary=await fetch(`${origin}/api/tenancies/me/summary`,{headers:{Authorization:`Bearer ${a.renter.token}`,'x-tenant-id':a.tenantId}});
  assert.equal((await summary.json()).data.tenancies.length,1);
  const exitCall=async(suffix='',body,who=a.owner,tenantId=a.tenantId,method=body?'POST':'GET',notice=false)=>{
    const route=notice?suffix:`/agreements/${a.agreementId}${suffix}`;
    const response=await fetch(`${origin}/api/tenancy-exit${route}`,{method,headers:{Authorization:`Bearer ${who.token}`,'x-tenant-id':tenantId,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    return {status:response.status,json:await response.json()};
  };
  assert.equal((await exitCall('',null,b.owner,b.tenantId)).status,404);
  assert.equal((await exitCall('/close',{})).status,409,'closure requires inspection and settlement');
  await denyExpired('tenancy notice',()=>exitCall('/notices',{noticeType:'termination_notice'}));
  const notice=await exitCall('/notices',{noticeType:'termination_notice',noticeDate:'2026-11-05',effectiveDate:'2026-12-05',content:'DISPOSABLE DEMO notice; no real tenancy affected.'});
  assert.equal(notice.status,201);
  const noticePath=`/notices/${notice.json.data.id}/respond`;
  assert.equal((await exitCall(noticePath,{response:'acknowledged'},b.renter,b.tenantId,'POST',true)).status,404);
  await denyExpired('renter notice response',()=>exitCall(noticePath,{response:'acknowledged'},a.renter,a.tenantId,'POST',true));
  assert.equal((await exitCall(noticePath,{response:'acknowledged'},a.renter,a.tenantId,'POST',true)).status,200);
  assert.equal((await exitCall(noticePath,{response:'acknowledged'},a.renter,a.tenantId,'POST',true)).status,409);
  await denyExpired('move-out inspection',()=>exitCall('/move-out-inspection',{}));
  await denyExpired('settlement and first item',()=>exitCall('/settlement/items',{amount:10,description:'Denied deduction'}));
  const inspection=await exitCall('/move-out-inspection',{inspectionDate:'2026-12-05',notes:'Synthetic inspection fixture; no physical inspection claimed.'});
  assert.equal(inspection.status,201);assert.equal(inspection.json.data.inspection.items.length,3);
  assert.equal((await exitCall('/move-out-inspection/complete',{})).status,409);
  assert.equal((await exitCall('/move-out-inspection/complete',{},a.renter)).status,403);
  await denyExpired('move-out item',()=>exitCall(`/move-out-inspection/items/${inspection.json.data.inspection.items[0].id}`,{conditionStatus:'good'},a.owner,a.tenantId,'PATCH'));
  for(const item of inspection.json.data.inspection.items) {
    assert.equal((await exitCall(`/move-out-inspection/items/${item.id}`,{conditionStatus:'good',notes:'Synthetic fixture condition'},a.owner,a.tenantId,'PATCH')).status,200);
  }
  await denyExpired('inspection completion and settlement creation',()=>exitCall('/move-out-inspection/complete',{}));
  assert.equal((await exitCall('/move-out-inspection/complete',{})).status,200);
  await denyExpired('settlement approval',()=>exitCall('/settlement/approve',{}));
  const approved=await exitCall('/settlement/approve',{notes:'SIMULATED TEST refund; no funds transferred.'});
  assert.equal(approved.status,200);assert.equal(approved.json.data.calculation.refundAmount,125000);assert.equal(approved.json.data.calculation.amountDue,0);
  assert.equal((await exitCall('/settlement/settle',{})).status,400,'refund reference required');
  await denyExpired('settlement payment/refund record',()=>exitCall('/settlement/settle',{reference:'SIMULATED-R5-REFUND'}));
  assert.equal((await exitCall('/settlement/settle',{reference:'SIMULATED-R5-REFUND'})).status,200);
  const closeBody={effectiveEndDate:'2026-12-05',reason:'DISPOSABLE DEMO closure'};
  await denyExpired('tenancy closure and stock release',()=>exitCall('/close',closeBody));
  const closures=await Promise.all([exitCall('/close',closeBody),exitCall('/close',closeBody)]);
  assert.deepEqual(closures.map(x=>x.status).sort(),[200,409],'only one concurrent closure may change occupancy');
  const historical=(await exitCall('',null,a.renter)).json.data;
  assert.equal(historical.agreement.status,'closed');assert.equal(historical.inspection.status,'completed');
  assert.equal(historical.settlement.status,'settled');assert.equal(historical.settlement.refund_amount,125000);
  assert.equal(historical.notices[0].status,'acknowledged');assert.equal(historical.agreement.signature_status,'completed');
  assert.equal((await one('SELECT status FROM properties WHERE id=@id',{id:a.propertyId})).status,'available','closed tenancy releases stock eligibility');
  assert.deepEqual((await listTenantRentees(a.tenantId)).find(row=>row.id===a.renter.id).current_property_ids,[],
    'settled closure clears current association while retaining renter and agreement history');
  assert.equal((await q("SELECT id FROM tenancy_lifecycle_events WHERE agreement_id=@id AND event_type='tenancy_closed'",{id:a.agreementId})).length,1);
  assert.equal((await call('/onboarding')).json.data.deposit.transactions.length,1,'deposit history survives closure');
  assert.equal((await exitCall(`/move-out-inspection/items/${inspection.json.data.inspection.items[0].id}`,{conditionStatus:'damaged'},a.owner,a.tenantId,'PATCH')).status,404,'completed inspection is immutable');
  assert.equal((await exitCall('/settlement/approve',{})).status,409,'settled history cannot be reapproved');
  assert.equal((await call('/activate',{})).status,409,'closed tenancy cannot be reactivated');
  await q("UPDATE dbo.management_billing_accounts SET comp_type=NULL WHERE tenant_id=@tenantId",{tenantId:a.tenantId});
  assert.equal((await call('/onboarding')).status,200,'historical onboarding survives revocation');
  assert.equal((await exitCall('',null,a.renter)).status,200,'renter retained exit history survives revocation');

  // Remaining enforced tenancy writers: renewal draft, settlement-item review
  // and onboarding manual signature. Each uses a fresh disposable tenancy in
  // the enforced organization so the lifecycle above is not perturbed. For
  // each: foreign organization/session and renter are denied without writes,
  // expiry denies an otherwise valid request without writes, the same request
  // succeeds under an active entitlement, and reads survive a later expiry.
  const restoreEntitlement=()=>q("UPDATE dbo.management_billing_accounts SET comp_type='ongoing',comp_expires_at=NULL WHERE tenant_id=@tenantId",{tenantId:a.tenantId});
  await restoreEntitlement();
  const tenancyFixture=async(label,status,signatureStatus)=>{
    const property=await one("INSERT properties(tenant_id,name,status,checklistitems) OUTPUT INSERTED.id VALUES(@tenantId,@label,@propertyStatus,'[]')",
      {tenantId:a.tenantId,label,propertyStatus:status==='active'?'rented':'available'});
    const agreement=await one(`INSERT agreements(tenant_id,renteeid,propertyid,status,startdate,enddate,rentamount,depositamount,title,signature_status)
      OUTPUT INSERTED.id VALUES(@tenantId,@renteeId,@propertyId,@status,'2026-01-01','2026-12-31',150000,125000,@label,@signatureStatus)`,
      {tenantId:a.tenantId,renteeId:a.renter.id,propertyId:property.id,status,label,signatureStatus});
    return agreement.id;
  };
  const request=async(path,body,who=a.owner,tenantId=a.tenantId,method=body?'POST':'GET')=>{
    const response=await fetch(`${origin}${path}`,{method,headers:{Authorization:`Bearer ${who.token}`,'x-tenant-id':tenantId,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    return {status:response.status,json:await response.json()};
  };
  const exitAt=(agreementId,suffix,...rest)=>request(`/api/tenancy-exit/agreements/${agreementId}${suffix}`,...rest);
  const onboardingAt=(agreementId,suffix,...rest)=>request(`/api/tenancies/${agreementId}${suffix}`,...rest);
  const {generateMonthlyInvoicesForTenant}=await import('../src/api/platform/monthlyBillingService.js');
  for (const timing of ['later','before','combined','midmonth']) {
    const required=timing!=='later';
    const id=await tenancyFixture('Test handover '+timing,'draft','completed');
    const at=(suffix,...args)=>onboardingAt(id,suffix,...args);
    const partial=timing==='midmonth';
    if(partial){await q("UPDATE agreements SET startdate='2026-01-16',rentamount=48000 WHERE id=@id",{id});}
    const terms=JSON.stringify({firstRentBeforeKeys:required});
    await q(`UPDATE agreements SET terms=@terms WHERE id=@id;
      UPDATE properties SET checklistitems=N'["Inspect rooms"]' WHERE id=(SELECT propertyid FROM agreements WHERE id=@id)`,{id,terms});
    assert.equal((await at('/checklist',{})).status,201);
    const get=async()=>(await at('/onboarding')).json.data;
    const check=(await get()).checklist.items[0];
    assert.equal((await at('/checklist/items/'+check.id,{status:'completed'},a.owner,a.tenantId,'PATCH')).status,200);
    assert.equal((await at('/activate',{})).status,409,'deposit still required');
    const ref='deposit-'+timing;
    assert.equal((await at('/deposits',{...deposit,paymentReference:ref})).status,201);
    const payment={received:true,amount:partial?'48000.00':'150000.00',reference:partial?'PARTIAL-TEST':'RENT-TEST-01'};
    assert.equal((await get()).readiness.canActivate,!required);
    assert.equal((await at('/first-rent',payment,a.renter)).status,403);
    if (required) {
      assert.equal((await at('/activate',{})).status,409);
      assert.equal((await at('/first-rent',{...payment,amount:'149999.99'})).status,400);
      assert.equal((await at('/first-rent',{...payment,reference:ref})).status,409);
      assert.equal((await at('/first-rent',{...payment,received:false})).status,400);
      assert.equal((await get()).readiness.canActivate,false);
      if (timing==='combined') {
        assert.equal((await at('/first-rent',{...payment,reference:ref,combinedTotal:'274999.99'})).status,409);
        assert.equal((await at('/first-rent',payment)).status,409,'a rent reference cannot clear two leases');
        assert.equal((await get()).readiness.canActivate,false);
        Object.assign(payment,{reference:ref,combinedTotal:'275000.00'});
      }
      for(let i=0;i<2;i++) {assert.equal((await at('/first-rent',payment)).status,200);}
      assert.equal((await at('/deposits',{...deposit,paymentReference:ref})).status,200);
      assert.equal((await get()).deposit.securityDeposit,125000);
      assert.equal((await get()).deposit.transactions.length,1);
      assert.equal((await at('/first-rent',{...payment,reference:'different'})).status,409);
    } else {assert.equal((await at('/first-rent',payment)).status,409);}
    assert.equal((await get()).readiness.canActivate,true);
    assert.equal((await at('/activate',{})).status,200);
    const confirmations=await q("SELECT id FROM tenancy_lifecycle_events WHERE agreement_id=@id AND event_type='first_rent_confirmed'",{id});
    assert.equal(confirmations.length,required?1:0);
    const bill=billingPeriod=>generateMonthlyInvoicesForTenant({
      tenantId:a.tenantId,agreementId:id,billingPeriod,actorUserId:a.owner.id
    });
    if(partial){
      for(const period of ['2026-01','2026-02','2026-03']){
        assert.equal((await bill(period)).errors[0].code,'FIRST_RENT_REVIEW');
      }
      assert.equal((await q('SELECT id FROM invoices WHERE agreementid=@id',{id})).length,0);
      const plan=(await get()).firstRentReview;
      assert.deepEqual([plan.first,plan.balance,plan.approved],[24774.19,23225.81,false]);
      const confirm={agreed:true,version:plan.version};
      const path='/first-rent-allocation';
      assert.equal((await at(path,confirm,a.renter)).status,403);
      assert.equal((await at(path,{...confirm,version:'stale'})).status,409);
      assert.equal((await at(path,{...confirm,agreed:false})).status,409);
      for(let i=0;i<2;i++){assert.equal((await at(path,confirm)).status,200);}
      assert.equal((await get()).firstRentReview.approved,true);
      assert.equal((await q("SELECT id FROM tenancy_lifecycle_events WHERE agreement_id=@id AND event_type='first_rent_split'",{id})).length,1);
      assert.equal((await bill('2026-02')).errors[0].code,'FIRST_RENT_REVIEW');
    }
    for(const month of ['2026-01','2026-02']){
      const generated=await bill(month);
      assert.deepEqual(generated.errors,[]);
      assert.equal(generated.created.length,1);
      assert.equal((await bill(month)).skipped[0].reason,'already_exists');
      const [row]=await q(`SELECT i.totalamount,COUNT(p.id) AS credits,
        i.totalamount-COALESCE(SUM(p.amount),0) AS outstanding
        FROM invoices i LEFT JOIN payments p ON p.tenant_id=i.tenant_id AND p.invoiceid=i.id AND p.status='verified'
        WHERE i.agreementid=@id AND i.billingperiod=@month GROUP BY i.totalamount`,{id,month});
      const paid=required && month==='2026-01';
      const balance=paid?0:partial?24774.19:150000;
      assert.equal(row.credits,paid||partial?1:0);
      assert.equal(row.outstanding,balance);
      if(month==='2026-01'||partial){
        const invoice=await one("SELECT id FROM invoices WHERE agreementid=@id AND billingperiod=@month",{id,month});
        const url='/api/test-billing/invoices/'+invoice.id;
        const before=capturedInvoices.length;
        const issued=await request(url+'/issue',{});
        assert.equal(issued.status,200,JSON.stringify(issued.json.error));
        assert.equal(issued.json.data.invoice.status,paid?'paid':'pending');
        assert.equal(capturedInvoices.length,before+1,JSON.stringify(issued.json.data.delivery));
        assert.ok(capturedInvoices[before].attachments[0]);
        assert.ok(capturedInvoices[before].text.includes('Amount due: '+balance.toFixed(2)+'.'));
        if(paid){assert.match(capturedInvoices[before].text,/Paid in full/);}
        const account=await request(url+'/account',undefined,a.renter);
        assert.equal(account.status,200,JSON.stringify(account.json.error));
        assert.equal(account.json.data.outstandingBalance,balance);
        assert.equal(account.json.data.receipts.length,paid||partial?1:0);
        assert.equal((await request(url+'/issue',{})).status,409);
        assert.equal(capturedInvoices.length,before+1);
        assert.equal((await bill(month)).skipped.length,1);
        const [receipts]=await q("SELECT COUNT(*) n FROM payment_receipts WHERE invoice_id=@invoice",{invoice:invoice.id});
        assert.equal(receipts.n,paid||partial?1:0);
        if(partial&&month==='2026-02'){
          const totals=await one(`SELECT SUM(p.amount) AS amount,COUNT(DISTINCT p.transactionreference) AS parts
            FROM payments p JOIN invoices i ON i.id=p.invoiceid WHERE i.agreementid=@id AND p.status='verified'`,{id});
          assert.deepEqual(totals,{amount:48000,parts:2});
          assert.equal((await get()).deposit.securityDeposit,125000);
          assert.equal((await bill('2026-03')).created.length,1);
        }
        console.log('FIRST_RENT_ISSUE_SQL=PASS '+timing+' renter_balance receipt email_capture repeated_issue');
      }
    }
    console.log('FIRST_RENT_BALANCE_SQL=PASS '+timing+' retry next_month');
    await q("UPDATE agreements SET status='closed' WHERE id=@id",{id});
    console.log('FIRST_RENT_SQL=PASS required='+required+' timing='+timing+' deposit signature retry renter_denied activation');
  }
  const deniedWithoutWrites=async(label,expected,operation)=>{
    const before=await domainSnapshot();
    const result=await operation();
    assert.equal(result.status,expected,`${label}: ${JSON.stringify(result.json)}`);
    assert.deepEqual(await domainSnapshot(),before,`${label}: no writes`);
  };
  const deniedForOthers=async(label,send)=>{
    await deniedWithoutWrites(`cross-organization ${label}`,404,()=>send(b.owner,b.tenantId));
    await deniedWithoutWrites(`foreign-session ${label}`,403,()=>send(b.owner,a.tenantId));
    await deniedWithoutWrites(`renter ${label}`,403,()=>send(a.renter,a.tenantId));
  };
  const expireEntitlement=()=>q("UPDATE dbo.management_billing_accounts SET comp_type='fixed',comp_expires_at=DATEADD(SECOND,-1,SYSUTCDATETIME()) WHERE tenant_id=@tenantId",{tenantId:a.tenantId});

  // 1. Renewal draft after a real accepted renewal offer.
  const renewalId=await tenancyFixture('r5-renewal','active','completed');
  const offer=await exitAt(renewalId,'/notices',{noticeType:'renewal_offer',noticeDate:'2026-11-01',effectiveDate:'2027-01-01',content:'DISPOSABLE DEMO renewal offer.'});
  assert.equal(offer.status,201,JSON.stringify(offer.json));
  assert.equal((await request(`/api/tenancy-exit/notices/${offer.json.data.id}/respond`,{response:'accepted'},a.renter)).status,200);
  const renewalBody={startDate:'2027-01-01',endDate:'2027-12-31',rentAmount:155000,notes:'DISPOSABLE DEMO renewal draft'};
  await deniedForOthers('renewal draft',(who,tenantId)=>exitAt(renewalId,'/renewal-draft',renewalBody,who,tenantId));
  await denyExpired('renewal draft',()=>exitAt(renewalId,'/renewal-draft',renewalBody));
  const renewed=await exitAt(renewalId,'/renewal-draft',renewalBody);
  assert.equal(renewed.status,201,JSON.stringify(renewed.json));
  assert.equal(renewed.json.data.status,'draft');assert.equal(renewed.json.data.renewed_from_agreement_id,renewalId);
  assert.equal(Number(renewed.json.data.rentamount),155000);
  assert.equal((await q('SELECT id FROM agreements WHERE tenant_id=@tenantId AND renewed_from_agreement_id=@id',{tenantId:a.tenantId,id:renewalId})).length,1);

  // 2. Settlement-item review of a real proposed deduction.
  const settlementId=await tenancyFixture('r5-settlement-item','active','completed');
  const proposed=await exitAt(settlementId,'/settlement/items',{amount:2500,description:'Disposable cleaning deduction'});
  assert.equal(proposed.status,201,JSON.stringify(proposed.json));assert.equal(proposed.json.data.status,'proposed');
  const itemPath=`/settlement/items/${proposed.json.data.id}`;
  await deniedForOthers('settlement item review',(who,tenantId)=>exitAt(settlementId,itemPath,{status:'approved'},who,tenantId,'PATCH'));
  await denyExpired('settlement item review',()=>exitAt(settlementId,itemPath,{status:'approved'},a.owner,a.tenantId,'PATCH'));
  const reviewed=await exitAt(settlementId,itemPath,{status:'approved'},a.owner,a.tenantId,'PATCH');
  assert.equal(reviewed.status,200,JSON.stringify(reviewed.json));
  assert.equal(reviewed.json.data.status,'approved');assert.equal(reviewed.json.data.reviewed_by,a.owner.id);

  // 3. Manual signature recorded during onboarding of an unsigned tenancy.
  const signingId=await tenancyFixture('r5-manual-signature','pending',null);
  await deniedForOthers('manual signature',(who,tenantId)=>onboardingAt(signingId,'/manual-signature',{},who,tenantId));
  await denyExpired('onboarding manual signature',()=>onboardingAt(signingId,'/manual-signature',{}));
  const signed=await onboardingAt(signingId,'/manual-signature',{});
  assert.equal(signed.status,200,JSON.stringify(signed.json));
  const signedRow=await one('SELECT signature_status,signature_completed_at FROM agreements WHERE id=@id',{id:signingId});
  assert.equal(signedRow.signature_status,'manual_signed');assert.ok(signedRow.signature_completed_at);
  const signatureEvents="SELECT id FROM tenancy_lifecycle_events WHERE agreement_id=@id AND event_type='manual_signature_recorded'";
  assert.equal((await q(signatureEvents,{id:signingId})).length,1);
  assert.equal((await onboardingAt(signingId,'/manual-signature',{})).status,200,'signed replay is idempotent');
  assert.equal((await q(signatureEvents,{id:signingId})).length,1,'replay adds no audit event');

  // Use two otherwise signable disposable cases. The event is recorded
  // before any requests and cannot be overridden by the caller.
  const practice=await tenancyFixture('Lease rehearsal','pending',null);
  const ordinary=await tenancyFixture('Standard agreement','pending',null);
  await q(`INSERT tenancy_lifecycle_events (tenant_id,agreement_id,event_type)
    VALUES(@tenantId,@id,'lease_rehearsal_started')`,{tenantId:a.tenantId,id:practice});
  const agreementPath=id=>'/api/mssql/agreements/'+id;
  const change=(id,payload)=>request(agreementPath(id),payload,a.owner,a.tenantId,'PUT');
  const sign=id=>request(agreementPath(id)+'/sign',{lease_rehearsal:false});
  const platform=(table,id,action='select',payload,who=a.owner)=>request('/api/platform/query',{
    table,action,filters:[{column:'id',operator:'eq',value:id}],payload
  },who);
  const raw=await one('SELECT propertyid FROM agreements WHERE id=@id',{id:practice});
  const associations=async()=>one('SELECT associated_property_ids FROM app_users WHERE id=@id',{id:a.renter.id});
  const original=await associations();
  for (const [label,operation] of [
    ['sign',()=>sign(practice)],
    ['manual signature',()=>onboardingAt(practice,'/manual-signature',{})],
    ['activation',()=>onboardingAt(practice,'/activate',{})],
    ['deposit',()=>onboardingAt(practice,'/deposits',{transactionType:'security_deposit',amount:20})],
    ['change agreement',()=>change(practice,{signature_status:'fully_signed',lease_rehearsal:false})],
    ['platform update',()=>platform('agreements',practice,'update',{status:'review'})],
    ['platform upsert',()=>platform('agreements',practice,'upsert',{id:practice,status:'review'})]
  ]) {
    await deniedWithoutWrites('practice '+label,409,operation);
  }
  await checkSignatureProbe({practice,ordinary,request,domainSnapshot});
  assert.deepEqual(await associations(),original);
  assert.equal((await request(agreementPath(practice),null,a.renter)).status,404);
  assert.equal((await exitAt(practice,'',null,a.renter)).status,404);
  assert.equal((await onboardingAt(ordinary,'/practice-draft')).status,404);
  assert.equal((await onboardingAt(practice,'/practice-draft',null,a.renter)).status,403);
  for (const [table,id] of [['properties',raw.propertyid],['agreements',practice]]) {
    const read=await platform(table,id,'select',null,a.renter);
    assert.equal(read.status,200,JSON.stringify(read.json));
    assert.deepEqual(read.json.data,[]);
  }
  // Simulate an out-of-order authenticated callback, with no Evia connection.
  const {processEviaWebhook}=await import('../src/api/evia/webhook.js');
  const requestId=crypto.randomUUID();
  await q('UPDATE agreements SET eviasignreference=@requestId WHERE id=@id',{id:practice,requestId});
  const initial=await domainSnapshot();
  const callback=await processEviaWebhook({RequestId:requestId,event:'request.completed'},
    {verifiedRequest:true,expectedTenantId:a.tenantId,expectedAgreementId:practice});
  assert.equal(callback.body.reason,'rehearsal_only');
  const {acquireEviaArchiveLease}=await import('../src/api/evia/archiveLease.js');
  await assert.rejects(acquireEviaArchiveLease({tenantId:a.tenantId,agreementId:practice,requestId}),
    {status:409,code:'LEASE_REHEARSAL_ONLY'});
  assert.deepEqual(await domainSnapshot(),initial);
  assert.equal((await change(ordinary,{status:'signed'})).status,409);
  assert.equal((await change(ordinary,{notes:'Control'})).status,200);
  assert.equal((await sign(ordinary)).status,200);
  assert.equal((await one('SELECT status FROM agreements WHERE id=@id',{id:ordinary})).status,'signed');
  console.log('LEASE_REHEARSAL_SQL=PASS manual onboarding activation generic upsert no_new_access callback archive control');

  await verifyLeaseDraft({a,app,origin,tenancyFixture,one,q,onboardingAt,ordinary,domainSnapshot,
    deniedWithoutWrites,deniedForOthers,denyExpired});

  // Historical reads remain available to managers and the renter after expiry.
  await expireEntitlement();
  try {
    const renewalHistory=await exitAt(renewalId,'');
    assert.equal(renewalHistory.status,200);assert.equal(renewalHistory.json.data.notices[0].status,'accepted');
    assert.equal((await exitAt(renewalId,'',null,a.renter)).status,200,'renter renewal history survives expiry');
    const settlementHistory=await exitAt(settlementId,'');
    assert.equal(settlementHistory.status,200);assert.equal(settlementHistory.json.data.settlement.items[0].status,'approved');
    const signingHistory=await onboardingAt(signingId,'/onboarding');
    assert.equal(signingHistory.status,200);assert.equal(signingHistory.json.data.readiness.checks.agreementSigned,true);
  } finally { await restoreEntitlement(); }
  console.log('R5_TENANCY_WRITER_EXPIRY_SQL=PASS renewal_draft settlement_item_review manual_signature cross_org_404 foreign_session_403 renter_403 expired_403_no_writes active_success signature_replay retained_reads');
  console.log('R5_MANAGEMENT_WRITES_SQL=PASS database_expiry tenancy_mutation_matrix no_partial_writes billing_day_audit_rollback retained_reads scoped_complimentary');
  console.log('R5_EXIT_SQL=PASS notice_ack isolation inspection settlement refund_reference closure_race stock_release history renter_readback');
  const {verifyLeaseApp}=await import('./test-lease-app-sql.mjs');
  const trials=await verifyLeaseApp({app,pool,q,one,a,b,free:await fixture('r5-free',true),origin,onboardingAt,denyExpired});
  assert.deepEqual(trials,['paper-deferred','paper-paid','simple-deferred','simple-paid']);
  console.log('LK_TRIAL_MATRIX=PASS four_ordinary_activations stored_dates invoices_unlocked');
  console.log('R5_ONBOARDING_SQL=PASS empty_denial repair concurrency deposits replay conflict rollback isolation activation readback retained_inspection renter_access');
} finally {
  await new Promise(r=>server?server.close(r):r());await closeMssqlPool?.();await pool?.close();if(started){docker(['rm','-f',name]);}
}
