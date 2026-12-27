// Exercise the exact module in the generated HTML. This small DOM double covers
// event wiring, labels, form data and navigation only. It cannot check layout.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import process from 'node:process';

class Tag {
  constructor(tag) {
    this.tag=tag;this.children=[];this.dataset={};this.value='';this.textContent='';
  }
  append(...nodes) {this.children.push(...nodes);}
  add(option) {if (!this.children.length || option.selected) {this.value=option.value;}this.append(option);}
  setAttribute(key,value) {this[key]=value;}
  replaceChildren(...children) {
    this.children=children;
    if (this.tag==='select') {this.value=children.find(n=>n.selected)?.value;}
  }
  get elements() {return {namedItem:name=>this.all().find(n=>n.name===name)};}
  all() {return this.children.flatMap(child=>[child,...child.all()]);}
  querySelectorAll(q) {return this.all().filter(n=>q.split(',').includes(n.tag));}
  querySelector(q) {return this.querySelectorAll(q)[0];}
  focus() {this.focused=true;}
}
const settle=()=>new Promise(done=>setImmediate(done));
async function exercise(t,si) {
  const dir=mkdtempSync(join(tmpdir(),'quixo-lk-'));
  const file=join(dir,'practice.html');
  t.after(()=>{rmSync(dir,{recursive:true,force:true});delete globalThis.document;delete globalThis.Option;});
  execFileSync(process.execPath,['scripts/build-broker-walkthrough.mjs',file]);
  const html=readFileSync(file,'utf8');
  assert.match(html,/connect-src 'none'/);
  assert.doesNotMatch(html,/<(?:script|iframe|img|link)\s[^>]*(?:href|src)\s*=/i);
  const code=html.split('<script type="module">')[1].split('</script>')[0];
  const dom={};
  globalThis.document={documentElement:new Tag('html'),getElementById:id=>dom[id]??=new Tag(id==='viewer'?'select':id),
    createElement:tag=>new Tag(tag)};
  globalThis.Option=class extends Tag {
    constructor(label,value,_default,selected) {
      super('option');this.value=value;this.selected=selected;this.textContent=label;
    }
  };
  const module='data:text/javascript;base64,'+Buffer.from(code).toString('base64');
  try {await import(module+'#'+t.name.replace(/\W/g,''));} catch (e) {assert.fail(e.message.slice(0,180));}
  await settle();
  if (si) {dom.lang.onclick();await settle();}
  assert.equal(document.documentElement.lang,si?'si':'en');
  const text=()=>dom.screen.all().map(n=>n.textContent).join(' ');
  const change=async role=>{dom.viewer.onchange({target:{value:role}});await settle();};
  async function step(key,inputs={}) {
    if (!dom.next.hidden) {dom.next.onclick();await settle();}
    const button=dom.screen.all().find(n=>n.dataset.action===key);
    assert.ok(button,key+' missing for '+dom.viewer.value+' · '+text().slice(0,240));
    if (si) {assert.match(button.textContent,/[\u0D80-\u0DFF]/u);}
    button.onclick();
    const form=dom.screen.querySelector('form');
    for (const field of form.querySelectorAll('input,select')) {
      if (field.type==='checkbox') {field.checked=true;}
      if (Object.hasOwn(inputs,field.name)) {field.value=inputs[field.name];}
      if (field.required && field.type!=='checkbox') {assert.ok(field.value,field.name);}
    }
    form.onsubmit({preventDefault(){}});
    await settle();
    assert.doesNotMatch(text(),/undefined|NaN|retrying|අලුත්ම තත්ත්වය/);
  }
  return {dom,change,text,step};
}

for (const si of [false,true]) {
  test('Offline '+(si?'Sinhala paper':'English simple')+' · counteroffer to both key confirmations',async t=>{
    const {dom,text,step,change}=await exercise(t,si);
    for (const key of ['invite','acceptWork','prepareAdvert','approveAdvert','publish','bookVisit']) {await step(key);}
    await change('owner');
    assert.match(text(),si?/දැනගැනීමට/:/For your information/);
    assert.match(text(),si?/සමන්/:/Saman/);
    for (const key of ['inviteApplicant','apply','recommend','issue']) {await step(key);}
    await step('counter',{rent:'48000'});await step('relay');
    await step('issue');await step('acceptOffer');
    await step('removeAdverts');
    await step('prepareDraft',{route:si?'notary':'simple',limit:'2500'});
    await change('owner');assert.match(text(),/48,000/);assert.match(text(),/2,500/);
    for (const key of ['shareDraft','approveDraft','scheduleSigning','sign','sign']) {await step(key);}
    await change('broker');
    assert.equal(dom.screen.querySelectorAll('button').length,0);
    assert.doesNotMatch(text(),/DP-300|TX-301|48,000/);
    if (si) {for (const key of ['returnCopy','missingPage','returnCopy','acceptCopy']) {await step(key);}}
    for (const key of ['provideSlips','checkDeposit','checkRent','giveKeys','confirmKeys','confirmKeys']) {await step(key);}
    assert.match(text(),/45/);assert.equal(dom.viewer.value,'owner');
    dom.restart.onclick();await settle();
    assert.ok(dom.screen.all().some(n=>n.dataset.action==='invite'));
  });
}
test('Offline · replacement removes the old broker and requires Anu to accept',async t=>{
  const {dom,change,step,text}=await exercise(t,false);
  await step('invite');await step('acceptWork');await step('prepareAdvert');
  await step('replace');await change('broker');assert.match(text(),/No active task/);
  await step('acceptWork');assert.equal(dom.viewer.value,'relief');
  dom.delay.onclick();await settle();
  assert.match(text(),/late/);
});

test('Role refresh keeps work in progress and removes the form when access ends',async t=>{
  const {mountLetting}=await import('../src/components/broker/lettingView.js');
  const {newLetting,runLetting}=await import('../src/api/enquiries/brokerJourney.js');
  const root=new Tag('main');
  let resume;
  globalThis.document={
    createElement:tag=>new Tag(tag),
    addEventListener:(_event,fn)=>{resume=fn;},
    removeEventListener:()=>{resume=null;}
  };
  const now=Date.now();
  const apply=(role,action,data)=>{state=runLetting(state,role,{action,data,revision:state.revision},now).state;};
  let state=newLetting(now);
  apply('owner','invite',{fee:50000,endAt:now+86400000,agree:true});
  apply('broker','acceptWork',{agree:true});
  apply('broker','prepareAdvert',{rent:50000,channel:'both'});
  apply('owner','approveAdvert',{});
  apply('broker','publish',{});
  const stop=mountLetting(root,{request:async body=>({task:runLetting(state,'broker',body,now).view})});
  t.after(()=>{stop();delete globalThis.document;});
  await settle();
  root.all().find(n=>n.dataset.action==='bookVisit').onclick();
  const original=root.querySelector('form');assert.ok(original);
  resume();await settle();assert.equal(root.querySelector('form'),original);
  apply('owner','takeOver',{});
  resume();await settle();assert.equal(root.querySelector('form'),undefined);
  assert.match(root.all().map(n=>n.textContent).join(' '),/No active task/);
});
