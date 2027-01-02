// Approved LK owner pilot, in whole LKR. Saving a selection never creates a
// subscription, a payment instruction or a management entitlement.
export function ownerPlanRates(env) {
  if (env?.LK_OWNER_PLAN_REVIEW_ENABLED!=='true') {return null;}
  return {version:'lk-owner-monthly-v1',first:750,additional:150,currency:'LKR',period:'month'};
}

export function previewTerms(rates,otherHomes,trialEnd) {
  if(!rates||!Number.isSafeInteger(otherHomes)||otherHomes<0) {return null;}
  const monthly=rates.first+rates.additional*otherHomes;
  if(!Number.isSafeInteger(monthly)) {return null;}
  return {...rates,homes:otherHomes+1,monthly,trialEnd};
}

// Run inside the owner transaction. Count only active homes selected by this
// owner, once per property. A listing, an interest click and a draft cost zero.
// Suppress a second path if billing already exists or checkout is in progress.
export async function ownerPlanPreview(q,key,env,trialEnd) {
  const rates=ownerPlanRates(env);
  if(!rates) {return null;}
  const [row]=await q(`SELECT (
    SELECT COUNT(DISTINCT h.property_id)
    FROM dbo.lk_home_handovers h WITH(UPDLOCK,HOLDLOCK)
    JOIN dbo.agreements a ON a.id=h.agreement_id AND a.tenant_id=h.tenant_id
      AND a.propertyid=h.property_id AND a.renteeid=h.renter AND a.status='active' AND a.unitid IS NULL
    JOIN dbo.properties p ON p.id=h.property_id AND p.tenant_id=h.tenant_id AND p.country_code='LK'
    WHERE h.tenant_id=@tenant AND h.principal=@principal AND h.property_id<>@home
      AND h.trial_at<=SYSUTCDATETIME() AND DATEADD(day,45,h.trial_at)>SYSUTCDATETIME()
      AND JSON_VALUE(h.details,'$.trialChoice.value')='interest'
      AND JSON_VALUE(h.details,'$.trialChoice.selection.version')=@planVersion
    ) AS otherHomes
    WHERE NOT EXISTS(SELECT 1 FROM dbo.management_billing_accounts WITH(HOLDLOCK) WHERE tenant_id=@tenant)
      AND NOT EXISTS(SELECT 1 FROM dbo.management_customer_comps WITH(HOLDLOCK) WHERE tenant_id=@tenant)
      AND NOT EXISTS(SELECT 1 FROM dbo.management_live_orders WITH(HOLDLOCK) WHERE tenant_id=@tenant AND closed_at IS NULL)`,
  {...key,planVersion:rates.version});
  return previewTerms(rates,row?.otherHomes,trialEnd);
}
