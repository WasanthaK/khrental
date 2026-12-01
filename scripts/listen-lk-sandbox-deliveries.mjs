import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import http from 'node:http';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {verifyStripeSignature} from '../src/api/managementBilling/contract.js';

// Stripe CLI forwards the provider's sandbox events with a listener-specific
// signature. Raw payloads, credentials and captured CLI output stay ephemeral.
export async function listenToSandboxDeliveries({workspace,operation}){
  const key=process.env.STRIPE_SANDBOX_SECRET_KEY;
  assert.match(key,/^(sk|rk)_test_/);
  let secret=null,exited=false;
  const ids=new Set();
  const server=http.createServer(async(req,res)=>{
    try{
      if(req.method!=='POST'||req.url!=='/events'||!secret){res.writeHead(404).end();return;}
      const parts=[];let length=0;
      for await(const part of req){length+=part.length;if(length>262144){throw Error('size');}parts.push(part);}
      const event=verifyStripeSignature({body:Buffer.concat(parts),signature:req.headers['stripe-signature'],secret});
      const obj=event.data.object;
      const meta=obj.metadata?.quixo_tenant?obj.metadata:obj.parent?.subscription_details?.metadata;
      if(meta?.quixo_tenant===workspace&&meta.quixo_operation===operation){ids.add(event.id);}
      res.writeHead(200).end();
    }catch{res.writeHead(400).end();}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const child=spawn('stripe',['listen','--events','checkout.session.completed,invoice.paid','--forward-to',
    'http://127.0.0.1:'+server.address().port+'/events'],{env:{...process.env,STRIPE_API_KEY:key},stdio:['ignore','pipe','pipe']});
  let tail='';
  const parse=chunk=>{if(secret){return;}tail=(tail+chunk.toString()).slice(-2048);
    const match=tail.match(/\b(whsec_[a-zA-Z0-9]+)(?=[^a-zA-Z0-9_])/);if(match){secret=match[1];tail='';}};
  child.stdout.on('data',parse);child.stderr.on('data',parse);
  child.on('exit',()=>{exited=true;});child.on('error',()=>{exited=true;});
  const stop=async()=>{child.kill('SIGTERM');server.closeAllConnections();await new Promise(r=>server.close(r));};
  for(let i=0;i<100&&!secret&&!exited;i++){await delay(200);}
  if(!secret){await stop();throw Error('Stripe sandbox listener could not establish its signed event stream');}
  return {stop,verify:async event=>{
    for(let i=0;i<100&&!ids.has(event.id)&&!exited;i++){await delay(250);}
    assert.ok(ids.has(event.id),'Expected an authentic Stripe CLI delivery for '+event.type);
  }};
}
