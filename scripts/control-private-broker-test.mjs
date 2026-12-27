import process from 'node:process';
import {getMssqlPool,closeMssqlPool,sql} from '../src/api/mssql/pool.js';
import {controlPractice,privateDesk} from '../src/api/enquiries/privateBrokerTest.js';

const [mode,ref,run]=process.argv.slice(2);
let tx;
try {
  if (mode!=='stop'&&(process.env.LK_BROKER_COORDINATION_ENABLED!=='true'||process.env.LK_BROKER_SCHEMA_READY!=='true')) {
    throw new Error('Unavailable');
  }
  tx=new sql.Transaction(await getMssqlPool());
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  const q=async(statement,params={})=>{
    const req=new sql.Request(tx);
    for (const [key,value] of Object.entries(params)) {req.input(key,value);}
    return (await req.query(statement)).recordset||[];
  };
  const id=await controlPractice(q,mode,ref,run);
  if (mode==='approve') {
    const [test]=await q(`SELECT t.broker_id,t.owner_id,t.renter_id FROM dbo.lk_private_broker_tests t
      JOIN dbo.lk_broker_profiles p ON p.actor_id=t.broker_id WHERE p.actor_id=@id AND p.review_status='pending'`,{id});
    for (const role of ['broker','owner','renter']) {
      const desk=await privateDesk(q,test[role+'_id'],null);
      if (desk?.role!==role) {throw new Error('Incorrect role');}
    }
  }
  await tx.commit();
  console.log(mode==='approve'?'PRIVATE_TEST_APPROVED':'PRIVATE_TEST_STOPPED');
} catch {
  if (tx) {await tx.rollback().catch(()=>{});}
  console.error('PRIVATE_TEST_NOT_CONFIRMED');
  process.exitCode=1;
} finally {
  await closeMssqlPool();
}
