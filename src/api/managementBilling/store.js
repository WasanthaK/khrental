import {hasLiveHistory} from './liveAdmission.js';
import {customerCompQuery,readCustomerComp} from './customerComplimentary.js';
import {annualEnrollmentEstimates} from './commercialAnnualRates.js';
import {baseMinor} from './liveCatalog.js';
import {liveWorkspace} from './liveStripe.js';
import {billingClock} from './clock.js';
import crypto from 'node:crypto';
import {resolveRegisteredPhoto,trustedPhotoOrigins} from '../publicListings/sourceImages.js';
import {getMssqlPool, sql} from '../mssql/pool.js';
import {runQuery} from '../mssql/query.js';
import {BILLING_ACCOUNT, BILLING_PRICE, hash, problem, identifier, dwellingInventory, stagedStock, cessationBlockers, reason as decisionReason, complimentaryChange, entitlement,restorationPolicy,splitPolicy,splitUnits, managementWriteEnforced} from './contract.js';

// The caller must supply its mutation transaction, never an independent pool
// read. Hold the account row through commit so revoke/reconciliation cannot
// race a previously admitted write. Evaluate expiry using the database clock.
// Return true only on a verified entitlement. The legacy unenforced path may
// proceed as before, but cannot serve as proof of a plan for a new feature.
export const assertManagementWrite = async ({tenantId, transaction, env = process.env}) => {
  const live=liveWorkspace(tenantId,env);
  const sandbox=managementWriteEnforced(tenantId,env);
  if (!live&&!sandbox&&env.MANAGEMENT_LK_LIVE_RECEIVER_ENABLED!=='true'&&env.MANAGEMENT_BILLING_SCHEMA_READY!=='true') {return;}
  if (env.MANAGEMENT_BILLING_SCHEMA_READY !== 'true' || !(transaction instanceof sql.Transaction)) {
    throw problem(503, 'BILLING_ACCESS_UNAVAILABLE', 'Management access could not be verified. Try again later.');
  }
  const request = new sql.Request(transaction);
  request.input('tenantId', sql.UniqueIdentifier, tenantId);
  const comp=(await request.query(customerCompQuery)).recordset?.[0];
  if(comp?.active){return true;}
  if(comp&&!live){throw problem(403,'MANAGEMENT_READ_ONLY','Complimentary management access has ended. Existing records remain available.');}
  const subscribed=live||Boolean((await request.query(`IF OBJECT_ID('dbo.management_live_orders','U') IS NOT NULL
    SELECT TOP 1 id FROM dbo.management_live_orders WITH (HOLDLOCK)
    WHERE tenant_id=@tenantId AND (subscription_id IS NOT NULL OR risk_hold=1)`)).recordset?.length);
  if(!subscribed&&!sandbox){return;}
  if(subscribed){
    const result=await request.query(`SELECT id FROM dbo.management_live_orders WITH (UPDLOCK,HOLDLOCK)
      WHERE tenant_id=@tenantId AND closed_at IS NULL AND risk_hold=0 AND
      (paid_through>SYSUTCDATETIME() OR (paid_through IS NOT NULL AND grace_started_at<=SYSUTCDATETIME()
      AND DATEADD(day,7,grace_started_at)>SYSUTCDATETIME()))`);
    if(!result.recordset.length){throw problem(403,'MANAGEMENT_READ_ONLY','A verified live payment is required for management.');}
    return true;
  }
  const account = (await request.query(`SELECT *, SYSUTCDATETIME() AS entitlement_checked_at
    FROM dbo.management_billing_accounts WITH (UPDLOCK, HOLDLOCK)
    WHERE tenant_id=@tenantId`)).recordset[0];
  if (account && (account.stripe_account_id !== BILLING_ACCOUNT ||
      !(account.entitlement_checked_at instanceof Date) || !Number.isFinite(account.entitlement_checked_at.getTime()))) {
    throw problem(503, 'BILLING_ACCESS_UNAVAILABLE', 'Management access could not be verified. Try again later.');
  }
  if (!entitlement(account, account?.entitlement_checked_at.getTime()).management) {
    throw problem(403, 'MANAGEMENT_READ_ONLY', 'Management is read-only. Ask your organization administrator to review subscription access. Existing records remain available.');
  }
  return true;
};

// Use for writers that previously issued standalone SQL statements. The
// entitlement lock and every domain/audit write share one commit boundary.
export const withManagementWrite = async ({tenantId, action}) => {
  const transaction = new sql.Transaction(await getMssqlPool());
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    await assertManagementWrite({tenantId, transaction});
    const result = await action(transaction);
    await transaction.commit();
    return result;
  } catch (error) {
    await transaction.rollback().catch(() => {});
    throw error;
  }
};

export const runManagementQuery = (statement, params, tenantId = params.tenantId) => withManagementWrite({
  tenantId,
  action: transaction => runQuery(statement, params, transaction)
});

export const runSingleManagementQuery = async (statement, params) =>
  (await runManagementQuery(statement, params))[0] || null;

