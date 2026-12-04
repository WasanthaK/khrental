import {checkReceiptProof,proofSchemaReady,workspaceProofs} from './annualTransferProofs.js';
import {currentDestination,destinationSchemaReady,invoiceDestination} from './annualDestinations.js';
import {randomUUID} from 'node:crypto';
import {entitlement,hash,identifier,problem} from './contract.js';
import {dwellingRentLines} from './localMarketFee.js';
import {dwellingRenewalFeeMinor} from '../../utils/managementDwellingFee.js';
import {liveWorkspace} from './liveStripe.js';

const currencies={LK:'LKR',BN:'BND'};
const invalid=message=>problem(400,'ANNUAL_PAYMENT_INVALID',message);
const conflict=message=>problem(409,'ANNUAL_PAYMENT_REVIEW',message);

function label(value,limit) {
  if(typeof value!=='string'||!value.trim()||value.trim().length>limit||/\p{Cc}/u.test(value)) {
    throw invalid('Complete each invoice or bank evidence field within its character limit.');
  }
  return value.trim();
}

function reference(value,limit) {
  const ref=label(value,limit).toUpperCase();
  if(!/^[A-Z0-9][A-Z0-9._/-]*$/.test(ref)){throw invalid('Use letters, numbers, dots, underscores, slashes or hyphens for the reference.');}
  return ref;
}

function amount(value) {
  if(!Number.isSafeInteger(value)||value<1||value>2147483647){throw invalid('Enter a positive amount within the register limit.');}
  return value;
}

function calendarDate(value) {
  const instant=new Date(value+'T00:00:00Z');
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(+instant)||instant.toISOString().slice(0,10)!==value){
    throw invalid('Choose a valid settlement date.');
  }
  return value;
}

const invoiceFields=`SELECT i.id,i.tenant_id AS tenantId,i.market,i.currency,i.issuer,i.collector,
  i.receiving_account_ref AS accountRef,i.invoice_reference AS invoiceRef,i.document_ref AS documentRef,
  JSON_VALUE(i.quote_json,'$.destinationId') AS destinationId,
  i.price_id AS priceId,i.base_minor AS baseMinor,i.surcharge_minor AS surchargeMinor,
  price.rate_bps AS rateBps,price.threshold_minor AS thresholdMinor,
  i.quantity,i.total_minor AS totalMinor,CONVERT(char(10),i.period_start,23) AS periodStart,
  CONVERT(char(10),i.period_end,23) AS periodEnd,i.recorded_at AS recordedAt,
  i.recorded_by AS recordedBy,COALESCE(p.received,0) AS receivedMinor
  FROM dbo.management_sandbox_annual_invoices i
  JOIN dbo.management_sandbox_annual_prices price ON price.id=i.price_id
  OUTER APPLY (SELECT SUM(r.amount_minor) AS received FROM dbo.management_sandbox_annual_receipts r WHERE r.invoice_id=i.id) p`;

const receiptFields=`SELECT r.id,i.id AS invoiceId,i.invoice_reference AS invoiceRef,r.bank_reference AS bankRef,
  r.amount_minor AS amountMinor,CONVERT(char(10),r.settled_on,23) AS settledOn,
  r.evidence_ref AS evidenceRef,r.verified_by AS verifiedBy,r.verified_at AS verifiedAt
  FROM dbo.management_sandbox_annual_receipts r JOIN dbo.management_sandbox_annual_invoices i ON i.id=r.invoice_id`;

export async function annualRegister(q,tenantId) {
  const invoices=await q(invoiceFields+' WHERE i.tenant_id=@tenantId ORDER BY i.period_start DESC',{tenantId});
  const receipts=await q(receiptFields+' WHERE i.tenant_id=@tenantId ORDER BY r.verified_at DESC,r.id',{tenantId});
  const proofEnabled=await proofSchemaReady(q);
  const proofs=proofEnabled?await workspaceProofs(q,tenantId):[];
  for (const invoice of invoices) {
    if (invoice.receivedMinor < invoice.totalMinor && invoice.destinationId) {
      invoice.paymentInstructions = await invoiceDestination(q,invoice);
    }
  }
  return {invoices,receipts,proofEnabled,proofs};
}

export function ownerAnnualSummary(store,tenantId) {
  return store.locked(tenantId,async q=>{
    const account=await store.account(tenantId,q);
    const {invoices,receipts,proofEnabled,proofs}=await annualRegister(q,tenantId);
    const paidThrough=account.paid_through;

    return {mode:'annual_sandbox',status:entitlement(account).state,paidThrough,proofEnabled,proofs,
      invoices:invoices.map(({paymentInstructions,id,currency,invoiceRef,issuer,collector,baseMinor,surchargeMinor,rateBps,thresholdMinor,totalMinor,receivedMinor,quantity,periodStart,periodEnd})=>
        ({paymentInstructions,id,currency,invoiceRef,issuer,collector,baseMinor,surchargeMinor,rateBps,thresholdMinor,totalMinor,receivedMinor,quantity,periodStart,periodEnd})),
      receipts:receipts.map(({id,invoiceId,amountMinor,settledOn})=>({id,invoiceId,amountMinor,settledOn}))};
  });
}

