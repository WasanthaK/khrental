import {hasLiveHistory,marketCandidate,marketOpen,marketStock} from './liveAdmission.js';
import {customerCompChoices,changeCustomerComp} from './customerComplimentary.js';
import {commercialAnnualRates,publishCommercialAnnualRate} from './commercialAnnualRates.js';
import {currentDestination,destinationSchemaReady,displayDestination,saveDestination,withdrawDestination} from './annualDestinations.js';
import {downloadAnnualProof,pendingAnnualProofs,proofExtensions,proofSchemaReady,requireProofSchema,returnAnnualProof,submitAnnualProof} from './annualTransferProofs.js';
import {createLiveStripe,liveWorkspace} from './liveStripe.js';
import {createLiveCheckout,holdLiveCheckout} from './liveCheckout.js';
import {createLiveEventHandler} from './liveWebhook.js';
import {verifyLiveStripeDelivery} from './contract.js';
import {annualQuote,annualRegister,currentAnnualPrice,publishAnnualPrice,recordAnnualInvoice,verifyAnnualReceipt} from './annualPayments.js';
import {listSandboxCollectors,scheduleSandboxCollector} from './collectorAdministration.js';
import {previewWorkspaceFee} from './localMarketFee.js';
import {listIssuerAssignments,saveIssuerDraft,scheduleIssuer} from './issuerAdministration.js';
import express from 'express';
import {createTenantContextMiddleware} from '../tenant/context.js';
import {isPlatformAdmin} from '../mssql/platformAdminRouter.js';
import {hasActiveTenantMembership,isAdminRole} from '../platform/permissionEngine.js';
import {createBillingStore} from './store.js';
import {createStripeClient} from './stripe.js';
import {createBillingService} from './service.js';
import {uniqueProviderObject} from './recoveryEvidence.js';
import {BILLING_PRODUCT,hash,identifier,parsePricing,pricingPreview,problem,reason,verifyStripeSignature} from './contract.js';

const wrap=fn=>async(req,res,next)=>{try{await fn(req,res,next);}catch(e){next(e);}};
const send=(res,data)=>res.json({data,error:null});
const exact=(input,keys)=>{
  if(!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).some(key=>!keys.includes(key)))
    {throw problem(400,'BILLING_FIELDS_INVALID','Only the documented billing fields are accepted.');}
};
export const assertBillingAdministrator=req=>{
  if(!req.authSession || req.user?.is_dev_bypass || !req.user?.id ||
    !hasActiveTenantMembership({membership:req.membership,tenantId:req.tenantId}) || !isAdminRole({user:req.user,membership:req.membership}))
    {throw problem(403,'BILLING_ADMIN_REQUIRED','An active workspace administrator is required.');}
};

