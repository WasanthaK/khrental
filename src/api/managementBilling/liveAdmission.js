import {identifier} from './contract.js';
import {liveWorkspace} from './liveStripe.js';

export const marketOpen=env=>env.MANAGEMENT_LK_LIVE_MARKET_ENABLED==='true';

export const liveHistoryQuery=`IF OBJECT_ID('dbo.management_live_orders','U') IS NOT NULL
  SELECT TOP 1 id FROM dbo.management_live_orders WHERE tenant_id=@tenantId`;

export async function hasLiveHistory(q,tenantId){
  return (await q(liveHistoryQuery,{tenantId})).length>0;
}

export async function marketStock(store,q,tenantId){
  const inventory=await store.inventory(tenantId,q);
  if(!inventory.length){return false;}
  const properties=await q('SELECT id,country_code FROM dbo.properties WHERE tenant_id=@tenantId',{tenantId});
  const countries=new Map(properties.map(row=>[identifier(row.id),row.country_code]));
  return inventory.every(item=>countries.get(identifier(item.propertyId))==='LK');
}

export async function marketCandidate(store,q,tenantId,env){
  if(!marketOpen(env)){return false;}
  const [choice]=await q(`SELECT p.tenant_id FROM dbo.management_owner_enrollment_preferences p
    JOIN dbo.tenants t ON t.id=p.tenant_id AND t.status='active'
    WHERE p.tenant_id=@tenantId AND p.market='LK' AND p.payment_plan='monthly_card'
    AND NOT EXISTS (SELECT 1 FROM dbo.management_billing_accounts a WHERE a.tenant_id=p.tenant_id)
    AND NOT EXISTS (SELECT 1 FROM dbo.management_customer_comps c WHERE c.tenant_id=p.tenant_id)`,{tenantId});
  return Boolean(choice)&&await marketStock(store,q,tenantId);
}

export async function checkoutAdmission(store,q,tenantId,env){
  const [override]=await q('SELECT checkout_open FROM dbo.management_live_release WITH (UPDLOCK,HOLDLOCK) WHERE tenant_id=@tenantId',{tenantId});
  if(liveWorkspace(tenantId,env)){return Boolean(override?.checkout_open);}
  return (!override||Boolean(override.checkout_open))&&await marketCandidate(store,q,tenantId,env);
}
