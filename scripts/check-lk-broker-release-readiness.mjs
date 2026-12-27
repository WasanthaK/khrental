import {getMssqlPool} from '../src/api/mssql/pool.js';
import {brokerTables} from './inspect-lk-broker-schema.mjs';
import {brokerPrerequisites} from './lk-broker-config.mjs';

let pool;
try{
  if(process.env.NODE_ENV!=='production' || process.env.LK_BROKER_PRACTICE==='true' ||
    [...brokerPrerequisites,'VITE_PROPERTY_ENQUIRIES_UI_ENABLED'].some(key=>process.env[key]!=='true')){
    throw new Error('Unavailable prerequisites');
  }
  pool=await getMssqlPool();
  for(const [suffix,columns] of Object.entries(brokerTables)){
    const table='dbo.lk_broker_'+suffix;
    const permissions=['SELECT','INSERT'];
    if(!['reviews','history'].includes(suffix)){permissions.push('UPDATE');}
    await pool.request().query(`SELECT TOP (0) ${columns.split(' ').join(',')} FROM ${table}`);
    for(const permission of permissions){
      const {recordset}=await pool.request().query(`SELECT HAS_PERMS_BY_NAME('${table}','OBJECT','${permission}') AS allowed`);
      if(recordset[0].allowed!==1){throw new Error('Missing runtime access');}
    }
  }
  const photos=['PUBLIC_LISTING_MEDIA_ENABLED','PUBLIC_LISTING_IMAGE_PROCESSOR_READY'].every(k=>process.env[k]==='true');
  console.log('LK_BROKER_PHOTOS='+ (photos?'REVIEWED_ONLY':'WITHHELD'));
  console.log('LK_BROKER_READINESS=PASS');
}catch{
  console.error('LK_BROKER_READINESS=FAIL');
  process.exitCode=1;
}finally{await pool?.close().catch(()=>{});}