export const createBillingStore = ({getPool = getMssqlPool,env=process.env,clock=billingClock} = {}) => {
  const validateImages=(records,tenantId)=>{
    for(const {payload} of records){
      for(let index=0;index<(payload.images?.length||0);index++){
        try{resolveRegisteredPhoto(payload.images,index,tenantId,{allowedOrigins:trustedPhotoOrigins(env),allowPrivateGif:true});}
        catch{throw problem(400,'BILLING_STOCK_IMAGE','Property images must belong to this workspace’s private property storage.');}
      }
    }
  };
  const stagingEnabled=()=>env.MANAGEMENT_INVENTORY_SCHEMA_READY==='true';
  // Once controls are recorded, keep readiness on across application rollback.
  const cessationEnabled=()=>env.MANAGEMENT_CESSATION_SCHEMA_READY==='true';
  const query = async (connection, statement, params = {}) => {
    const request = connection instanceof sql.Transaction ? new sql.Request(connection) : connection.request();
    for (const [key,value] of Object.entries(params)) {request.input(key,value);}
    return (await request.query(statement)).recordset || [];
  };
  const read = async (statement, params) => query(await getPool(), statement, params);
  const customerComp = tenantId => readCustomerComp(read,tenantId);
  const locked = async (resource, action) => {
    // SQL UUIDs and HTTP UUIDs can differ in casing, but sp_getapplock
    // compares resource names as binary text even on case-insensitive databases.
    // Preserve non-tenant namespaces (for example pricing:LK) unchanged.
    const lockResource=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(resource)?resource.toLowerCase():resource;
    const tx = new sql.Transaction(await getPool());
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      await query(tx, `DECLARE @result INT;
        EXEC @result=sys.sp_getapplock @Resource=@resource,@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=10000;
        IF @result<0 THROW 51000,'Billing operation is busy; retry.',1;`, {resource:`management-billing:${lockResource}`});
      const q = (statement, params) => query(tx, statement, params);
      const result = await action(q);
      await tx.commit();
      return result;
    } catch (error) { await tx.rollback().catch(()=>{}); throw error; }
  };
  const account = async (tenantId, q = read) => (await q('SELECT * FROM dbo.management_billing_accounts WHERE tenant_id=@tenantId',{tenantId}))[0] || null;
  const assertActor = async(q,tenantId,actorId)=>{
    const allowed=await q(`SELECT TOP 1 m.id FROM dbo.tenant_memberships m
      JOIN dbo.app_users u ON u.id=m.app_user_id JOIN dbo.tenants t ON t.id=m.tenant_id
      WHERE m.tenant_id=@tenantId AND m.app_user_id=@actorId AND LOWER(m.role)='admin'
      AND LOWER(COALESCE(m.status,'active'))='active' AND LOWER(COALESCE(u.status,'active'))='active'
      AND LOWER(t.status)='active'`,{tenantId,actorId});
    if(!allowed.length) {throw problem(403,'BILLING_ADMIN_REQUIRED','The workspace administrator membership is no longer active.');}
  };
  const audit = (q, {tenantId=null,actorId=null,action,resourceId,previous=null,current,reason}) =>
    q(`INSERT INTO dbo.management_billing_audit(tenant_id,actor_id,action,resource_id,previous_hash,current_hash,reason)
      VALUES(@tenantId,@actorId,@action,@resourceId,@previous,@current,@reason)`,
    {tenantId,actorId,action,resourceId,previous:previous === null ? null : hash(previous),current:hash(current),reason});
  const preferenceSchemaReady=async q=>Boolean((await q(
    "SELECT COL_LENGTH('dbo.management_owner_enrollment_preferences','payment_plan') AS available"))[0]?.available);
  const readPreference=async(tenantId,q)=>(await q(`SELECT market,payment_plan AS [plan],version
    FROM dbo.management_owner_enrollment_preferences WHERE tenant_id=@tenantId`,{tenantId}))[0]??null;
  const ownerEnrollment=async(tenantId,inventory=[])=>{
    if(!await preferenceSchemaReady(read)){return null;}
    const choice=await readPreference(tenantId,read);
    const properties=await read('SELECT id,country_code FROM dbo.properties WHERE tenant_id=@tenantId',{tenantId});
    const countries=[...new Set(properties.map(p=>p.country_code).filter(Boolean))];
    return {choice,suggestedMarket:choice?.market??(countries.length===1?countries[0]:null),lkMonthlyBaseMinor:baseMinor,
      annualRates:await annualEnrollmentEstimates(read,tenantId,inventory,properties)};
  };
  const pendingOwnerEnrollments=async()=>{
    if(!await preferenceSchemaReady(read)){
      throw problem(503,'ENROLLMENT_UNAVAILABLE','Enrollment preferences are temporarily unavailable. Try again later.');
    }
    const rows=await read(`SELECT t.id AS workspaceId,COALESCE(NULLIF(TRIM(t.name),''),t.slug) AS workspaceName,
      p.market,p.payment_plan AS [plan],p.updated_at AS savedAt
      FROM dbo.management_owner_enrollment_preferences p
      JOIN dbo.tenants t ON t.id=p.tenant_id
      WHERE t.status='active' AND NOT EXISTS (
        SELECT 1 FROM dbo.management_billing_accounts a WHERE a.tenant_id=p.tenant_id
      )
      ORDER BY p.updated_at DESC,t.id`);
    const [schema]=await read("SELECT OBJECT_ID('dbo.management_customer_comps','U') AS ready");
    const comps=schema?.ready?await read('SELECT tenant_id FROM dbo.management_customer_comps'):[];
    const [liveSchema]=await read("SELECT OBJECT_ID('dbo.management_live_orders','U') AS ready");
    const orders=liveSchema?.ready?await read('SELECT DISTINCT tenant_id FROM dbo.management_live_orders'):[];
    const pilotIds=new Set([...orders,...comps].map(row=>identifier(row.tenant_id)));
    return rows.filter(row=>!liveWorkspace(row.workspaceId,env)&&!pilotIds.has(identifier(row.workspaceId)));
  };
  const saveEnrollmentChoice=async({tenantId,actorId,market,plan,expectedVersion})=>{
    if(!['LK','BN'].includes(market)||!['monthly_card','annual_transfer'].includes(plan)||
       !Number.isSafeInteger(expectedVersion)||expectedVersion<0){
      throw problem(400,'ENROLLMENT_CHOICE_INVALID','Choose a billing country and payment option.');
    }
    return locked(tenantId,async q=>{
      await assertActor(q,tenantId,actorId);
      if(liveWorkspace(tenantId,env)||await account(tenantId,q)||await readCustomerComp(q,tenantId)||await hasLiveHistory(q,tenantId)){
        throw problem(409,'ENROLLMENT_STATE_CHANGED','Billing has already been set up. Review the current subscription.');
      }
      if(!await preferenceSchemaReady(q)){
        throw problem(503,'ENROLLMENT_UNAVAILABLE','Enrollment preferences are temporarily unavailable. Try again later.');
      }
      const previous=await readPreference(tenantId,q);
      if(previous?.market===market&&previous.plan===plan){return previous;}
      if((previous?.version??0)!==expectedVersion){
        throw problem(409,'ENROLLMENT_CHOICE_CHANGED','Another administrator changed this preference. Review the saved choice and try again.');
      }
      const version=expectedVersion+1;
      const params={tenantId,actorId,market,plan,version};
      if(previous){
        await q(`UPDATE dbo.management_owner_enrollment_preferences SET market=@market,payment_plan=@plan,
          version=@version,updated_by=@actorId,updated_at=SYSUTCDATETIME() WHERE tenant_id=@tenantId`,params);
      }else{
        await q(`INSERT dbo.management_owner_enrollment_preferences(tenant_id,market,payment_plan,version,updated_by)
          VALUES(@tenantId,@market,@plan,@version,@actorId)`,params);
      }
      const current={market,plan,version};
      await audit(q,{tenantId,actorId,action:'enrollment.preference_saved',resourceId:tenantId,previous,current,
        reason:'Workspace administrator saved a payment preference before activation.'});
      return current;
    });
  };
  const pendingStock=async(tenantId,q=read)=>stagingEnabled()?q(`SELECT * FROM dbo.management_inventory_staging
    WHERE tenant_id=@tenantId AND status='pending' ORDER BY id`,{tenantId}):[];
  const inventory = async (tenantId, q = read, {includePending=false,stageIds=null,restoreControlIds=[],splitRecords=[]}={}) => {
    const properties = await q('SELECT id,tenant_id,name,propertytype FROM dbo.properties WHERE tenant_id=@tenantId',{tenantId});
    // Deliberately includes malformed cross-tenant child relationships so the contract rejects them.
    const units = await q(`SELECT u.id,u.tenant_id,u.propertyid,u.unitnumber FROM dbo.property_units u
      JOIN dbo.properties p ON p.id=u.propertyid WHERE p.tenant_id=@tenantId`,{tenantId});
    // Preview uses the same SQL UUID representation as the activated rows.
    // Keep existing inventory hashes stable for already prepared operations.
    for(const payload of splitRecords){
      const projected=await q('SELECT CAST(@id AS UNIQUEIDENTIFIER) AS id,CAST(@tenantId AS UNIQUEIDENTIFIER) AS tenant_id,CAST(@propertyId AS UNIQUEIDENTIFIER) AS propertyid,@label AS unitnumber',
        {id:payload.id,tenantId,propertyId:payload.propertyid,label:payload.unitnumber});
      units.push(projected[0]);
    }
    if(cessationEnabled()){
      const controls=await q("SELECT id,property_id,unit_id FROM dbo.management_inventory_controls WHERE tenant_id=@tenantId AND state='ceased'"+(restorationEnabled()?" AND restored_at IS NULL":''),{tenantId});
      for(const property of properties){if(controls.filter(c=>!restoreControlIds.includes(String(c.id).toLowerCase())).some(c=>!c.unit_id&&String(c.property_id).toLowerCase()===String(property.id).toLowerCase())){property.management_state='ceased';}}
      for(const unit of units){if(controls.filter(c=>!restoreControlIds.includes(String(c.id).toLowerCase())).some(c=>c.unit_id&&String(c.unit_id).toLowerCase()===String(unit.id).toLowerCase())){unit.management_state='ceased';}}
    }
    const staged=includePending?(await pendingStock(tenantId,q)).filter(row=>!stageIds||stageIds.includes(String(row.id).toLowerCase())):[];
    staged.sort((a,b)=>a.kind===b.kind?String(a.id).localeCompare(String(b.id)):a.kind==='property'?-1:1);
    for(const row of staged){
      const payload=JSON.parse(row.payload_json);
      if(row.payload_hash!==hash(payload)||String(payload.id).toLowerCase()!==String(row.id).toLowerCase())
        {throw problem(409,'BILLING_STOCK_CHANGED','Prepared stock needs review before continuing.');}
      if(row.kind==='property'){properties.push({...payload,tenant_id:tenantId});}
      else{
        const parent=properties.find(p=>String(p.id).toLowerCase()===payload.propertyid);
        const stagedParent=staged.some(s=>s.kind==='property'&&String(s.id).toLowerCase()===payload.propertyid);
        // Split/restoration timing is a separate governed transition. Adding a
        // child must never silently replace an existing whole managed dwelling.
        if(!parent||(!stagedParent&&!units.some(u=>String(u.propertyid).toLowerCase()===payload.propertyid)))
          {throw problem(409,'BILLING_STOCK_PARENT','Choose an existing multi-unit property or prepare the new building and its units together.');}
        units.push({...payload,tenant_id:tenantId});
      }
    }
    const items=dwellingInventory({tenantId,properties,units});
    if(!staged.length){return items;}
    for(const row of staged){
      const payload=JSON.parse(row.payload_json),propertyId=row.kind==='property'?payload.id:payload.propertyid;
      if(!items.some(item=>String(item.propertyId).toLowerCase()===propertyId))
        {throw problem(409,'BILLING_STOCK_PARENT','Prepared units must belong to a residential property in this organization.');}
    }
    const stagedRecords=staged.map(row=>({id:String(row.id).toLowerCase(),hash:row.payload_hash}));
    return items.map((item,index)=>index===0?{...item,stagedRecords}:item);
  };
  const stageStock=({tenantId,actorId,records,reason})=>{
    if(!stagingEnabled()){throw problem(503,'BILLING_STOCK_UNAVAILABLE','Preparing additions is not available yet.');}
    const normalized=stagedStock(records);
    validateImages(normalized,tenantId);
    const note=decisionReason(reason);
    return locked(tenantId,async q=>{
      await assertActor(q,tenantId,actorId);
      const enrolled=await account(tenantId,q);
      if(enrolled&&normalized.some(r=>r.kind==='property'&&r.payload.country_code!==enrolled.market))
        {throw problem(409,'BILLING_STOCK_MARKET','Prepare stock in the workspace’s enrolled billing market.');}
      if((await q(`SELECT TOP 1 id FROM dbo.management_billing_commands WHERE tenant_id=@tenantId AND status='pending'`,{tenantId})).length)
        {throw problem(409,'BILLING_COMMAND_PENDING','Finish the pending billing operation before preparing more stock.');}
      let changed=false;
      for(const {kind,payload} of normalized){
        const existing=(await q('SELECT * FROM dbo.management_inventory_staging WHERE id=@id',{id:payload.id}))[0];
        if(existing){
          if(String(existing.tenant_id).toLowerCase()!==tenantId.toLowerCase()||existing.kind!==kind||existing.payload_hash!==hash(payload))
            {throw problem(409,'BILLING_STOCK_CONFLICT','This record identifier already belongs to different stock.');}
          if(existing.status==='withdrawn'){throw problem(409,'BILLING_STOCK_WITHDRAWN','This prepared record was withdrawn. Prepare a new record to continue.');}
          continue;
        }
        if((await q(`SELECT id FROM dbo.properties WHERE id=@id UNION ALL SELECT id FROM dbo.property_units WHERE id=@id`,{id:payload.id})).length)
          {throw problem(409,'BILLING_STOCK_CONFLICT','This property or unit already exists.');}
        await q(`INSERT INTO dbo.management_inventory_staging(id,tenant_id,kind,payload_json,payload_hash,created_by)
          VALUES(@id,@tenantId,@kind,@payload,@digest,@actorId)`,
        {id:payload.id,tenantId,kind,payload:JSON.stringify(payload),digest:hash(payload),actorId});
        changed=true;
      }
      if((await pendingStock(tenantId,q)).length>1000){throw problem(409,'BILLING_STOCK_LIMIT','Review the pending additions before preparing more stock.');}
      await inventory(tenantId,q,{includePending:true});
      if(changed){await audit(q,{tenantId,actorId,action:'inventory.staged',resourceId:normalized[0].payload.id,
        current:normalized.map(r=>({id:r.payload.id,kind:r.kind,hash:hash(r.payload)})),reason:note});}
      return {prepared:normalized.map(r=>r.payload.id),status:'pending'};
    });
  };
  const withdrawStock=({tenantId,actorId,ids,reason})=>{
    if(!stagingEnabled()){throw problem(503,'BILLING_STOCK_UNAVAILABLE','Preparing additions is not available yet.');}
    if(!Array.isArray(ids)||!ids.length||ids.length>1000){throw problem(400,'BILLING_STOCK_INVALID','Choose the prepared records to withdraw.');}
    const selected=[...new Set(ids.map(identifier))],note=decisionReason(reason);
    return locked(tenantId,async q=>{
      await assertActor(q,tenantId,actorId);
      if((await q(`SELECT TOP 1 id FROM dbo.management_billing_commands WHERE tenant_id=@tenantId AND status='pending'`,{tenantId})).length)
        {throw problem(409,'BILLING_COMMAND_PENDING','Finish the pending billing operation before withdrawing prepared stock.');}
      const current=await account(tenantId,q),snapshot=JSON.parse(current?.inventory_json||'[]');
      const bound=snapshot[0]?.stagedRecords?.some(ref=>selected.includes(ref.id));
      if(bound&&(await q(`SELECT TOP 1 id FROM dbo.management_billing_commands WHERE tenant_id=@tenantId AND kind='checkout' AND status='completed'`,{tenantId})).length)
        {throw problem(409,'BILLING_STOCK_CHECKOUT_PENDING','Checkout already includes this stock. Resolve that checkout before withdrawing it.');}
      let changed=false;
      for(const id of selected){
        const row=(await q('SELECT * FROM dbo.management_inventory_staging WHERE id=@id AND tenant_id=@tenantId',{id,tenantId}))[0];
        if(!row){throw problem(404,'BILLING_STOCK_NOT_FOUND','Prepared stock was not found in this workspace.');}
        if(row.status==='promoted'){throw problem(409,'BILLING_CESSATION_REQUIRED','Managed stock requires management-cessation checks. It has not been removed.');}
        if(row.status==='withdrawn'){continue;}
        await q(`UPDATE dbo.management_inventory_staging SET status='withdrawn',withdrawn_at=SYSUTCDATETIME() WHERE id=@id AND tenant_id=@tenantId`,{id,tenantId});
        changed=true;
      }
      const remaining=await inventory(tenantId,q,{includePending:true});
      if(bound){await q('UPDATE dbo.management_billing_accounts SET inventory_json=@inventory,version=version+1 WHERE tenant_id=@tenantId',
        {tenantId,inventory:JSON.stringify(remaining)});}
      if(changed){await audit(q,{tenantId,actorId,action:'inventory.withdrawn',resourceId:selected[0],current:{ids:selected},reason:note});}
      return {withdrawn:selected};
    });
  };
  const promoteStock=async(q,{tenantId,snapshot,commandId})=>{
    const refs=snapshot?.[0]?.stagedRecords;
    if(!refs?.length){return;}
    if(!stagingEnabled()){throw problem(503,'BILLING_STOCK_UNAVAILABLE','Prepared stock confirmation is not available yet.');}
    const command=(await q(`SELECT id FROM dbo.management_billing_commands WHERE id=@commandId AND tenant_id=@tenantId
      AND kind IN('checkout','reactivation','quantity_apply') AND status IN('pending','completed')`,{commandId,tenantId}))[0];
    if(!command){throw problem(409,'BILLING_STOCK_CONFIRMATION','A matching billing confirmation is required.');}
    const current=(await q(`SELECT *,SYSUTCDATETIME() AS checked_at FROM dbo.management_billing_accounts WITH(UPDLOCK,HOLDLOCK)
      WHERE tenant_id=@tenantId`,{tenantId}))[0];
    if(!current||current.stripe_account_id!==BILLING_ACCOUNT||!current.initial_payment_verified||
      !(current.checked_at instanceof Date)||!Number.isFinite(current.checked_at.getTime())||current.subscription_status!=='active'||
      Date.parse(current.paid_through||'')<=current.checked_at.getTime()||!Number.isFinite(Date.parse(current.paid_through||''))||
      current.risk_hold||current.quantity<snapshot.length)
      {throw problem(409,'BILLING_STOCK_CONFIRMATION','Paid subscription confirmation is required before stock becomes managed.');}
    const stageIds=refs.map(ref=>ref.id);
    const expected=await inventory(tenantId,q,{includePending:true,stageIds});
    if(hash(expected)!==hash(snapshot)){throw problem(409,'BILLING_STOCK_CHANGED','Prepared stock changed. Review the billing confirmation before continuing.');}
    const selected=(await pendingStock(tenantId,q)).filter(row=>stageIds.includes(String(row.id).toLowerCase()));
    // Parent inserts precede child inserts regardless of caller/import ordering.
    selected.sort((a,b)=>a.kind===b.kind?String(a.id).localeCompare(String(b.id)):a.kind==='property'?-1:1);
    for(const row of selected){
      const payload=JSON.parse(row.payload_json);
      // Availability is preparation metadata, never a caller-selected SQL column.
      const columns=Object.keys(payload).filter(key=>key!=='availability');
      const params={tenantId,id:row.id,commandId,availability:payload.availability||'available'};
      columns.forEach((key,i)=>{params[`v${i}`]=payload[key]!==null&&typeof payload[key]==='object'?JSON.stringify(payload[key]):payload[key];});
      // Fields are revalidated even for persisted payloads before constructing SQL.
      validateImages(stagedStock([{kind:row.kind,payload}]),tenantId);
      await q(`INSERT INTO dbo.${row.kind==='property'?'properties':'property_units'}
        (tenant_id,status,${columns.map(c=>`[${c}]`).join(',')}) VALUES(@tenantId,@availability,${columns.map((_c,i)=>`@v${i}`).join(',')});
        UPDATE dbo.management_inventory_staging SET status='promoted',promoted_at=SYSUTCDATETIME(),promotion_command_id=@commandId
        WHERE id=@id AND tenant_id=@tenantId AND status='pending';`,params);
    }
    await audit(q,{tenantId,action:'inventory.promoted',resourceId:commandId,current:refs,
      reason:'Prepared stock promoted only after verified billing confirmation.'});
  };
  const cessationPreviewLocked=async(q,{tenantId,actorId,propertyId,unitId=null,commandId=null})=>{
    if(!cessationEnabled()){throw problem(503,'BILLING_CESSATION_UNAVAILABLE','Ending management is not available yet.');}
    await assertActor(q,tenantId,actorId);
    const params={tenantId,propertyId:identifier(propertyId),unitId:unitId===null?null:identifier(unitId),commandId};
    const property=(await q('SELECT id,name FROM dbo.properties WITH(UPDLOCK,HOLDLOCK) WHERE id=@propertyId AND tenant_id=@tenantId',params))[0];
    if(!property){throw problem(404,'BILLING_STOCK_NOT_FOUND','This property was not found in the workspace.');}
    const unit=params.unitId?(await q('SELECT id,unitnumber FROM dbo.property_units WITH(UPDLOCK,HOLDLOCK) WHERE id=@unitId AND propertyid=@propertyId AND tenant_id=@tenantId',params))[0]:null;
    if(params.unitId&&!unit){throw problem(404,'BILLING_STOCK_NOT_FOUND','This unit was not found in the property.');}
    const existing=(await q(`SELECT * FROM dbo.management_inventory_controls WHERE tenant_id=@tenantId AND property_id=@propertyId
      AND (unit_id IS NULL OR unit_id=@unitId) ${restorationEnabled()?'AND restored_at IS NULL':''}`,params))[0]||null;
    const items=await inventory(tenantId,q);
    if(existing){return {propertyId:params.propertyId,unitId:params.unitId,label:unit?`${property.name} · ${unit.unitnumber}`:property.name,
      alreadyCeased:true,record:existing,inventoryHash:hash(items),eligible:true,blockers:[]};}
    const agreements=await q(`SELECT id,status FROM dbo.agreements WITH(UPDLOCK,HOLDLOCK) WHERE tenant_id=@tenantId AND propertyid=@propertyId
      AND (@unitId IS NULL OR unitid IS NULL OR unitid=@unitId)`,params);
    const invoices=await q(`SELECT i.id,i.status,i.totalamount,
      COALESCE((SELECT SUM(p.amount) FROM dbo.payments p WHERE p.tenant_id=i.tenant_id AND p.invoiceid=i.id AND p.status='verified'),0) AS paid,
      i.totalamount-COALESCE((SELECT SUM(p.amount) FROM dbo.payments p WHERE p.tenant_id=i.tenant_id AND p.invoiceid=i.id AND p.status='verified'),0) AS outstanding
      FROM dbo.invoices i WITH(UPDLOCK,HOLDLOCK) LEFT JOIN dbo.agreements a ON a.id=i.agreementid AND a.tenant_id=i.tenant_id
      WHERE i.tenant_id=@tenantId AND (i.propertyid=@propertyId OR a.propertyid=@propertyId)
      AND (@unitId IS NULL OR a.id IS NULL OR a.unitid IS NULL OR a.unitid=@unitId)`,params);
    const payments=await q(`SELECT p.id FROM dbo.payments p WITH(UPDLOCK,HOLDLOCK)
      LEFT JOIN dbo.invoices i ON i.id=p.invoiceid AND i.tenant_id=p.tenant_id
      LEFT JOIN dbo.agreements a ON a.id=i.agreementid AND a.tenant_id=i.tenant_id
      WHERE p.tenant_id=@tenantId AND (p.propertyid=@propertyId OR i.propertyid=@propertyId OR a.propertyid=@propertyId)
      AND (@unitId IS NULL OR a.id IS NULL OR a.unitid IS NULL OR a.unitid=@unitId)
      AND LOWER(COALESCE(p.status,'')) NOT IN('verified','rejected')`,params);
    const settlements=await q(`SELECT s.id FROM dbo.tenancy_settlements s WITH(UPDLOCK,HOLDLOCK)
      JOIN dbo.agreements a ON a.id=s.agreement_id AND a.tenant_id=s.tenant_id WHERE s.tenant_id=@tenantId AND a.propertyid=@propertyId
      AND (@unitId IS NULL OR a.unitid IS NULL OR a.unitid=@unitId) AND LOWER(COALESCE(s.status,'')) NOT IN('settled','voided')`,params);
    const deposits=await q(`SELECT d.id FROM dbo.tenancy_deposit_transactions d WITH(UPDLOCK,HOLDLOCK)
      JOIN dbo.agreements a ON a.id=d.agreement_id AND a.tenant_id=d.tenant_id WHERE d.tenant_id=@tenantId AND a.propertyid=@propertyId
      AND (@unitId IS NULL OR a.unitid IS NULL OR a.unitid=@unitId) AND
      (LOWER(COALESCE(d.status,'')) NOT IN('received','refunded','rejected','voided') OR (d.status='received' AND d.amount>0 AND
        NOT EXISTS(SELECT 1 FROM dbo.tenancy_settlements s WHERE s.agreement_id=a.id AND s.tenant_id=a.tenant_id AND s.status='settled')))`,params);
    const maintenance=await q(`SELECT id FROM dbo.maintenance_requests WITH(UPDLOCK,HOLDLOCK) WHERE tenant_id=@tenantId AND propertyid=@propertyId
      AND (@unitId IS NULL OR unitid IS NULL OR unitid=@unitId) AND LOWER(COALESCE(status,'')) NOT IN('completed','cancelled')`,params);
    const holds=await q(`SELECT h.enquiry_id FROM dbo.property_rental_offers h WITH(UPDLOCK,HOLDLOCK) WHERE h.tenant_id=@tenantId AND h.property_id=@propertyId
      AND (@unitId IS NULL OR h.unit_id IS NULL OR h.unit_id=@unitId)
      AND ((h.status='offered' AND h.offer_until>SYSUTCDATETIME()) OR (h.status IN('accepted','agreement') AND h.hold_until>SYSUTCDATETIME()))
      AND NOT EXISTS(SELECT 1 FROM dbo.agreements a WHERE a.id=h.agreement_id AND a.tenant_id=h.tenant_id AND a.status='closed')`,params);
    const pending=await q(`SELECT id FROM dbo.management_billing_commands WHERE tenant_id=@tenantId AND status='pending'
      AND (@commandId IS NULL OR id<>@commandId)`,params);
    const staged=await q(`SELECT id FROM dbo.management_inventory_staging WHERE tenant_id=@tenantId AND status='pending'
      AND ((kind='property' AND id=@propertyId) OR (kind='unit' AND TRY_CONVERT(UNIQUEIDENTIFIER,JSON_VALUE(payload_json,'$.propertyid'))=@propertyId))`,params);
    const current=await account(tenantId,q);
    const blockers=cessationBlockers({agreements,invoices,payments,settlements,deposits,maintenance,holds,pending,staged,riskHold:Boolean(current?.risk_hold)});
    return {propertyId:params.propertyId,unitId:params.unitId,label:unit?`${property.name} · ${unit.unitnumber}`:property.name,
      alreadyCeased:false,inventoryHash:hash(items),eligible:!blockers.length,blockers};
  };
  const ceaseStockLocked=async(q,{tenantId,actorId,id,propertyId,unitId=null,inventoryHash,reason})=>{
    const note=decisionReason(reason);
    const preview=await cessationPreviewLocked(q,{tenantId,actorId,propertyId,unitId,commandId:id});
    if(preview.alreadyCeased){return preview;}
    if(preview.inventoryHash!==inventoryHash){throw problem(409,'BILLING_INVENTORY_CHANGED','Managed stock changed. Review ending management again.');}
    if(!preview.eligible){throw problem(409,'BILLING_CESSATION_BLOCKED',preview.blockers.map(b=>b.message).join(' '));}
    // Suppress availability before inserting the durable control. This also
    // keeps older readers safe on rollback, without using status for billing.
    const params={tenantId,propertyId:preview.propertyId,unitId:preview.unitId,id:identifier(id),actorId,reason:note};
    if(params.unitId){await q("UPDATE dbo.property_units SET status='inactive' WHERE id=@unitId AND propertyid=@propertyId AND tenant_id=@tenantId",params);}
    else{
      await q("UPDATE dbo.properties SET status='inactive' WHERE id=@propertyId AND tenant_id=@tenantId",params);
      await q("UPDATE dbo.property_units SET status='inactive' WHERE propertyid=@propertyId AND tenant_id=@tenantId AND LOWER(COALESCE(status,''))<>'inactive'",params);
    }
    const record=(await q(`INSERT INTO dbo.management_inventory_controls(id,tenant_id,property_id,unit_id,ceased_by,reason)
      OUTPUT INSERTED.* VALUES(@id,@tenantId,@propertyId,@unitId,@actorId,@reason)`,params))[0];
    await audit(q,{tenantId,actorId,action:'inventory.ceased',resourceId:id,current:{propertyId:params.propertyId,unitId:params.unitId},reason:note});
    return {...preview,record};
  };
  const restorationEnabled=()=>env.MANAGEMENT_RESTORATION_SCHEMA_READY==='true'&&env.MANAGEMENT_RECOVERY_SCHEMA_READY==='true'&&cessationEnabled();
  const ceasedStock=async(tenantId,q=read)=>restorationEnabled()?q(`SELECT c.id,c.property_id AS propertyId,c.unit_id AS unitId,c.ceased_at AS ceasedAt,
    CASE WHEN c.unit_id IS NULL THEN p.name ELSE CONCAT(p.name,' · ',u.unitnumber) END AS label
    FROM dbo.management_inventory_controls c JOIN dbo.properties p ON p.id=c.property_id AND p.tenant_id=c.tenant_id
    LEFT JOIN dbo.property_units u ON u.id=c.unit_id AND u.tenant_id=c.tenant_id
    WHERE c.tenant_id=@tenantId AND c.restored_at IS NULL ORDER BY c.ceased_at`,{tenantId}):[];
  const restorationPreviewLocked=async(q,{tenantId,actorId,propertyId,unitId=null,commandId=null})=>{
    if(!restorationEnabled()){throw problem(503,'BILLING_RESTORE_UNAVAILABLE','Restoring management is not available yet.');}
    await assertActor(q,tenantId,actorId);
    const params={tenantId,propertyId:identifier(propertyId),unitId:unitId===null?null:identifier(unitId),commandId};
    const records=await q(`SELECT * FROM dbo.management_inventory_controls WITH(UPDLOCK,HOLDLOCK)
      WHERE tenant_id=@tenantId AND property_id=@propertyId AND restored_at IS NULL`,params);
    if(params.unitId&&records.some(r=>r.unit_id===null)){throw problem(409,'BILLING_RESTORE_PARENT_FIRST','Restore the whole property before restoring an individual unit.');}
    const record=records.find(r=>(r.unit_id?String(r.unit_id).toLowerCase():null)===params.unitId);
    if(!record){throw problem(409,'BILLING_RESTORE_NOT_CEASED','This dwelling is not currently ceased in this workspace.');}
    const pending=await q(`SELECT id FROM dbo.management_billing_commands WHERE tenant_id=@tenantId AND status='pending'
      AND (@commandId IS NULL OR id<>@commandId)`,params);
    if(pending.length||(await pendingStock(tenantId,q)).length){throw problem(409,'BILLING_RESTORE_PENDING','Finish the pending billing or prepared-stock operation first.');}
    const current=await inventory(tenantId,q),proposed=await inventory(tenantId,q,{restoreControlIds:[String(record.id).toLowerCase()]});
    if(proposed.length<=current.length){throw problem(409,'BILLING_RESTORE_STOCK_REVIEW','Review the retained property and units before restoring management.');}
    const account=(await q('SELECT *,SYSUTCDATETIME() AS checked_at FROM dbo.management_billing_accounts WITH(UPDLOCK,HOLDLOCK) WHERE tenant_id=@tenantId',params))[0];
    const mode=restorationPolicy(account,proposed.length,new Date(account?.checked_at).getTime());
    return {propertyId:params.propertyId,unitId:params.unitId,label:(await ceasedStock(tenantId,q)).find(item=>String(item.id).toLowerCase()===String(record.id).toLowerCase())?.label,controlId:String(record.id).toLowerCase(),inventoryHash:hash(current),
      proposedHash:hash(proposed),from:account.quantity,to:proposed.length,ending:Boolean(account.cancel_at_period_end),mode,proposed};
  };
  const restoreStockLocked=async(q,{tenantId,actorId,id,propertyId,unitId=null,inventoryHash,controlId,reason})=>{
    const note=decisionReason(reason),preview=await restorationPreviewLocked(q,{tenantId,actorId,propertyId,unitId,commandId:id});
    if(preview.controlId!==controlId||preview.inventoryHash!==inventoryHash){throw problem(409,'BILLING_INVENTORY_CHANGED','The reviewed restoration changed. Review it again.');}
    const params={tenantId,actorId,id,controlId,propertyId:preview.propertyId,unitId:preview.unitId,reason:note};
    const restored=(await q(`UPDATE dbo.management_inventory_controls SET restored_at=SYSUTCDATETIME(),restored_by=@actorId,
      restoration_command_id=@id,restoration_reason=@reason OUTPUT inserted.restored_at
      WHERE id=@controlId AND tenant_id=@tenantId AND restored_at IS NULL`,params))[0];
    if(!restored){throw problem(409,'BILLING_RESTORE_NOT_CEASED','This cessation episode has already been restored.');}
    if(params.unitId){await q("UPDATE dbo.property_units SET status='available' WHERE id=@unitId AND tenant_id=@tenantId AND propertyid=@propertyId",params);}
    else{
      await q("UPDATE dbo.properties SET status='available' WHERE id=@propertyId AND tenant_id=@tenantId",params);
      await q(`UPDATE u SET status='available' FROM dbo.property_units u WHERE u.propertyid=@propertyId AND u.tenant_id=@tenantId
        AND NOT EXISTS(SELECT 1 FROM dbo.management_inventory_controls c WHERE c.tenant_id=u.tenant_id AND c.unit_id=u.id AND c.restored_at IS NULL)`,params);
    }
    await audit(q,{tenantId,actorId,action:'inventory.restored',resourceId:id,current:{controlId,propertyId,unitId,restoredAt:restored.restored_at},reason:note});
    return {...preview,restoredAt:new Date(restored.restored_at).toISOString()};
  };
  const splitEnabled=()=>env.MANAGEMENT_SPLIT_SCHEMA_READY==='true'&&restorationEnabled();
  const splitPreviewLocked=async(q,{tenantId,actorId,propertyId,units,commandId=null})=>{
    if(!splitEnabled()){throw problem(503,'BILLING_SPLIT_UNAVAILABLE','Splitting dwellings is not available yet.');}
    await assertActor(q,tenantId,actorId);
    const parent=identifier(propertyId),records=splitUnits(parent,units),params={tenantId,propertyId:parent,commandId};
    validateImages(records.map(payload=>({kind:'unit',payload})),tenantId);
    const property=(await q('SELECT id,name FROM dbo.properties WITH(UPDLOCK,HOLDLOCK) WHERE tenant_id=@tenantId AND id=@propertyId',params))[0];
    if(!property){throw problem(404,'BILLING_SPLIT_NOT_FOUND','The property was not found in this workspace.');}
    const children=await q('SELECT id FROM dbo.property_units WITH(UPDLOCK,HOLDLOCK) WHERE propertyid=@propertyId',params);
    const previous=await q("SELECT command_id,state FROM dbo.management_inventory_splits WITH(UPDLOCK,HOLDLOCK) WHERE tenant_id=@tenantId AND property_id=@propertyId AND state<>'aborted'",params);
    if(children.length||previous.some(row=>String(row.command_id).toLowerCase()!==String(commandId).toLowerCase())){
      throw problem(409,'BILLING_SPLIT_ALREADY_SPLIT','This property already has units or a reserved split. Nested splitting is not supported.');
    }
    if((await q('SELECT id FROM dbo.management_inventory_controls WHERE tenant_id=@tenantId AND property_id=@propertyId AND restored_at IS NULL',params)).length){
      throw problem(409,'BILLING_SPLIT_RESTORE_REQUIRED','Restore management of this property before splitting it.');
    }
    if((await q("SELECT id FROM dbo.management_billing_commands WHERE tenant_id=@tenantId AND status='pending' AND (@commandId IS NULL OR id<>@commandId)",params)).length||(await pendingStock(tenantId,q)).length){
      throw problem(409,'BILLING_SPLIT_PENDING','Finish the pending billing or prepared-stock operation first.');
    }
    const holds=await q(`SELECT h.enquiry_id FROM dbo.property_rental_offers h WITH(UPDLOCK,HOLDLOCK)
      WHERE h.tenant_id=@tenantId AND h.property_id=@propertyId AND
      ((h.status='offered' AND h.offer_until>SYSUTCDATETIME()) OR (h.status IN('accepted','agreement') AND h.hold_until>SYSUTCDATETIME()))
      AND NOT EXISTS(SELECT 1 FROM dbo.agreements a WHERE a.id=h.agreement_id AND a.tenant_id=h.tenant_id AND a.status IN('active','closed'))`,params);
    if(holds.length){throw problem(409,'BILLING_SPLIT_RESERVED','Resolve the pending whole-property offer before splitting.');}
    for(const payload of records){
      if((await q('SELECT id FROM dbo.property_units WHERE id=@id',{id:payload.id})).length||
        (await q('SELECT id FROM dbo.management_inventory_split_units WHERE id=@id AND (@commandId IS NULL OR command_id<>@commandId)',{id:payload.id,commandId})).length){
        throw problem(409,'BILLING_SPLIT_UNIT_CONFLICT','A unit identity is already in use. Review the split again.');
      }
    }
    const current=await inventory(tenantId,q),proposed=await inventory(tenantId,q,{splitRecords:records});
    if(!current.some(item=>String(item.propertyId).toLowerCase()===parent&&!item.unitId)||proposed.length!==current.length-1+records.length){
      throw problem(409,'BILLING_SPLIT_STOCK_REVIEW','Choose one managed residential dwelling without existing units.');
    }
    const account=(await q('SELECT *,SYSUTCDATETIME() AS checked_at FROM dbo.management_billing_accounts WITH(UPDLOCK,HOLDLOCK) WHERE tenant_id=@tenantId',params))[0];
    const mode=splitPolicy(account,new Date(account?.checked_at).getTime());
    return {propertyId:parent,label:property.name,records,unitsHash:hash(records),inventoryHash:hash(current),proposedHash:hash(proposed),
      from:account.quantity,to:proposed.length,mode,proposed};
  };
  const reserveSplitLocked=async(q,args)=>{
    const preview=await splitPreviewLocked(q,{...args,commandId:args.id});
    if(preview.inventoryHash!==args.inventoryHash){throw problem(409,'BILLING_INVENTORY_CHANGED','Review the changed dwelling inventory before splitting.');}
    await q('INSERT dbo.management_inventory_splits(command_id,tenant_id,property_id) VALUES(@id,@tenantId,@propertyId)',
      {id:args.id,tenantId:args.tenantId,propertyId:preview.propertyId});
    for(const payload of preview.records){await q('INSERT dbo.management_inventory_split_units(id,command_id,payload_json,payload_hash) VALUES(@id,@commandId,@payload,@hash)',
      {id:payload.id,commandId:args.id,payload:JSON.stringify(payload),hash:hash(payload)});}
    return preview;
  };
  const activateSplitLocked=async(q,args)=>{
    const preview=await splitPreviewLocked(q,{...args,commandId:args.id});
    if(preview.inventoryHash!==args.inventoryHash||preview.unitsHash!==args.unitsHash||preview.proposedHash!==args.preview.inventoryHash){
      throw problem(409,'BILLING_INVENTORY_CHANGED','The reviewed split changed before activation.');
    }
    const reserved=await q('SELECT id,payload_hash,payload_json FROM dbo.management_inventory_split_units WHERE command_id=@id ORDER BY id',{id:args.id});
    if(reserved.length!==preview.records.length||reserved.some(r=>r.payload_hash!==hash(JSON.parse(r.payload_json))||
      !preview.records.some(p=>p.id===String(r.id).toLowerCase()&&hash(p)===r.payload_hash))){
      throw problem(409,'BILLING_SPLIT_RESERVATION_CHANGED','Reserved split units changed. Review is required.');
    }
    const activated=(await q("UPDATE dbo.management_inventory_splits SET state='active',activated_at=SYSUTCDATETIME() OUTPUT inserted.activated_at WHERE command_id=@id AND tenant_id=@tenantId AND state='reserved'",{id:args.id,tenantId:args.tenantId}))[0];
    if(!activated){throw problem(409,'BILLING_SPLIT_ALREADY_SPLIT','This split is already active or was withdrawn.');}
    for(const payload of preview.records){
      const columns=Object.keys(payload).filter(key=>key!=='availability'),params={tenantId:args.tenantId,commandId:args.id,parent:preview.propertyId,status:payload.availability||'available'};
      columns.forEach((key,i)=>{params[`v${i}`]=payload[key]!==null&&typeof payload[key]==='object'?JSON.stringify(payload[key]):payload[key];});
      await q(`INSERT dbo.property_units(tenant_id,status,split_operation_id,parent_stock_id,stock_type,${columns.map(c=>`[${c}]`).join(',')})
        VALUES(@tenantId,@status,@commandId,@parent,'apartment_unit',${columns.map((_c,i)=>`@v${i}`).join(',')})`,params);
    }
    await audit(q,{tenantId:args.tenantId,actorId:args.actorId,action:'inventory.split',resourceId:args.id,current:{propertyId:preview.propertyId,unitsHash:preview.unitsHash},reason:decisionReason(args.reason)});
    return {activatedAt:new Date(activated.activated_at).toISOString(),unitIds:preview.records.map(p=>p.id)};
  };
  const listPricing = async () => (await read('SELECT * FROM dbo.management_pricing_versions ORDER BY created_at DESC,version DESC'))
    .map(row => ({...row,rules:JSON.parse(row.rules_json),rules_json:undefined}));
  const savePricing = async ({rules,expectedVersion,actorId}) => locked(`pricing:${rules.market}`, async q => {
    const latest = (await q('SELECT MAX(version) AS version FROM dbo.management_pricing_versions WHERE market=@market',{market:rules.market}))[0];
    if ((latest?.version || 0) !== expectedVersion) {throw problem(409,'BILLING_STALE_VERSION','Pricing changed. Reload before saving a new version.');}
    const id = crypto.randomUUID();
    await q(`INSERT INTO dbo.management_pricing_versions(id,market,version,rules_json,created_by)
      VALUES(@id,@market,@version,@rules,@actorId)`,{id,market:rules.market,version:expectedVersion+1,rules:JSON.stringify(rules),actorId});
    await audit(q,{actorId,action:'pricing.draft_created',resourceId:id,current:rules,reason:rules.reason});
    return {id,version:expectedVersion+1};
  });
  const enroll = ({tenantId,actorId,reason,market,useApprovedSandboxBaseline=false}) => locked(tenantId,async q => {
    if(liveWorkspace(tenantId,env)||await hasLiveHistory(q,tenantId)){throw problem(409,'LIVE_SCOPE_REVIEW','This workspace uses live billing.');}
    if(await readCustomerComp(q,tenantId)){throw problem(409,'CUSTOMER_COMP_WORKSPACE','This customer workspace cannot be enrolled for sandbox billing.');}
    if(market==='BN'&&useApprovedSandboxBaseline){throw problem(400,'BILLING_CURRENCY_INVALID','Choose a published BND price for Brunei.');}
    const existing = await account(tenantId,q);
    if (existing) {
      if(market!=='BN'||existing.market!=='BN'||existing.subscription_status!=='pending'){return existing;}
      const [bound]=await q("SELECT JSON_VALUE(rules_json,'$.billingCurrency') AS currency FROM dbo.management_pricing_versions WHERE id=@id",{id:existing.pricing_version_id});
      if(bound?.currency==='BND'){return existing;}
      if(existing.stripe_customer_id||existing.stripe_subscription_id||
        (await q("SELECT TOP 1 id FROM dbo.management_billing_commands WHERE tenant_id=@tenantId AND kind='checkout' AND status IN ('pending','completed')",{tenantId})).length){
        throw problem(409,'BILLING_CHECKOUT_PENDING','Review the earlier Stripe checkout before changing this workspace to BND.');
      }
    }
    const tenant = (await q('SELECT id,[plan],status FROM dbo.tenants WHERE id=@tenantId',{tenantId}))[0];
    if (!tenant || tenant.plan !== 'development-testing' || tenant.status !== 'active')
      {throw problem(409,'BILLING_SANDBOX_WORKSPACE_REQUIRED','Sandbox billing is limited to an active development-testing workspace.');}
    if((await pendingStock(tenantId,q)).some(row=>row.kind==='property'&&JSON.parse(row.payload_json).country_code!==market))
      {throw problem(409,'BILLING_STOCK_MARKET','The prepared properties must match the selected billing market.');}
    const items = await inventory(tenantId,q,{includePending:true});
    if (!items.length) {throw problem(409,'BILLING_INVENTORY_EMPTY','Add residential inventory before enrolling this sandbox workspace.');}
    const selected=(await q(`SELECT TOP 1 id,stripe_price_id FROM dbo.management_pricing_versions
      WHERE market=@market AND status='sandbox_published' AND TRY_CONVERT(DATETIMEOFFSET,JSON_VALUE(rules_json,'$.effectiveAt'))<=SYSUTCDATETIME()
      AND (@market<>'BN' OR JSON_VALUE(rules_json,'$.billingCurrency')='BND')
      ORDER BY TRY_CONVERT(DATETIMEOFFSET,JSON_VALUE(rules_json,'$.effectiveAt')) DESC,version DESC`,{market}))[0];
    if(!selected&&market==='BN'){throw problem(409,'BILLING_MARKET_UNCONFIGURED','Publish an effective BND monthly price before enrolling a Brunei workspace.');}
    if(!selected && !useApprovedSandboxBaseline) {throw problem(409,'BILLING_MARKET_UNCONFIGURED','Publish an effective market rule, or explicitly select the approved sandbox baseline.');}
    const selectedPrice=useApprovedSandboxBaseline?BILLING_PRICE:selected.stripe_price_id;
    const pricingVersion=useApprovedSandboxBaseline?null:selected.id;
    if(existing){
      await q('UPDATE dbo.management_billing_accounts SET stripe_price_id=@price,pricing_version_id=@pricingVersion,version=version+1,updated_at=SYSUTCDATETIME() WHERE tenant_id=@tenantId',
        {tenantId,price:selectedPrice,pricingVersion});
      await audit(q,{tenantId,actorId,action:'sandbox.enrollment_price_changed',resourceId:tenantId,previous:{price:existing.stripe_price_id},current:{price:selectedPrice,pricingVersion},reason});
      return account(tenantId,q);
    }
    await q(`INSERT INTO dbo.management_billing_accounts(tenant_id,stripe_account_id,stripe_price_id,pricing_version_id,market,inventory_json)
      VALUES(@tenantId,@stripeAccount,@price,@pricingVersion,@market,@inventory)`,
      {tenantId,stripeAccount:BILLING_ACCOUNT,price:selectedPrice,pricingVersion,market,inventory:JSON.stringify(items)});
    // Read the dated assignment only for new enrollments. Existing accounts keep
    // their original binding, including accounts predating the collector migration.
    const [schema] = await q("SELECT OBJECT_ID(N'dbo.management_sandbox_collector_at',N'IF') AS collectorLookup");
    if (schema?.collectorLookup) {
      const [collector] = await q('SELECT id,provider,receiving_account FROM dbo.management_sandbox_collector_at(@market,SYSUTCDATETIME())',{market});
      if (collector) {
        if (collector.provider!=='stripe' || collector.receiving_account!==BILLING_ACCOUNT) {
          throw problem(409,'BILLING_COLLECTOR_UNAVAILABLE','The selected sandbox collector account is unavailable for billing.');
        }
        await q('UPDATE dbo.management_billing_accounts SET collector_assignment_id=@assignment WHERE tenant_id=@tenantId',{tenantId,assignment:collector.id});
      }
    }
    await audit(q,{tenantId,actorId,action:'sandbox.enrolled',resourceId:tenantId,current:{inventory:items,market,price:selectedPrice,pricingVersion,useApprovedSandboxBaseline},reason});
    return account(tenantId,q);
  });
  const beginCommand = ({tenantId,id,kind,payload,actorId,recovery=false,prepareRecovery=null}) => locked(tenantId,async q => {
    if(recovery && (env.MANAGEMENT_RECOVERY_SCHEMA_READY!=='true'||!['cancellation','quantity_apply','checkout','reactivation','portal','quantity_preview','cessation','restore','split'].includes(kind))){
      throw problem(503,'BILLING_RECOVERY_UNAVAILABLE','Billing recovery is not available.');
    }
    await assertActor(q,tenantId,actorId);
    const accountState=await account(tenantId,q);
    if(accountState?.annual_bank_transfer){throw problem(409,'ANNUAL_BILLING_ACTIVE','This workspace uses annual bank transfers.');}
    const existing=(await q('SELECT * FROM dbo.management_billing_commands WHERE id=@id',{id}))[0];
    const digest=hash(payload);
    if(existing){
      if(String(existing.tenant_id).toLowerCase()!==tenantId.toLowerCase() || existing.kind!==kind || existing.payload_hash!==digest)
        {throw problem(409,'BILLING_REQUEST_CONFLICT','This request identifier belongs to a different operation.');}
      const journaled=recovery&&(await q('SELECT command_id FROM dbo.management_billing_recovery WHERE command_id=@id',{id})).length;
      if(!journaled&&existing.status==='pending' && clock.now()-new Date(existing.created_at).getTime()>23*3600000)
        {throw problem(409,'BILLING_RECONCILIATION_REQUIRED','An older interrupted operation needs reconciliation before retrying.');}
      return {...existing,createdNow:false};
    }
    const pending=(await q(`SELECT TOP 1 id FROM dbo.management_billing_commands WHERE tenant_id=@tenantId AND status='pending'`,{tenantId}))[0];
    if(pending) {throw problem(409,'BILLING_COMMAND_PENDING','Retry the unfinished billing operation before starting another.');}
    // Commit the provider ownership boundary before any external write. Keep
    // the caller payload hash unchanged so retries use the original binding.
    const current=(recovery||['cancellation','quantity_apply','cessation'].includes(kind))?accountState:null;
    const storedPayload=current?{...payload,_subscriptionId:current.stripe_subscription_id}:payload;
    await q(`INSERT INTO dbo.management_billing_commands(id,tenant_id,kind,payload_hash,payload_json,status)
      VALUES(@id,@tenantId,@kind,@digest,@payload,'pending')`,{id,tenantId,kind,digest,payload:JSON.stringify(storedPayload)});
    if(recovery){
      if(!current||(['cancellation','quantity_apply','quantity_preview'].includes(kind)&&!current.stripe_subscription_id)){throw problem(409,'BILLING_CANCELLATION_UNAVAILABLE','An active subscription is required.');}
      if(kind!=='cancellation'&&!prepareRecovery){throw problem(503,'BILLING_RECOVERY_UNAVAILABLE','Billing recovery requires a reviewed intent.');}
      const prepared=prepareRecovery?await prepareRecovery(q,current):{};
      await q(`INSERT dbo.management_billing_recovery(command_id,actor_id,intent_json)
        VALUES(@id,@actorId,@intent)`,{id,actorId,intent:JSON.stringify({...storedPayload,
        customerId:current.stripe_customer_id,scheduleId:current.stripe_schedule_id||null,...prepared,_subscriptionId:current.stripe_subscription_id})});
    }
    return {id,status:'pending',createdNow:true};
  });
  const completeCommand = (q,id,result) => q(`UPDATE dbo.management_billing_commands SET status='completed',result_json=@result,
    completed_at=SYSUTCDATETIME() WHERE id=@id`,{id,result:JSON.stringify(result)});
  const complimentaryStatus = async (tenantId, q = read) => {
    const current = await account(tenantId, q);
    if (!current || current.stripe_account_id !== BILLING_ACCOUNT) {
      throw problem(409, 'BILLING_NOT_ENROLLED', 'Enroll this sandbox workspace before managing complimentary access.');
    }
    return {version:current.version, mode:current.comp_type, expiresAt:current.comp_expires_at || null,
      entitlement:entitlement(current,clock.now()), riskHold:Boolean(current.risk_hold), liveChargingEnabled:false};
  };
  const setComplimentary = ({tenantId, actorId, ...input}) => locked(tenantId, async q => {
    const change = complimentaryChange(input,clock.now());
    const current = await account(tenantId, q);
    if (!current || current.stripe_account_id !== BILLING_ACCOUNT) {
      throw problem(409, 'BILLING_NOT_ENROLLED', 'Enroll this sandbox workspace before managing complimentary access.');
    }
    if (current.version !== change.expectedVersion) {
      throw problem(409, 'BILLING_STALE_VERSION', 'Billing changed. Reload and review the current access before saving.');
    }
    const compType = change.mode === 'revoke' ? null : change.mode;
    await q(`UPDATE dbo.management_billing_accounts SET comp_type=@compType,comp_expires_at=@expiry,
      version=version+1,updated_at=SYSUTCDATETIME() WHERE tenant_id=@tenantId`,
    {tenantId,compType,expiry:change.expiresAt ? new Date(change.expiresAt) : null});
    await audit(q, {tenantId,actorId,action:`sandbox.complimentary.${change.mode}`,resourceId:tenantId,
      previous:{type:current.comp_type,expiresAt:current.comp_expires_at},
      current:{type:compType,expiresAt:change.expiresAt},reason:change.reason});
    return complimentaryStatus(tenantId, q);
  });
  return {read,locked,customerComp,account,assertActor,audit,inventory,ownerEnrollment,pendingOwnerEnrollments,saveEnrollmentChoice,listPricing,savePricing,enroll,beginCommand,completeCommand,
    complimentaryStatus,setComplimentary,stagingEnabled,pendingStock,stageStock,withdrawStock,promoteStock,
    splitEnabled,splitPreviewLocked,reserveSplitLocked,activateSplitLocked,restorationEnabled,ceasedStock,restorationPreviewLocked,restoreStockLocked,recoveryEnabled:()=>env.MANAGEMENT_RECOVERY_SCHEMA_READY==='true',cessationEnabled,cessationPreviewLocked,ceaseStockLocked};
};
