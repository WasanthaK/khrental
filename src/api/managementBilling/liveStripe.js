import {problem} from './contract.js';
import {stripeForm, objectId} from './stripe.js';
import {matchesBasePrice} from './liveCatalog.js';

export const liveWorkspace = (tenantId,env=process.env) =>
  Boolean(tenantId && env.QUIXO_LK_LIVE_TENANT_ID && tenantId.toLowerCase()===env.QUIXO_LK_LIVE_TENANT_ID.toLowerCase());

export const liveMismatch = () => problem(409,'LIVE_BILLING_MISMATCH','The live billing records need reconciliation.');

export function createLiveStripe(env=process.env, fetchImpl=globalThis.fetch) {
  const accountId=env.QUIXO_LK_LIVE_ACCOUNT_ID;
  const productId=env.QUIXO_LK_LIVE_PRODUCT_ID;
  const priceId=env.QUIXO_LK_LIVE_PRICE_ID;
  const configured=()=>/^rk_live_[a-zA-Z0-9]+$/.test(env.STRIPE_LIVE_BILLING_KEY||'') &&
    /^acct_[a-zA-Z0-9]+$/.test(accountId||'') && /^prod_[a-zA-Z0-9]+$/.test(productId||'') &&
    /^price_[a-zA-Z0-9]+$/.test(priceId||'');
  const request=async(method,path,data={},key)=>{
    if(!configured()){throw problem(503,'LIVE_BILLING_CONFIG','The live billing connection is being prepared.');}
    if(!/^\/v1\/[A-Za-z0-9_/]+$/.test(path)||!['GET','POST'].includes(method)||(method==='POST'&&!key)){throw liveMismatch();}
    const form=stripeForm(data);
    const url='https://api.stripe.com'+path+(method==='GET'&&form.size?'?'+form:'');
    const res=await fetchImpl(url,{method,redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{Authorization:'Bearer '+env.STRIPE_LIVE_BILLING_KEY,'Stripe-Version':'2026-09-30.endive',
        ...(method==='POST'?{'Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':key}:{})},
      ...(method==='POST'?{body:form.toString()}:{})});
    if(!res.ok){throw problem(503,'LIVE_STRIPE_UNAVAILABLE','Stripe could not confirm the billing operation.');}
    const value=await res.json();
    if(value?.livemode===false){throw liveMismatch();}
    return value;
  };
  const merchant=async()=>{const a=await request('GET','/v1/account');
    if(a.object!=='account'||a.id!==accountId){throw liveMismatch();}return a;};
  const catalog=async()=>{
    const a=await merchant();
    if(!a.charges_enabled||!a.payouts_enabled){throw liveMismatch();}
    const product=await request('GET','/v1/products/'+productId);
    const price=await request('GET','/v1/prices/'+priceId);
    if(product.object!=='product'||product.id!==productId||product.livemode!==true||!product.active||
      price.id!==priceId||!matchesBasePrice(price,productId)){throw liveMismatch();}
  };
  const promotion=async id=>{
    if(!/^promo_[a-zA-Z0-9]+$/.test(id||'')){throw liveMismatch();}
    const p=await request('GET','/v1/promotion_codes/'+id);
    if(p.id!==id||p.livemode!==true||!p.active||p.max_redemptions!==1||p.times_redeemed!==0){throw liveMismatch();}
    const cid=objectId(p.promotion?.coupon??p.coupon);
    if(!/^[a-zA-Z0-9_-]+$/.test(cid||'')){throw liveMismatch();}
    const coupon=await request('GET','/v1/coupons/'+cid);
    if(coupon.id!==cid||!coupon.valid||coupon.livemode!==true||coupon.duration!=='once'||
      coupon.applies_to?.products?.length!==1||coupon.applies_to.products[0]!==productId){throw liveMismatch();}
    if(Number.isInteger(coupon.amount_off)&&coupon.amount_off>0&&coupon.currency==='lkr'){
      return {amountOff:coupon.amount_off};
    }
    if(Number.isFinite(coupon.percent_off)&&coupon.percent_off>0&&coupon.percent_off<100){
      return {percentOff:coupon.percent_off};
    }
    throw liveMismatch();
  };
  return {livemode:true,accountId,productId,priceId,configured,merchant,catalog,promotion,request};
}