export const createManagementBillingRouter=({env=process.env,store=createBillingStore({env}),stripe=createStripeClient({env}),liveStripe=createLiveStripe(env),
  resolveContext=createTenantContextMiddleware({requireUser:true,auditLabel:'management-billing'}),checkPlatformAdmin=isPlatformAdmin}={})=>{
  const router=express.Router();
  const service=createBillingService({store,stripe,env});
  router.use((_req,res,next)=>env.MANAGEMENT_BILLING_SCHEMA_READY==='true'?next():res.status(503).json({error:'Subscription management is being prepared.',code:'BILLING_SCHEMA_NOT_READY'}));
  router.use(resolveContext);
  router.use((req,res,next)=>req.authSession && req.user?.id && !req.user?.is_dev_bypass?next():res.status(401).json({error:'An authenticated session is required.'}));
  const globalAdmin=wrap(async(req,_res,next)=>{if(!await checkPlatformAdmin(req.user)) {throw problem(403,'PLATFORM_ADMIN_REQUIRED','Platform administrator access is required.');}next();});
  const orgAdmin=wrap(async(req,_res,next)=>{assertBillingAdministrator(req);next();});
  const live=createLiveCheckout({store,stripe:liveStripe,env});
  const billingReady=()=>env.MANAGEMENT_LK_LIVE_RECEIVER_ENABLED==='true'&&Boolean(env.STRIPE_LIVE_WEBHOOK_SECRET)&&liveStripe.configured();
  const onLivePath=async tenantId=>liveWorkspace(tenantId,env)||await hasLiveHistory(store.read,tenantId)||
    (billingReady()&&await marketCandidate(store,store.read,tenantId,env));
  router.post('/admin/live/:tenantId/hold',globalAdmin,wrap(async(req,res)=>{
    exact(req.body,[]);
    const tenantId=identifier(req.params.tenantId);
    if(!await onLivePath(tenantId)){throw problem(404,'LIVE_SCOPE_MISSING','Live workspace not found.');}
    send(res,await holdLiveCheckout({store,stripe:liveStripe,tenantId}));
  }));
  router.use(wrap(async(req,res,next)=>{
    if(req.path.startsWith('/admin/')){return next();}
    assertBillingAdministrator(req);
    const comp=await store.customerComp(req.tenantId);
    if(!comp||(!comp.active&&liveWorkspace(req.tenantId,env))){return next();}
    if((req.method==='GET'&&req.path==='/status')||(req.method==='POST'&&req.path==='/refresh')){
      send(res,{mode:'customer_complimentary',status:comp.active?'complimentary':'ended',expiresAt:comp.expiresAt});
      return;
    }
    throw problem(409,'CUSTOMER_COMP_CHECKOUT_CLOSED','Paid checkout is unavailable for this complimentary customer workspace.');
  }));
  router.use(wrap(async(req,res,next)=>{
      if(req.path.startsWith('/admin/')||req.path==='/enrollment-choice'||!await onLivePath(req.tenantId)){return next();}
      assertBillingAdministrator(req);
      if((req.method==='GET'&&req.path==='/status')||(req.method==='POST'&&req.path==='/refresh')){
        if(req.method==='POST'){exact(req.body,[]);}
        const summary=await live.summary(req.tenantId);
        if(!liveWorkspace(req.tenantId,env)&&!await hasLiveHistory(store.read,req.tenantId)){
          summary.inventory=await store.inventory(req.tenantId);
          summary.enrollment=await store.ownerEnrollment(req.tenantId,summary.inventory);
          if(summary.enrollment){summary.enrollment.lkMonthlyAvailable=summary.checkoutOpen;}
        }
        return send(res,summary);
      }
      if(req.method==='POST'&&(req.path==='/live/checkout'||(req.path==='/checkout'&&liveWorkspace(req.tenantId,env)))){
        exact(req.body,['requestId','inventoryHash']);
        return send(res,await live.checkout({tenantId:req.tenantId,actorId:req.user.id,id:req.body.requestId,inventoryHash:req.body.inventoryHash}));
      }
      if(req.method==='POST'&&req.path==='/cancel-renewal'){
        exact(req.body,['requestId','orderId','periodEnd']);
        return send(res,await live.cancelRenewal({...req.body,tenantId:req.tenantId,actorId:req.user.id}));
      }
      throw problem(409,'LIVE_ACTION_UNAVAILABLE','This action is unavailable for this live workspace.');
  }));
  const authorizeAdmin=req=>async q=> {
      if (!await checkPlatformAdmin(req.user,{query:async(statement,params)=>(await q(statement,params))[0]||null,env})) {
        throw problem(403,'PLATFORM_ADMIN_REQUIRED','Platform administrator access is required.');
      }
  };
  router.get('/admin/customer-complimentary',globalAdmin,wrap(async(_req,res)=>{
    res.set('Cache-Control','private, no-store');
    send(res,await customerCompChoices(store.read));
  }));
  router.post('/admin/customer-complimentary/:tenantId',globalAdmin,wrap(async(req,res)=>{
    exact(req.body,['expectedVersion','mode','expiresAt','reason']);
    send(res,await changeCustomerComp({store,authorize:authorizeAdmin(req),tenantId:identifier(req.params.tenantId),actorId:req.user.id,input:req.body}));
  }));
  router.get('/admin/commercial-annual-rates',globalAdmin,wrap(async(_req,res)=>{
    res.set('Cache-Control','private, no-store');send(res,await commercialAnnualRates(store.read));
  }));
  router.put('/admin/commercial-annual-rates/:market',globalAdmin,wrap(async(req,res)=>{
    exact(req.body,['expectedVersion','baseMinor','thresholdMinor','rateBps']);
    send(res,await publishCommercialAnnualRate(store,authorizeAdmin(req),req.user.id,req.params.market,req.body));
  }));
  router.use('/admin/annual',globalAdmin,wrap(async(_req,_res,next)=>{
    const [schema]=await store.read("SELECT OBJECT_ID('dbo.management_sandbox_annual_receipts','U') AS ready");
    if(!schema?.ready){throw problem(503,'ANNUAL_REGISTER_UNAVAILABLE','The annual sandbox register is awaiting database setup.');}
    next();
  }));
  router.put('/annual/invoices/:invoiceId/proofs/:proofId',orgAdmin,
    express.raw({type:Object.keys(proofExtensions),limit:'5mb',inflate:false}),wrap(async(req,res)=>{
      send(res,await submitAnnualProof({store,tenantId:req.tenantId,actorId:req.user.id,invoiceId:req.params.invoiceId,
        proofId:req.params.proofId,bytes:req.body,mediaType:req.get('Content-Type')?.split(';')[0].trim().toLowerCase()}));
    }));
  router.get('/admin/annual/proofs',wrap(async(_req,res)=>{
    send(res,await proofSchemaReady(store.read)?await pendingAnnualProofs(store.read):[]);
  }));
  router.get('/admin/annual/proofs/:id/file',wrap(async(req,res)=>{
    await requireProofSchema(store.read);
    const id=identifier(req.params.id);
    const file=await downloadAnnualProof(store.read,id);
    res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"sandbox; default-src 'none'",'Content-Type':file.mediaType,
      'Content-Disposition':'attachment; filename="transfer-proof-'+id+'.'+proofExtensions[file.mediaType]+'"'});
    res.send(file.bytes);
  }));
  router.post('/admin/annual/proofs/:id/return',wrap(async(req,res)=>{
    exact(req.body,['tenantId','reason']);
    await requireProofSchema(store.read);
    send(res,await returnAnnualProof({store,actorId:req.user.id,authorize:authorizeAdmin(req),input:{...req.body,id:req.params.id}}));
  }));
  router.get('/admin/annual/workspaces',wrap(async(_req,res)=>send(res,await store.read(`SELECT DISTINCT t.id,t.name,t.status
    FROM dbo.management_sandbox_annual_invoices i JOIN dbo.tenants t ON t.id=i.tenant_id ORDER BY t.name,t.id`))));
  router.use('/admin/annual/destinations',wrap(async(_req,res,next)=>{
    res.set('Cache-Control','private, no-store');
    if (!await destinationSchemaReady(store.read)) {throw problem(503,'ANNUAL_DESTINATION_SETUP','Bank account and QR setup is awaiting a database update.');}
    next();
  }));
  router.get('/admin/annual/destinations/:market',wrap(async(req,res)=>{
    send(res,{destination:displayDestination(await currentDestination(store.read,req.params.market))});
  }));
  router.put('/admin/annual/destinations/:market',wrap(async(req,res)=>{
    exact(req.body,['expectedVersion','accountRef','payee','bankName','accountNumber','qrImage']);
    send(res,await saveDestination({store,market:req.params.market,actorId:req.user.id,input:req.body,authorize:authorizeAdmin(req)}));
  }));
  router.post('/admin/annual/destinations/:market/withdraw',wrap(async(req,res)=>{
    exact(req.body,['expectedVersion']);
    send(res,await withdrawDestination({store,actorId:req.user.id,market:req.params.market,expectedVersion:req.body.expectedVersion,authorize:authorizeAdmin(req)}));
  }));
  router.get('/admin/annual/prices/:market',wrap(async(req,res)=>send(res,{price:await currentAnnualPrice(store.read,req.params.market)})));
  router.post('/admin/annual/prices',wrap(async(req,res)=>{
    exact(req.body,['market','expectedVersion','baseMinor','surcharge','thresholdMinor','rateBps','issuer','collector','accountRef']);
    send(res,await publishAnnualPrice({store,actorId:req.user.id,input:req.body,authorize:authorizeAdmin(req)}));
  }));
  router.get('/admin/annual/workspaces/:tenantId',wrap(async(req,res)=>{
    const tenantId=identifier(req.params.tenantId);
    send(res,await store.locked(tenantId,async q=>{
      const account=await store.account(tenantId,q);
      const register=await annualRegister(q,tenantId);
      if(!account){return {...register,quote:null,message:'Enroll this test workspace in a billing market first.'};}
      const [test]=await q("SELECT id FROM dbo.tenants WHERE id=@tenantId AND [plan]='development-testing' AND status='active'",{tenantId});
      const hasActivity=account.stripe_customer_id||account.stripe_subscription_id||
        (await q("SELECT TOP 1 id FROM dbo.management_billing_commands WHERE tenant_id=@tenantId AND (status='pending' OR kind IN ('checkout','reactivation'))",{tenantId})).length;
      if(!test||liveWorkspace(tenantId,env)||hasActivity||account.risk_hold||account.comp_type){
        return {...register,market:account.market,quote:null,message:'This workspace is unavailable for annual sandbox billing.'};
      }
      let quote;
      try{quote=await annualQuote(store,q,tenantId,account,register.invoices[0]);}
      catch(error){
        if(![400,409].includes(error.status)){throw error;}
        return {...register,market:account.market,quote:null,message:error.message};
      }
      const current=register.invoices[0];
      const message=quote||current?.receivedMinor<current?.totalMinor?'':current?
        'The dwelling count changed. Prepare the renewal when the current term ends.':'Publish an annual price for this market to prepare its first invoice.';
      return {...register,market:account.market,quote,message};
    }));
  }));
  router.post('/admin/annual/invoices',wrap(async(req,res)=>{
    exact(req.body,['tenantId','requestId','currency','priceId','quantity','periodStart','periodEnd','quoteHash','totalMinor','invoiceRef','documentRef']);
    send(res,await recordAnnualInvoice({store,env,actorId:req.user.id,input:req.body,authorize:authorizeAdmin(req)}));
  }));
  router.post('/admin/annual/receipts',wrap(async(req,res)=>{
    exact(req.body,['tenantId','invoiceId','invoiceRef','accountRef','bankRef','currency','amountMinor','settledOn','evidenceRef','proofId']);
    send(res,await verifyAnnualReceipt({store,env,actorId:req.user.id,input:req.body,authorize:authorizeAdmin(req)}));
  }));
  router.get('/admin/collectors',globalAdmin,wrap(async(_req,res)=>send(res,await listSandboxCollectors(store))));
  router.post('/admin/collectors',globalAdmin,wrap(async(req,res)=>{
    exact(req.body,['market','provider','receivingAccount','effectiveAt','approvalReference']);
    send(res,await scheduleSandboxCollector(store,req.user.id,req.body,authorizeAdmin(req)));
  }));
  router.get('/admin/issuer-assignments',globalAdmin,wrap(async(_req,res)=>send(res,await listIssuerAssignments(store))));
  router.post('/admin/issuer-assignments',globalAdmin,wrap(async(req,res)=>{
    exact(req.body,['market','issuerCountry','legalName']);
    send(res,await saveIssuerDraft(store,req.user.id,req.body));
  }));
  router.post('/admin/issuer-assignments/:id/schedule',globalAdmin,wrap(async(req,res)=>{
    exact(req.body,['effectiveAt','approvalReference']);
    send(res,await scheduleIssuer(store,req.user.id,req.params.id,req.body));
  }));
  router.get('/admin/pricing',globalAdmin,wrap(async(_req,res)=>send(res,{versions:await store.listPricing(),sandboxConfigured:stripe.configured(),liveChargingEnabled:false})));
  router.post('/admin/pricing/preview',globalAdmin,wrap(async(req,res)=>{
    if (req.body?.workspaceId!==undefined) {
      const saved=req.body.versionId!==undefined;
      exact(req.body,[saved?'versionId':'rules','workspaceId']);
      const pricing=saved?{versionId:identifier(req.body.versionId)}:{rules:parsePricing(req.body.rules)};
      return send(res,await previewWorkspaceFee(store,{...pricing,tenantId:identifier(req.body.workspaceId)}));
    }
    exact(req.body,['rules','quantity']);send(res,pricingPreview(parsePricing(req.body.rules),req.body.quantity));
  }));
  router.post('/admin/pricing',globalAdmin,wrap(async(req,res)=>{
    exact(req.body,['rules','expectedVersion']);
    if(!Number.isInteger(req.body.expectedVersion)||req.body.expectedVersion<0) {throw problem(400,'BILLING_VERSION_INVALID','The current pricing version is required.');}
    const rules=parsePricing(req.body.rules);
    if(rules.market==='BN'&&rules.billingCurrency!=='BND'){throw problem(400,'BILLING_CURRENCY_INVALID','Enter the Brunei monthly fee in BND.');}
    send(res,await store.savePricing({rules,expectedVersion:req.body.expectedVersion,actorId:req.user.id}));
  }));
  router.post('/admin/pricing/:id/publish-sandbox',globalAdmin,wrap(async(req,res)=>{
    exact(req.body,[]);const id=identifier(req.params.id);await stripe.assertAccount();
    if(env.MANAGEMENT_RECOVERY_SCHEMA_READY==='true'){
      const authorize=async q=>{
        if(!await checkPlatformAdmin(req.user,{query:async(statement,params)=>(await q(statement,params))[0]||null,env})){
          throw problem(403,'PLATFORM_ADMIN_REQUIRED','Platform administrator access is required.');
        }
      };
      const prepared=await store.locked(`pricing-publication:${id}`,async q=>{
        await authorize(q);
        const record=(await q('SELECT * FROM dbo.management_pricing_versions WHERE id=@id',{id}))[0];
        if(!record){throw problem(404,'BILLING_PRICING_NOT_FOUND','Pricing version not found.');}
        if(record.status==='sandbox_published'){return {completed:true,stripePriceId:record.stripe_price_id};}
        const rules=parsePricing(JSON.parse(record.rules_json));
        if(rules.market==='BN'&&rules.billingCurrency!=='BND'){throw problem(409,'BILLING_CURRENCY_INVALID','Create a Brunei price in BND before publishing.');}
        if(!pricingPreview(rules,1).ready){throw problem(409,'BILLING_PRICING_INCOMPLETE','Complete the pricing decision before sandbox publication.');}
        const attempts=await q("SELECT current_hash,created_at FROM dbo.management_billing_audit WHERE resource_id=@id AND action='pricing.publication.attempt' ORDER BY created_at",{id});
        if(attempts.some(row=>row.current_hash!==hash(rules))){throw problem(409,'BILLING_RECOVERY_INTENT_CHANGED','The saved publication terms changed.');}
        if(attempts.length>=8){throw problem(409,'BILLING_RECOVERY_REVIEW','This price publication requires review.');}
        await store.audit(q,{actorId:req.user.id,action:'pricing.publication.attempt',resourceId:id,current:rules,reason:'Persisted immutable pricing intent and original provider key before publication.'});
        return {rules,recovering:attempts.length>0};
      });
      if(prepared.completed){return send(res,{id,stripePriceId:prepared.stripePriceId});}
      const result=await store.locked(`pricing-publication:${id}`,async q=>{
        await authorize(q);
        const record=(await q('SELECT * FROM dbo.management_pricing_versions WHERE id=@id',{id}))[0];
        if(!record||hash(parsePricing(JSON.parse(record.rules_json)))!==hash(prepared.rules)){
          throw problem(409,'BILLING_RECOVERY_INTENT_CHANGED','The saved publication terms changed.');
        }
        if(record.status==='sandbox_published'){return {id,stripePriceId:record.stripe_price_id};}
        const rules=prepared.rules;
        const currency=rules.billingCurrency.toLowerCase();
        const matches=p=>p.livemode===false&&p.active&&p.currency===currency&&p.unit_amount===rules.baseFeeMinor&&
          p.type==='recurring'&&p.billing_scheme==='per_unit'&&p.recurring?.interval==='month'&&p.recurring.interval_count===1&&
          p.recurring.usage_type==='licensed'&&!p.recurring.trial_period_days&&!p.transform_quantity;
        let reusable=null;
        let selected=await uniqueProviderObject({stripe,path:'/v1/prices',params:{product:BILLING_PRODUCT},matches:p=>{
          if(currency==='usd'&&matches(p)&&!reusable){reusable=p;}
          return p.metadata?.pricing_version===id;
        }});
        if(selected&&!matches(selected)){throw problem(409,'BILLING_PRICE_MISMATCH','The original provider price changed and needs review.');}
        if(!selected && prepared.recovering){
          throw problem(409,'BILLING_RECOVERY_EVIDENCE_REQUIRED','Review the original publication. Its provider price could not be confirmed.');
        }
        selected=selected||reusable;
        if(!selected){
          const age=(await q("SELECT DATEDIFF_BIG(second,created_at,SYSUTCDATETIME()) AS age FROM dbo.management_pricing_versions WHERE id=@id",{id}))[0]?.age;
          if(!Number.isFinite(Number(age))||age>=23*3600){throw problem(409,'BILLING_RECOVERY_EVIDENCE_REQUIRED','The older price publication needs provider evidence.');}
          await stripe.request('POST','/v1/prices',{product:BILLING_PRODUCT,currency:rules.billingCurrency.toLowerCase(),unit_amount:rules.baseFeeMinor,
            recurring:{interval:'month',usage_type:'licensed'},metadata:{pricing_version:id,market:rules.market}},`quixo:pricing:${id}`);
          selected=await uniqueProviderObject({stripe,path:'/v1/prices',params:{product:BILLING_PRODUCT},matches:p=>p.metadata?.pricing_version===id});
          if(!selected||!matches(selected)){throw problem(503,'BILLING_RECOVERY_UNCONFIRMED','The provider has not confirmed this price.');}
        }
        await service.price(selected.id,rules,id);
        await q("UPDATE dbo.management_pricing_versions SET status='sandbox_published',stripe_price_id=@price,published_at=SYSUTCDATETIME() WHERE id=@id",{id,price:selected.id});
        await store.audit(q,{actorId:req.user.id,action:'pricing.sandbox_published',resourceId:id,previous:record,current:{price:selected.id,rules},reason:rules.reason});
        return {id,stripePriceId:selected.id};
      });
      return send(res,result);
    }
    const result=await store.locked(`pricing-publication:${id}`,async q=>{
      const record=(await q('SELECT * FROM dbo.management_pricing_versions WHERE id=@id',{id}))[0];
      if(!record) {throw problem(404,'BILLING_PRICING_NOT_FOUND','Pricing version not found.');}
      if(record.status==='sandbox_published') {return {id,stripePriceId:record.stripe_price_id};}
      const rules=parsePricing(JSON.parse(record.rules_json));
      if(!pricingPreview(rules,1).ready) {throw problem(409,'BILLING_PRICING_INCOMPLETE','Set the threshold, adjustment decision and effective date before sandbox publication.');}
      if(rules.market==='BN'&&rules.billingCurrency!=='BND'){throw problem(409,'BILLING_CURRENCY_INVALID','Create a Brunei price in BND before publishing.');}
      if(rules.billingCurrency!=='USD'){
        throw problem(503,'BILLING_RECOVERY_REQUIRED','Local currency publication requires recoverable price publication.');
      }
      const prices=await stripe.request('GET','/v1/prices',{product:BILLING_PRODUCT,active:true,limit:100});
      let selected=prices.data.find(p=>p.currency==='usd' && p.unit_amount===rules.baseFeeMinor && p.billing_scheme==='per_unit' &&
        p.recurring?.interval==='month' && p.recurring.interval_count===1 && p.recurring.usage_type==='licensed' && !p.recurring.trial_period_days && !p.transform_quantity);
      if(!selected) {selected=await stripe.request('POST','/v1/prices',{product:BILLING_PRODUCT,currency:rules.billingCurrency.toLowerCase(),unit_amount:rules.baseFeeMinor,
        recurring:{interval:'month',usage_type:'licensed'},metadata:{pricing_version:id,market:rules.market}},`quixo:pricing:${id}`);}
      await service.price(selected.id,rules,id);
      await q(`UPDATE dbo.management_pricing_versions SET status='sandbox_published',stripe_price_id=@price,published_at=SYSUTCDATETIME() WHERE id=@id`,{id,price:selected.id});
      await store.audit(q,{actorId:req.user.id,action:'pricing.sandbox_published',resourceId:id,previous:record,current:{price:selected.id,rules},reason:rules.reason});
      return {id,stripePriceId:selected.id};
    });send(res,result);
  }));
  router.post('/admin/enroll',globalAdmin,wrap(async(req,res)=>{
    exact(req.body,['tenantId','reason','market','useApprovedSandboxBaseline']);
    if(!['LK','BN'].includes(req.body.market) || typeof req.body.useApprovedSandboxBaseline!=='boolean')
      {throw problem(400,'BILLING_ENROLLMENT_INVALID','Choose an explicit market and sandbox pricing policy.');}
    await store.enroll({tenantId:identifier(req.body.tenantId),actorId:req.user.id,reason:reason(req.body.reason),market:req.body.market,useApprovedSandboxBaseline:req.body.useApprovedSandboxBaseline});send(res,{enrolled:true});
  }));
  router.get('/admin/complimentary/:tenantId',globalAdmin,wrap(async(req,res)=>{
    send(res,await store.complimentaryStatus(identifier(req.params.tenantId)));
  }));
  router.post('/admin/complimentary/:tenantId',globalAdmin,wrap(async(req,res)=>{
    exact(req.body,['mode','expiresAt','reason','expectedVersion']);
    send(res,await store.setComplimentary({tenantId:identifier(req.params.tenantId),actorId:req.user.id,...req.body}));
  }));
  router.get('/admin/owner-enrollments',globalAdmin,wrap(async(_req,res)=>{
    res.set('Cache-Control','private, no-store');
    send(res,await store.pendingOwnerEnrollments());
  }));
  router.get('/status',orgAdmin,wrap(async(req,res)=>{
    const summary=await service.summary(req.tenantId);
    if(summary.status==='not_enrolled'){
      summary.enrollment=await store.ownerEnrollment(req.tenantId,summary.inventory);
      if(summary.enrollment&&marketOpen(env)&&billingReady()){
        summary.enrollment.lkMonthlyAvailable=await marketStock(store,store.read,req.tenantId);
      }
    }
    send(res,summary);
  }));
  router.post('/enrollment-choice',orgAdmin,wrap(async(req,res)=>{
    exact(req.body,['market','plan','expectedVersion']);
    send(res,await store.saveEnrollmentChoice({...req.body,tenantId:req.tenantId,actorId:req.user.id}));
  }));
  router.post('/stock/prepare',orgAdmin,wrap(async(req,res)=>{
    exact(req.body,['records','reason']);
    send(res,await store.stageStock({tenantId:req.tenantId,actorId:req.user.id,records:req.body.records,reason:reason(req.body.reason)}));
  }));
  router.post('/stock/withdraw',orgAdmin,wrap(async(req,res)=>{
    exact(req.body,['ids','reason']);
    send(res,await store.withdrawStock({tenantId:req.tenantId,actorId:req.user.id,ids:req.body.ids,reason:reason(req.body.reason)}));
  }));
  router.post('/stock/cessation-preview',orgAdmin,wrap(async(req,res)=>{
    exact(req.body,['propertyId','unitId']);
    send(res,await service.cessationPreview({tenantId:req.tenantId,actorId:req.user.id,
      propertyId:identifier(req.body.propertyId),unitId:req.body.unitId===null?null:identifier(req.body.unitId)}));
  }));
  router.post('/stock/cessation',orgAdmin,wrap(async(req,res)=>{
    exact(req.body,['requestId','propertyId','unitId','inventoryHash','reason']);
    if(typeof req.body.inventoryHash!=='string'||!/^[a-f0-9]{64}$/.test(req.body.inventoryHash)){throw problem(400,'BILLING_PREVIEW_REQUIRED','Review the current managed inventory before ending management.');}
    send(res,await service.ceaseStock({tenantId:req.tenantId,actorId:req.user.id,id:identifier(req.body.requestId),
      propertyId:identifier(req.body.propertyId),unitId:req.body.unitId===null?null:identifier(req.body.unitId),
      inventoryHash:req.body.inventoryHash,reason:reason(req.body.reason)}));
  }));
  router.post('/stock/restoration-preview',orgAdmin,wrap(async(req,res)=>{
    exact(req.body,['propertyId','unitId']);
    send(res,await service.restorationPreview({tenantId:req.tenantId,actorId:req.user.id,
      propertyId:identifier(req.body.propertyId),unitId:req.body.unitId===null?null:identifier(req.body.unitId)}));
  }));
  router.post('/stock/restore',orgAdmin,wrap(async(req,res)=>{
    exact(req.body,['requestId','propertyId','unitId','inventoryHash','reason']);
    if(typeof req.body.inventoryHash!=='string'||!/^[a-f0-9]{64}$/.test(req.body.inventoryHash)){throw problem(400,'BILLING_PREVIEW_REQUIRED','Review restoration before confirming it.');}
    send(res,await service.restoreStock({tenantId:req.tenantId,actorId:req.user.id,id:identifier(req.body.requestId),
      propertyId:identifier(req.body.propertyId),unitId:req.body.unitId===null?null:identifier(req.body.unitId),
      inventoryHash:req.body.inventoryHash,reason:reason(req.body.reason)}));
  }));
  router.post('/stock/split-preview',orgAdmin,wrap(async(req,res)=>{
    exact(req.body,['propertyId','units']);
    send(res,await service.splitPreview({tenantId:req.tenantId,actorId:req.user.id,propertyId:identifier(req.body.propertyId),units:req.body.units}));
  }));
  router.post('/stock/split',orgAdmin,wrap(async(req,res)=>{
    exact(req.body,['requestId','propertyId','units','inventoryHash','reason']);
    if(typeof req.body.inventoryHash!=='string'||!/^[a-f0-9]{64}$/.test(req.body.inventoryHash)){throw problem(400,'BILLING_PREVIEW_REQUIRED','Review the split before confirming it.');}
    send(res,await service.splitStock({tenantId:req.tenantId,actorId:req.user.id,id:identifier(req.body.requestId),propertyId:identifier(req.body.propertyId),
      units:req.body.units,inventoryHash:req.body.inventoryHash,reason:reason(req.body.reason)}));
  }));
  router.get('/invoices/:id/local-fee',orgAdmin,wrap(async(req,res)=>send(res,await service.localInvoiceReceipt(req.tenantId,req.params.id))));
  router.post('/refresh',orgAdmin,wrap(async(req,res)=>{exact(req.body,[]);send(res,await service.refresh(req.tenantId));}));
  const command=(kind,extraKeys,run)=>router.post(`/${kind}`,orgAdmin,wrap(async(req,res)=>{
    exact(req.body,['requestId',...extraKeys]);
    send(res,await run({tenantId:req.tenantId,id:identifier(req.body.requestId),actorId:req.user.id,...Object.fromEntries(extraKeys.map(key=>[key,req.body[key]]))}));
  }));
  router.post('/reactivation-review',orgAdmin,wrap(async(req,res)=>{
    exact(req.body,['controlId']);
    send(res,await service.reviewReactivation({tenantId:req.tenantId,actorId:req.user.id,
      controlId:req.body.controlId==null?null:identifier(req.body.controlId)}));
  }));
  command('reactivation',['controlId','reviewHash'],args=>{
    if(typeof args.reviewHash!=='string'||!/^[a-f0-9]{64}$/.test(args.reviewHash)){
      throw problem(400,'BILLING_PREVIEW_REQUIRED','Review the new period before continuing.');
    }
    return service.reactivate({...args,controlId:args.controlId==null?null:identifier(args.controlId)});
  });
  command('checkout',['inventoryHash'],service.checkout);
  command('portal',[],service.portal);
  command('quantity-preview',[],service.quantityPreview);
  command('quantity-apply',['previewId'],args=>service.quantityApply({...args,previewId:identifier(args.previewId)}));
  command('reconcile-cancellation',[],service.reconcileCancellation);
  command('cancellation',['cancelAtPeriodEnd'],args=>{
    if(typeof args.cancelAtPeriodEnd!=='boolean') {throw problem(400,'BILLING_CANCEL_INVALID','Choose whether the subscription ends at renewal.');}
    return service.cancel(args);
  });
  router.use((error,_req,res,_next)=>res.status(error.status||500).json({error:error.status?error.message:'Subscription management could not complete this request.',code:error.code||'BILLING_ERROR'}));
  return router;
};

