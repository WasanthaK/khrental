import {problem,identifier} from './contract.js';
import {annualRentCharges} from './localMarketFee.js';

const currencies={LK:'LKR',BN:'BND'};

export async function commercialAnnualRates(q,market=null) {
  const [schema]=await q("SELECT OBJECT_ID('dbo.management_commercial_annual_rates','U') AS ready");
  if(!schema?.ready){return [];}
  return q(`SELECT market,version,base_minor AS baseMinor,threshold_minor AS thresholdMinor,rate_bps AS rateBps
    FROM dbo.management_commercial_annual_rates r
    WHERE version=(SELECT MAX(version) FROM dbo.management_commercial_annual_rates WHERE market=r.market)
    AND (@market IS NULL OR r.market=@market) ORDER BY market`,{market});
}

export async function publishCommercialAnnualRate(store,authorize,actorId,market,input) {
  const {expectedVersion,baseMinor,thresholdMinor,rateBps}=input;
  if(!Object.hasOwn(currencies,market)||!Number.isSafeInteger(expectedVersion)||expectedVersion<1||
     !Number.isSafeInteger(baseMinor)||baseMinor<1||baseMinor>2147483647||
     !Number.isSafeInteger(thresholdMinor)||thresholdMinor<0||thresholdMinor>2147483647||
     !Number.isSafeInteger(rateBps)||rateBps<0||rateBps>10000){
    throw problem(400,'ANNUAL_RATE_INVALID','Enter a positive annual base, a monthly rent threshold, and a percentage from 0 to 100.');
  }
  return store.locked('commercial-annual-rate:'+market,async q=>{
    await authorize(q);
    const [previous]=await commercialAnnualRates(q,market);
    if(!previous){throw problem(503,'ANNUAL_RATE_UNAVAILABLE','Annual enrollment pricing is awaiting setup.');}
    if(previous.baseMinor===baseMinor&&previous.thresholdMinor===thresholdMinor&&previous.rateBps===rateBps){return previous;}
    if(previous.version!==expectedVersion){throw problem(409,'ANNUAL_RATE_CHANGED','Another administrator changed the price. Reload the latest version before editing.');}
    const current={market,version:expectedVersion+1,baseMinor,thresholdMinor,rateBps};
    await q(`INSERT dbo.management_commercial_annual_rates(market,version,base_minor,threshold_minor,rate_bps,published_by)
      VALUES(@market,@version,@baseMinor,@thresholdMinor,@rateBps,@actorId)`,{...current,actorId});
    await store.audit(q,{actorId,action:'commercial.annual_rate_published',resourceId:market,previous,current,
      reason:'Published an annual price for owner enrollment estimates.'});
    return current;
  });
}

export async function annualEnrollmentEstimates(q,tenantId,inventory,properties) {
  const rates=await commercialAnnualRates(q);
  const byProperty=new Map(properties.map(p=>[identifier(p.id),p.country_code]));
  const result=[];
  for(const rate of rates){
    const currency=currencies[rate.market];
    const offer={...rate,currency};
    if(inventory.some(item=>byProperty.get(identifier(item.propertyId))!==rate.market)){
      result.push({...offer,message:'A workspace total is available when all managed dwellings are in the selected billing country.'});
      continue;
    }
    try{
      const agreements=rate.rateBps&&inventory.length?await q("SELECT propertyid,unitid,rentamount,terms FROM dbo.agreements WHERE tenant_id=@tenantId AND status='active'",{tenantId}):[];
      const lines=annualRentCharges(inventory,agreements,rate,currency);
      const baseTotalMinor=rate.baseMinor*inventory.length;
      const surchargeMinor=lines.reduce((sum,line)=>sum+line.annualSurchargeMinor,0);
      const totalMinor=baseTotalMinor+surchargeMinor;
      if(!Number.isSafeInteger(totalMinor)){throw problem(409,'ANNUAL_ESTIMATE_RANGE','The workspace total is too large to display.');}
      result.push({...offer,baseTotalMinor,surchargeMinor,totalMinor});
    }catch(error){
      if(error.status!==409){throw error;}
      result.push({...offer,message:error.message});
    }
  }
  return result;
}
