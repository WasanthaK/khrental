import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {brokerBrowserFlags,brokerPrerequisites} from '../scripts/lk-broker-config.mjs';

const ready=Object.fromEntries([...brokerPrerequisites,'LK_BROKER_SCHEMA_READY',
  'LK_BROKER_COORDINATION_ENABLED','LK_BROKER_MEDIA_ENABLED'].map(key=>[key,'true']));
const off={VITE_LK_BROKER_COORDINATION:'false',VITE_LK_BROKER_MEDIA:'false'};

test('broker UI stays off until all serving prerequisites and schema are ready',()=>{
  assert.deepEqual(brokerBrowserFlags({}),off);
  for(const key of Object.keys(ready).filter(key=>key!=='LK_BROKER_MEDIA_ENABLED')){
    assert.deepEqual(brokerBrowserFlags({...ready,[key]:'false'}),key==='PROPERTY_RENTAL_OFFERS_ENABLED'?{...off,VITE_LK_BROKER_COORDINATION:'true'}:off,key);
  }
  assert.deepEqual(brokerBrowserFlags({...off,VITE_LK_BROKER_MEDIA:'true',VITE_LK_BROKER_COORDINATION:'true'}),off);
});

test('broker media needs a separate switch and exports no other settings',()=>{
  assert.deepEqual(brokerBrowserFlags({...ready,LK_BROKER_MEDIA_ENABLED:'false'}),
    {...off,VITE_LK_BROKER_COORDINATION:'true'});
  assert.deepEqual(brokerBrowserFlags({...ready,PRIVATE:'private'}),
    {VITE_LK_BROKER_COORDINATION:'true',VITE_LK_BROKER_MEDIA:'true'});
});

test('manual LK release checks schema, exact serving build, runtime permissions and rollback',()=>{
  const file=readFileSync(new URL('../.github/workflows/release-lk-brokers.yml',import.meta.url),'utf8');
  assert.match(file,/workflow_dispatch:/);
  assert.doesNotMatch(file,/^ {2}(push|pull_request|schedule):/m);
  assert.match(file,/needs\.schema\.result == 'success'/);
  assert.match(file,/mode: strict/);
  assert.match(file,/environment: Production/);
  assert.match(file,/\$EXPECTED_BUILD" = "\$GITHUB_SHA/);
  assert.match(file,/check-lk-broker-release-readiness\.mjs/);
  assert.match(file,/trap close_failed_release ERR\s+switch_brokers true/);
  assert.doesNotMatch(file,/LK_BROKER_PRACTICE|--replace-env-vars|--image |--set-secrets/);
});