async function workspace(q,store,tenantId,env) {
  if(liveWorkspace(tenantId,env)){throw conflict('Choose a dedicated sandbox workspace.');}
  const [row]=await q("SELECT id FROM dbo.tenants WHERE id=@tenantId AND [plan]='development-testing' AND status='active'",{tenantId});
  const account=await store.account(tenantId,q);
  const [live]=await q('SELECT TOP 1 id FROM dbo.management_live_orders WHERE tenant_id=@tenantId AND closed_at IS NULL',{tenantId});
  if(live||!row||!account||!currencies[account.market]||account.risk_hold||account.comp_type){
    throw conflict('Choose an active, enrolled test workspace without a billing hold or complimentary access.');
  }
  return account;
}

export async function recordAnnualInvoice({store,env,actorId,input,authorize}) {
  const tenantId=identifier(input.tenantId),id=identifier(input.requestId);
  const terms={tenantId,priceId:identifier(input.priceId),currency:input.currency,invoiceRef:reference(input.invoiceRef,80),
    documentRef:label(input.documentRef,200),totalMinor:amount(input.totalMinor),quantity:input.quantity,
    periodStart:input.periodStart,periodEnd:input.periodEnd};
  return store.locked(tenantId,async q=>{
    await authorize(q);
    const account=await workspace(q,store,tenantId,env);
    if(terms.currency!==currencies[account.market]){throw invalid('Use the billing currency of the enrolled market.');}
    const [existing]=await q(invoiceFields+' WHERE i.id=@id',{id});
    if(existing){
      if(Object.entries(terms).some(([key,value])=>['tenantId','priceId'].includes(key)?identifier(existing[key])!==value:existing[key]!==value)){
        throw conflict('This submission already identifies a different invoice.');
      }
      return {id};
    }
    if(account.stripe_customer_id||account.stripe_subscription_id||(!account.annual_bank_transfer&&
      (account.initial_payment_verified||account.subscription_status!=='pending'))||
      (await q("SELECT TOP 1 id FROM dbo.management_billing_commands WHERE tenant_id=@tenantId AND (status='pending' OR kind IN ('checkout','reactivation'))",{tenantId})).length){
      throw conflict('This workspace has Stripe billing activity. Choose a fresh test workspace.');
    }
    const prior=(await q(invoiceFields+' WHERE i.tenant_id=@tenantId ORDER BY i.period_end DESC',{tenantId}))[0];
    if(prior&&prior.receivedMinor!==prior.totalMinor){throw conflict('Settle the outstanding annual invoice before recording a renewal.');}
    const quote=await annualQuote(store,q,tenantId,account,prior);
    if(!quote||identifier(quote.priceId)!==terms.priceId||quote.quoteHash!==input.quoteHash||terms.totalMinor!==quote.totalMinor||
       terms.periodStart!==quote.periodStart||terms.periodEnd!==quote.periodEnd||terms.quantity!==quote.quantity){
      throw conflict('The annual price, inventory or term changed. Reload the quote and review the invoice.');
    }
    if((await q('SELECT id FROM dbo.management_sandbox_annual_invoices WHERE issuer=@issuer AND invoice_reference=@invoiceRef',{issuer:quote.issuer,invoiceRef:terms.invoiceRef})).length){
      throw conflict('This issuer already has an invoice with that reference.');
    }
    await q(`INSERT dbo.management_sandbox_annual_invoices
      (id,tenant_id,market,currency,issuer,collector,receiving_account_ref,invoice_reference,document_ref,price_id,base_minor,surcharge_minor,quote_json,quantity,total_minor,period_start,period_end,recorded_by)
      VALUES (@id,@tenantId,@market,@currency,@issuer,@collector,@accountRef,@invoiceRef,@documentRef,@priceId,@baseMinor,@surchargeMinor,@quoteJson,@quantity,@totalMinor,@periodStart,@periodEnd,@actorId);
      UPDATE dbo.management_billing_accounts SET annual_bank_transfer=1 WHERE tenant_id=@tenantId`,
    {...terms,id,actorId,market:account.market,baseMinor:quote.baseMinor,surchargeMinor:quote.surchargeMinor,quoteJson:JSON.stringify(quote),issuer:quote.issuer,collector:quote.collector,accountRef:quote.accountRef});
    await store.audit(q,{tenantId,actorId,action:'sandbox.annual.invoice',resourceId:id,current:{...terms,quoteHash:quote.quoteHash},reason:'Registered an issued annual sandbox invoice.'});
    return {id};
  });
}

