import {complimentaryChange,problem} from './contract.js';

// The absence of a record preserves the workspace's original billing path.
// Keep expired and revoked records so a former pilot cannot regain free writes.
export const customerCompQuery = `IF OBJECT_ID(N'dbo.management_customer_comps',N'U') IS NOT NULL
  SELECT mode,expires_at AS expiresAt,version,
    CASE WHEN mode='ongoing' OR (mode='fixed' AND expires_at>SYSUTCDATETIME()) THEN 1 ELSE 0 END AS active
  FROM dbo.management_customer_comps WITH (HOLDLOCK) WHERE tenant_id=@tenantId`;
export const readCustomerComp = async (q,tenantId) => (await q(customerCompQuery,{tenantId}))[0] ?? null;

export async function customerCompChoices(q) {
  const [schema]=await q("SELECT OBJECT_ID('dbo.management_customer_comps','U') AS ready");
  if(!schema?.ready){throw problem(503,'CUSTOMER_COMP_SETUP','Customer complimentary access is awaiting database setup.');}
  return q(`SELECT t.id,COALESCE(NULLIF(TRIM(t.name),''),t.slug) AS name,t.slug,
    c.mode,c.version,c.expires_at AS expiresAt,
    CASE WHEN c.mode='ongoing' OR c.expires_at>SYSUTCDATETIME() THEN 1 ELSE 0 END AS active
    FROM dbo.tenants t LEFT JOIN dbo.management_customer_comps c ON c.tenant_id=t.id
    WHERE t.status='active' AND (c.tenant_id IS NOT NULL OR (
      NOT EXISTS (SELECT 1 FROM dbo.management_live_orders o WHERE o.tenant_id=t.id)
      AND NOT EXISTS (SELECT 1 FROM dbo.management_live_release r WHERE r.tenant_id=t.id AND r.checkout_open=1)
      AND NOT EXISTS (SELECT 1 FROM dbo.management_billing_accounts b WHERE b.tenant_id=t.id)))
    ORDER BY t.name,t.slug,t.id`);
}

export function changeCustomerComp({store,authorize,tenantId,actorId,input}) {
  return store.locked(tenantId,async q=>{
    await authorize(q);
    const [workspace]=await q("SELECT id FROM dbo.tenants WHERE id=@tenantId AND status='active'",{tenantId});
    if(!workspace){throw problem(409,'CUSTOMER_COMP_WORKSPACE','Select an active customer workspace.');}
    const [instant]=await q('SELECT SYSUTCDATETIME() AS checkedAt');
    const change=complimentaryChange(input,instant.checkedAt.getTime());
    const previous=await readCustomerComp(q,tenantId);
    if((previous?.version??1)!==change.expectedVersion){throw problem(409,'CUSTOMER_COMP_CHANGED','Access changed. Refresh the customer list and review the current access.');}
    if(change.mode==='revoke'&&!previous?.active){throw problem(409,'CUSTOMER_COMP_INACTIVE','There is no active grant to end.');}
    if(change.mode!=='revoke'){
      const [activity]=await q(`SELECT 1 AS blocked WHERE EXISTS (SELECT 1 FROM dbo.management_live_orders WHERE tenant_id=@tenantId)
        OR EXISTS (SELECT 1 FROM dbo.management_live_release WHERE tenant_id=@tenantId AND checkout_open=1)
        OR EXISTS (SELECT 1 FROM dbo.management_billing_accounts WHERE tenant_id=@tenantId)`,{tenantId});
      if(activity){throw problem(409,'CUSTOMER_COMP_BILLING','This workspace already has billing activity or open checkout. Review its billing before granting free access.');}
    }
    const values={tenantId,mode:change.mode,expiry:change.expiresAt?new Date(change.expiresAt):null,version:change.expectedVersion+1};
    if(previous){await q('UPDATE dbo.management_customer_comps SET mode=@mode,expires_at=@expiry,version=@version WHERE tenant_id=@tenantId',values);}
    else{await q('INSERT dbo.management_customer_comps(tenant_id,mode,expires_at,version) VALUES(@tenantId,@mode,@expiry,@version)',values);}
    await store.audit(q,{tenantId,actorId,action:'customer.comp.'+change.mode,resourceId:tenantId,
      previous:previous&&{mode:previous.mode,expiresAt:previous.expiresAt},current:{mode:change.mode,expiresAt:change.expiresAt},reason:change.reason});
    return readCustomerComp(q,tenantId);
  });
}
