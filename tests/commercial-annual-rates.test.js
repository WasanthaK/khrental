import test from 'node:test';
import assert from 'node:assert/strict';
import {annualEnrollmentEstimates} from '../src/api/managementBilling/commercialAnnualRates.js';

const property='aaaabbbb-cccc-4ddd-8eee-aaaabbbbcccc';
const workspace='ffffdddd-cccc-4bbb-8aaa-ffffddddcccc';
const rates=[{market:'BN',version:1,baseMinor:12000,thresholdMinor:50000,rateBps:200},
  {market:'LK',version:1,baseMinor:1800000,thresholdMinor:2500000,rateBps:200}];

for(const [market,currency,rent,total] of [['BN','BND',600,14400],['BN','BND',500,12000],['BN','BND',null,12000],
  ['LK','LKR',30000,1920000],['LK','LKR',null,1800000]]){
  test(market+' annual estimate at monthly agreed rent '+rent,async()=>{
    const q=async(sql,params)=>{
      if(sql.includes('OBJECT_ID')){return [{ready:1}];}
      if(sql.includes('FROM dbo.management_commercial_annual_rates')){return rates;}
      assert.match(sql,/dbo.agreements WHERE tenant_id=@tenantId AND status='active'/);
      assert.deepEqual(params,{tenantId:workspace});
      return rent===null?[]:[{propertyid:property,rentamount:rent,terms:JSON.stringify({currency})}];
    };
    const items=await annualEnrollmentEstimates(q,workspace,[{key:'property:'+property,propertyId:property}],[{id:property,country_code:market}]);
    assert.equal(items.find(rate=>rate.market===market).totalMinor,total);
    const other=items.find(rate=>rate.market!==market);
    assert.equal(other.totalMinor,undefined);
    assert.match(other.message,/selected billing country/);
  });
}