export const createManagementBillingWebhook=({env=process.env,store=createBillingStore({env}),stripe=createStripeClient({env})}={})=>{
  const router=express.Router();
  router.post('/',(req,res,next)=>env.MANAGEMENT_BILLING_SCHEMA_READY==='true' && stripe.configured() && env.STRIPE_SANDBOX_WEBHOOK_SECRET?
    next():res.sendStatus(404),express.raw({type:'application/json',limit:'256kb'}),wrap(async(req,res)=>{
    const event=verifyStripeSignature({body:req.body,signature:req.headers['stripe-signature'],secret:env.STRIPE_SANDBOX_WEBHOOK_SECRET});
    send(res,await createBillingService({store,stripe,env}).webhook(event));
  }));
  router.use((error,_req,res,_next)=>res.status(error.status||500).json({error:error.status?error.message:'Webhook reconciliation failed.',code:error.code||'BILLING_WEBHOOK_ERROR'}));
  return router;
};


export const createLiveBillingWebhook=({env=process.env,store=createBillingStore({env}),stripe=createLiveStripe(env)}={})=>{
  const router=express.Router();
  const processEvent=createLiveEventHandler({store,stripe});
  router.post('/',(_req,res,next)=>env.MANAGEMENT_LK_LIVE_RECEIVER_ENABLED==='true'&&stripe.configured()&&env.STRIPE_LIVE_WEBHOOK_SECRET?
    next():res.sendStatus(404),express.raw({type:'application/json',limit:'256kb'}),wrap(async(req,res)=>{
    const event=verifyLiveStripeDelivery({body:req.body,signature:req.headers['stripe-signature'],
      secret:env.STRIPE_LIVE_WEBHOOK_SECRET,accountId:stripe.accountId});
    send(res,await processEvent(event));
  }));
  router.use((err,_req,res,_next)=>res.status(err.status||503).json({code:err.code||'LIVE_RECONCILIATION_PENDING'}));
  return router;
};
