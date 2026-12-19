import sql from 'mssql';
import { requireValue } from './cases.js';

// Only disposable rehearsal databases are supported. The table is initialised
// by the test harness, never by app startup or a production migration.
export function practiceSqlStore(pool) {
  requireValue(pool.config.server==='127.0.0.1' && /^leaseproof_[a-f0-9]{12}$/.test(pool.config.database));
  return {async transaction(workspace, change) {
    const tx=pool.transaction();
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const query=()=>tx.request().input('workspace',sql.NVarChar(100),workspace);
      const row=(await query().query(`SELECT state FROM dbo.practice_workspaces WITH (UPDLOCK,HOLDLOCK)
        WHERE workspace=@workspace`)).recordset[0];
      requireValue(row);
      const {state,...result}=change(JSON.parse(row.state));
      const write=await query().input('state',sql.NVarChar(sql.MAX),JSON.stringify(state)).query(
        'UPDATE dbo.practice_workspaces SET state=@state WHERE workspace=@workspace');
      requireValue(write.rowsAffected[0]===1);
      await tx.commit();
      return result;
    } catch (error) {
      await tx.rollback().catch(()=>{});
      throw error;
    }
  }};
}
