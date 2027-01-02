// This guard is for new marketing work only. Never gate an existing tenancy,
// a reply to a complaint, paying an instalment or access to saved documents.
export async function checkMarketing(q,actor){
  if(!(await q("SELECT OBJECT_ID('dbo.lk_home_handovers','U') AS available"))[0]?.available){return;}
  const [hold]=await q(`SELECT TOP(1) h.agreement_id FROM dbo.lk_home_handovers h WITH(HOLDLOCK)
    WHERE h.principal=@payer AND h.fee>0 AND h.handed_at IS NOT NULL
    AND JSON_VALUE(h.details,'$.dispute.stage')='paused'
    AND JSON_VALUE(h.details,'$.receipt.id') IS NULL`,{payer:actor});
  if(hold){
    throw Object.assign(new Error('Open your broker fee case to review the balance before advertising again.'),
      {code:'FEE_REVIEW_REQUIRED',status:409});
  }
}

// One vote per verified participant per handover. No individual scores,
// private identifiers, credit counts or amounts in directory results.
export async function directoryScores(q,profiles){
  if(!profiles.length||!(await q("SELECT OBJECT_ID('dbo.lk_home_handovers','U') AS available"))[0]?.available){return;}
  const rows=await q(`SELECT h.broker_id,
    CASE WHEN COUNT(DISTINCT CASE WHEN r.ownerScore IS NOT NULL THEN h.principal END)>=3
      THEN AVG(CONVERT(decimal(5,2),r.ownerScore)) END AS owners,
    CASE WHEN COUNT(DISTINCT CASE WHEN r.renterScore IS NOT NULL THEN h.renter END)>=3
      THEN AVG(CONVERT(decimal(5,2),r.renterScore)) END AS renters
    FROM dbo.lk_home_handovers h CROSS APPLY (SELECT
      CASE WHEN DATEADD(day,14,h.handed_at)<=SYSUTCDATETIME() OR JSON_VALUE(h.details,'$.brokerScore') IS NOT NULL
       THEN TRY_CONVERT(int,JSON_VALUE(h.details,'$.ownerScore')) END AS ownerScore,
      CASE WHEN DATEADD(day,14,h.handed_at)<=SYSUTCDATETIME()
       THEN TRY_CONVERT(int,JSON_VALUE(h.details,'$.renterScore')) END AS renterScore) r
    WHERE h.handed_at IS NOT NULL AND h.fee>0 GROUP BY h.broker_id`);
  const scores=new Map(rows.map(r=>[r.broker_id.toLowerCase(),r]));
  for(const p of profiles){
    const row=scores.get(p.actor_id.toLowerCase());
    if(row?.owners||row?.renters){p.ratings={owners:row.owners,renters:row.renters};}
  }
}

export async function ownerRating(q,principal){
  if(!(await q("SELECT OBJECT_ID('dbo.lk_home_handovers','U') AS available"))[0]?.available){return null;}
  const [r]=await q(`SELECT CASE WHEN COUNT(DISTINCT broker_id)>=3 THEN
      AVG(TRY_CONVERT(decimal(5,2),JSON_VALUE(details,'$.brokerScore'))) END AS score
    FROM dbo.lk_home_handovers WHERE principal=@principal AND fee>0 AND handed_at IS NOT NULL
    AND JSON_VALUE(details,'$.brokerScore') IS NOT NULL AND
    (JSON_VALUE(details,'$.ownerScore') IS NOT NULL OR DATEADD(day,14,handed_at)<=SYSUTCDATETIME())`,{principal});
  return r?.score||null;
}