export async function verifyAnnualReceipt({store,env,actorId,input,authorize}) {
  const tenantId=identifier(input.tenantId),invoiceId=identifier(input.invoiceId);
  const proof={invoiceId,currency:input.currency,accountRef:reference(input.accountRef,80),bankRef:reference(input.bankRef,100),
    amountMinor:amount(input.amountMinor),settledOn:calendarDate(input.settledOn),evidenceRef:label(input.evidenceRef,200)};
  const invoiceRef=reference(input.invoiceRef,80);
  const proofId=input.proofId==null?null:identifier(input.proofId);
  return store.locked(tenantId,async q=>{
    await authorize(q);
    const account=await workspace(q,store,tenantId,env);
    const [invoice]=await q(invoiceFields+' WHERE i.id=@invoiceId AND i.tenant_id=@tenantId',{invoiceId,tenantId});
    if(!account.annual_bank_transfer||!invoice){throw problem(404,'ANNUAL_INVOICE_MISSING','The annual invoice was not found in this workspace.');}
    if(invoice.currency!==proof.currency||invoice.accountRef!==proof.accountRef||invoice.invoiceRef!==invoiceRef){
      throw conflict('The currency, receiving account and transfer reference must match the invoice.');
    }
    const [previous]=await q(receiptFields+' WHERE r.receiving_account_ref=@accountRef AND r.bank_reference=@bankRef',proof);
    if(previous){
      if(identifier(previous.invoiceId)!==invoiceId||previous.amountMinor!==proof.amountMinor||previous.settledOn!==proof.settledOn||previous.evidenceRef!==proof.evidenceRef){
        throw conflict('That bank credit is already registered. Review its original allocation.');
      }
      await checkReceiptProof(q,invoiceId,proofId,previous.id);
      return {id:identifier(previous.id)};
    }
    await checkReceiptProof(q,invoiceId,proofId,null);
    const remaining=invoice.totalMinor-invoice.receivedMinor;
    if(proof.amountMinor>remaining){throw conflict('The bank credit exceeds the outstanding balance. Review its allocation.');}
    const [dates]=await q('SELECT CONVERT(char(10),SYSUTCDATETIME(),23) AS today');
    if(proof.settledOn<new Date(invoice.recordedAt).toISOString().slice(0,10)){throw invalid('Review credits dated before this invoice was recorded.');}
    if(proof.settledOn>dates.today){throw invalid('A settled credit must be dated today or earlier.');}
    const id=randomUUID();
    await q(`INSERT dbo.management_sandbox_annual_receipts
      (id,invoice_id,receiving_account_ref,bank_reference,amount_minor,settled_on,evidence_ref,verified_by)
      VALUES (@id,@invoiceId,@accountRef,@bankRef,@amountMinor,@settledOn,@evidenceRef,@actorId)`,{...proof,id,actorId});
    if(proofId){
      await q(`UPDATE dbo.management_sandbox_annual_proofs SET status='matched',receipt_id=@id,
        reviewed_by=@actorId,reviewed_at=SYSUTCDATETIME() WHERE id=@proofId AND invoice_id=@invoiceId AND status='pending'`,
      {id,proofId,invoiceId,actorId});
    }
    if(proof.amountMinor===remaining){
      await q(`UPDATE dbo.management_billing_accounts SET initial_payment_verified=1,subscription_status='active',
        paid_through=CONVERT(datetime2,@periodEnd),quantity=@quantity,version=version+1,updated_at=SYSUTCDATETIME()
        WHERE tenant_id=@tenantId AND annual_bank_transfer=1 AND (paid_through IS NULL OR paid_through<CONVERT(datetime2,@periodEnd))`,
      {tenantId,periodEnd:invoice.periodEnd,quantity:invoice.quantity});
    }
    await store.audit(q,{tenantId,actorId,action:'sandbox.annual.receipt',resourceId:id,current:{...proof,invoiceRef,proofId},reason:'Matched a settled sandbox bank credit to the annual invoice.'});
    return {id};
  });
}

const priceFields=`SELECT id,market,version,base_minor AS baseMinor,threshold_minor AS thresholdMinor,rate_bps AS rateBps,
  issuer,collector,account_ref AS accountRef FROM dbo.management_sandbox_annual_prices`;

export async function currentAnnualPrice(q,market) {
  if(!Object.hasOwn(currencies,market)){throw invalid('Choose Sri Lanka or Brunei.');}
  return (await q(priceFields+' WHERE market=@market ORDER BY version DESC OFFSET 0 ROWS FETCH NEXT 1 ROW ONLY',{market}))[0]||null;
}

