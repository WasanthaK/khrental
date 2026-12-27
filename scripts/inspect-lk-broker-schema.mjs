// The same column contract is used by the isolated migrator and by the
// serving identity's zero-row read check. All identifiers are constants.
export const brokerTables={
  profiles:'actor_id public_id display_name district review_status reviewed_by reviewed_at submitted_at review_revision',
  reviews:'broker_id review_revision reviewer reviewed_at previous_status new_status identity_checked district_checked',
  cases:'enquiry_id tenant_id property_id principal broker_id revision details updated_at',
  history:'enquiry_id revision actor_id broker_id event_kind event_time summary',
  adverts:'code listing tenant_id principal broker_id profile_id enquiry_id issued starts expires accepted stopped'
};

export async function inspectBrokerSchema(pool){
  const detail='Sri Lanka broker reviews, scoped appointments, history and revocable media links';
  const {recordsets:[columns,guards,indexes]}=await pool.request().query(`
    SELECT t.name AS table_name,c.name AS column_name FROM sys.tables t
    JOIN sys.columns c ON c.object_id=t.object_id
    WHERE t.schema_id=SCHEMA_ID('dbo') AND t.name LIKE 'lk[_]broker[_]%';
    SELECT t.name AS table_name,
      (SELECT COUNT(*) FROM sys.foreign_keys f WHERE f.parent_object_id=t.object_id
       AND f.is_disabled=0 AND f.is_not_trusted=0) AS fk_count,
      (SELECT COUNT(*) FROM sys.check_constraints c WHERE c.parent_object_id=t.object_id
       AND c.is_disabled=0 AND c.is_not_trusted=0) AS check_count
    FROM sys.tables t WHERE t.schema_id=SCHEMA_ID('dbo') AND t.name LIKE 'lk[_]broker[_]%';
    SELECT t.name AS table_name,i.name,i.is_primary_key,i.is_unique,i.filter_definition,
      INDEX_COL('dbo.'+t.name,i.index_id,1) AS key1,INDEX_COL('dbo.'+t.name,i.index_id,2) AS key2
    FROM sys.tables t JOIN sys.indexes i ON t.object_id=i.object_id
    WHERE t.schema_id=SCHEMA_ID('dbo') AND t.name LIKE 'lk[_]broker[_]%' AND i.is_disabled=0 AND i.is_hypothetical=0;
  `);
  const expected={
    profiles:[2,2,'actor_id'],reviews:[2,2,'broker_id','review_revision'],
    cases:[5,3,'enquiry_id'],history:[3,1,'enquiry_id','revision'],adverts:[5,1,'code']
  };
  const complete=Object.entries(expected).every(([suffix,[fk,checks,key1,key2]])=>{
    const name='lk_broker_'+suffix;
    const guard=guards.find(row=>row.table_name===name);
    return guard?.fk_count===fk && guard.check_count===checks &&
      brokerTables[suffix].split(' ').every(col=>columns.some(row=>row.table_name===name && row.column_name===col)) &&
      indexes.some(i=>i.table_name===name && i.is_primary_key && i.key1===key1 && i.key2===(key2??null));
  });
  const satisfied=complete &&
    indexes.some(i=>i.table_name==='lk_broker_profiles' && i.is_unique && i.key1==='public_id' && !i.key2) &&
    indexes.some(i=>i.table_name==='lk_broker_adverts' && i.name==='UX_lk_current_advert' && i.is_unique &&
      i.key1==='listing' && i.key2==='broker_id' && /stopped\]? IS NULL/i.test(i.filter_definition)) &&
    ['IX_lk_broker_desk','IX_lk_broker_adverts_by_actor','IX_lk_broker_adverts_by_owner']
      .every(name=>indexes.some(i=>i.name===name));
  return {satisfied,detail};
}
