export async function inspectPrivateBrokerTests(pool){
  const {recordset}=await pool.request().query(`
    DECLARE @t INT=OBJECT_ID('dbo.lk_private_broker_tests','U');
    SELECT CASE WHEN @t IS NOT NULL AND
      COL_LENGTH('dbo.lk_private_broker_tests','broker_id')=16 AND
      COL_LENGTH('dbo.lk_private_broker_tests','owner_id')=16 AND
      COL_LENGTH('dbo.lk_private_broker_tests','renter_id')=16 AND
      COL_LENGTH('dbo.lk_private_broker_tests','binding')=64 AND
      COL_LENGTH('dbo.lk_private_broker_tests','approved_run')=24 AND
      COL_LENGTH('dbo.lk_private_broker_tests','approved_at')=8 AND
      COL_LENGTH('dbo.lk_private_broker_tests','expires_at')=8 AND
      COL_LENGTH('dbo.lk_private_broker_tests','stopped_at')=8 AND
      COL_LENGTH('dbo.lk_private_broker_tests','version')=4 AND
      COL_LENGTH('dbo.lk_private_broker_tests','progress')=-1 AND
      (SELECT COUNT(*) FROM sys.check_constraints WHERE parent_object_id=@t AND is_disabled=0
        AND is_not_trusted=0 AND name IN ('CK_lk_private_roles','CK_lk_private_time','CK_lk_private_progress'))=3 AND
      (SELECT COUNT(*) FROM sys.foreign_keys WHERE parent_object_id=@t AND is_disabled=0 AND is_not_trusted=0)=3 AND
      (SELECT COUNT(*) FROM sys.indexes WHERE object_id=@t AND is_unique=1 AND is_disabled=0
        AND INDEX_COL('dbo.lk_private_broker_tests',index_id,1) IN ('broker_id','owner_id','renter_id'))=3
      THEN 1 ELSE 0 END AS ready`);
  return {satisfied:recordset[0].ready===1,detail:'Private rental tests, distinct participants and bounded access'};
}