export async function publishAnnualPrice({store,actorId,input,authorize}) {
  const {market,expectedVersion}=input;
  if(!Object.hasOwn(currencies,market)||!Number.isSafeInteger(expectedVersion)||expectedVersion<0){throw invalid('Reload the current market price.');}
  const baseMinor=amount(input.baseMinor);
  const none=input.surcharge==='none'&&input.thresholdMinor===null&&input.rateBps===0;
  const onRent=input.surcharge==='rent_excess'&&Number.isSafeInteger(input.thresholdMinor)&&input.thresholdMinor>=0&&input.thresholdMinor<=2147483647&&
    Number.isSafeInteger(input.rateBps)&&input.rateBps>0&&input.rateBps<=10000;
  if(!none&&!onRent){throw invalid('Choose no surcharge or set a monthly rent threshold and a percentage.');}
  const terms={market,baseMinor,thresholdMinor:input.thresholdMinor,rateBps:input.rateBps,issuer:label(input.issuer,160),
    collector:label(input.collector,160),accountRef:reference(input.accountRef,80)};
  return store.locked('annual-sandbox-price:'+market,async q=>{
    await authorize(q);
    const current=await currentAnnualPrice(q,market);
    if(current&&Object.entries(terms).every(([key,value])=>current[key]===value)){return current;}
    if((current?.version??0)!==expectedVersion){throw conflict('Another administrator changed this annual price. Reload before publishing.');}
    const id=randomUUID(),version=expectedVersion+1;
    await q(`INSERT dbo.management_sandbox_annual_prices(id,market,version,base_minor,threshold_minor,rate_bps,issuer,collector,account_ref,published_by)
      VALUES(@id,@market,@version,@baseMinor,@thresholdMinor,@rateBps,@issuer,@collector,@accountRef,@actorId)`,{...terms,id,version,actorId});
    await store.audit(q,{actorId,action:'sandbox.annual.price',resourceId:id,current:terms,reason:'Published the annual bank transfer price to the sandbox.'});
    return {...terms,id,version};
  });
}

export async function annualQuote(store,q,tenantId,account,prior) {
  const price=await currentAnnualPrice(q,account.market);
  if(!price||prior&&prior.receivedMinor!==prior.totalMinor){return null;}
  const inventory=await store.inventory(tenantId,q);
  const properties=await q('SELECT id,country_code FROM dbo.properties WHERE tenant_id=@tenantId',{tenantId});
  const markets=new Map(properties.map(row=>[identifier(row.id),row.country_code]));
  if(!inventory.length||inventory.some(item=>markets.get(identifier(item.propertyId))!==account.market)||(await store.pendingStock(tenantId,q)).length){
    throw conflict('Complete the dwelling inventory in the enrolled market before recording an invoice.');
  }
  const currency=currencies[account.market];
  const agreements=price.rateBps?await q("SELECT propertyid,unitid,rentamount,terms FROM dbo.agreements WHERE tenant_id=@tenantId AND status='active'",{tenantId}):[];
  const lines=dwellingRentLines(inventory,agreements,currency).map(row=>({key:row.key,
    monthlyRentMinor:price.rateBps?row.monthlyRentMinor:null,annualSurchargeMinor:price.rateBps?
      12*dwellingRenewalFeeMinor({baseFeeMinor:0,includedRentMinor:price.thresholdMinor,excessRateBasisPoints:price.rateBps},row.monthlyRentMinor):0})).sort((a,b)=>a.key.localeCompare(b.key));
  const baseMinor=price.baseMinor*inventory.length,surchargeMinor=lines.reduce((sum,line)=>sum+line.annualSurchargeMinor,0);
  const [dates]=await q(`DECLARE @today date=CONVERT(date,SYSUTCDATETIME());
    DECLARE @start date=CASE WHEN CONVERT(date,@previousEnd)>@today THEN CONVERT(date,@previousEnd) ELSE @today END;
    SELECT CONVERT(char(10),@today,23) AS today,CONVERT(char(10),@start,23) AS periodStart,CONVERT(char(10),DATEADD(year,1,@start),23) AS periodEnd`,{previousEnd:prior?.periodEnd||null});
  if(prior&&prior.quantity!==lines.length&&prior.periodEnd>dates.today){
    return null;
  }
  const configured = await destinationSchemaReady(q) ? await currentDestination(q,account.market) : null;
  const destination = configured?.enabled ? configured : null;
  const quote={...(destination ? {destinationId:destination.id} : {}),periodStart:dates.periodStart,periodEnd:dates.periodEnd,priceId:price.id,priceVersion:price.version,issuer:price.issuer,collector:price.collector,accountRef:destination?.accountRef || price.accountRef,
    currency,baseMinor,surchargeMinor,totalMinor:amount(baseMinor+surchargeMinor),quantity:lines.length,lines};
  return {...quote,quoteHash:hash(quote)};
}
