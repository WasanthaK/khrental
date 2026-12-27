// Portable practice file. Build only the client and the pure fictional workflow,
// never API clients, the SQL adapter, session state or configuration.
import process from 'node:process';
import {readFileSync,writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';

const read=path=>readFileSync(path,'utf8');
function inline(path) {
  const source=read(path).replace(/from '([.][^']+\.js)'/g,(_,relative)=>
    "from '"+inline(resolve(dirname(path),relative))+"'");
  return 'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
}
const url=file=>inline('src/components/broker/'+file+'.js');
const output=process.argv[2]||'Quixo-LK-Broker-Practice.html';
if (!output.endsWith('.html')) {throw new Error('Use an HTML output path.');}
writeFileSync(output,`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'">
<title>Quixo Homes · Broker practice</title>
<style>
${read('src/components/broker/letting.css')}
body{margin:0;background:#f1f5f8;color:#102d47;font:16px/1.55 Inter,"Noto Sans Sinhala",Arial,sans-serif}
*{box-sizing:border-box}header{border-bottom:1px solid #d5e3ea;background:white}
header div,main{max-width:730px;padding:14px 16px;margin:auto}
header div,nav,.toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
header strong{margin-right:auto;font-size:23px;letter-spacing:-.8px}header span{color:#006958}
button,select{font:inherit;color:inherit;background:#fff;border:1px solid #b7cad7;border-radius:10px;padding:9px 12px;min-height:44px;cursor:pointer}
main>p{margin:5px 0 15px;color:#415e72;font-size:15px}h1{font-size:25px;margin:6px 0 0}
nav{margin:0 0 16px}nav label{font-weight:650}
nav select{max-width:100%;min-width:0;flex:auto}#next{color:white;background:#132f4b;border:1px solid #132f4b;font-weight:650}
.toolbar{margin:16px 0 10px}#desc{color:#435f76}button:focus-visible,select:focus-visible{outline:3px solid #bd6909;outline-offset:2px}
footer{font-size:14px;color:#415e72;padding:0 0 22px}#next[hidden]{display:none}
</style></head>
<body><header><div><strong>quixo<span>.homes</span></strong><button id="lang" lang="si">සිංහල</button></div></header>
<main><h1 id="home">Lake Road · Unit 2</h1>
<p id="desc">Practice only. Nothing is sent. Choose each person to see their next step.</p>
<nav aria-label="Practice controls"><label for="viewer" id="label">View as</label><select id="viewer"></select><button id="next" hidden></button></nav>
<div id="screen"></div>
<div class="toolbar"><button id="delay">Advance one day</button><button id="restart">Start over</button></div>
<footer id="foot"></footer>
<noscript>Open this file in a browser with JavaScript enabled.</noscript>
</main>
<script type="module">
import {newLetting,runLetting,practiceRoles} from '${inline('src/api/enquiries/brokerJourney.js')}';
import {mountLetting} from '${url('lettingView')}';
import {people,choose} from '${url('lettingText')}';
const $=id=>document.getElementById(id);
const start=Date.parse('2026-12-25T04:30:00Z');
let clock=start,si=false,role='owner',state=newLetting(clock),stop;
const t=word=>choose(word,si);
function progress() {
  const owner=runLetting(state,'owner',{action:'view'},clock);
  state=owner.state;
  let target=owner.view.actor;
  if (!target && role!=='owner') {target='owner';}
  $('next').hidden=!target||target===role;
  $('next').textContent=target?t('Switch to|වෙත යන්න')+' · '+t(people[target]):'';
  $('next').onclick=()=>{role=target;draw();};
  $('foot').textContent=t('Fictional records only. No real signing or banking. Reload to clear the exercise.|ආදර්ශ දත්ත පමණයි. සැබෑ අත්සන් හෝ ගෙවීම් සිදු නොවේ. නැවත විවෘත කළ විට මුල සිට ඇරඹේ.')+' · '+new Date(clock).toLocaleDateString('en-GB',{timeZone:'Asia/Colombo'});
}
function draw() {
  stop?.();
  document.documentElement.lang=si?'si':'en';
  $('lang').textContent=si?'English':'සිංහල';$('lang').lang=si?'en':'si';
  $('home').textContent=t('Lake Road · Unit 2|ලේක් පාර · ඒකකය 2');
  $('desc').textContent=t('Practice only. Choose each person to see what they can do. Use Switch to when someone else needs to act.|අත්හදා බැලීමට පමණයි. එක් එක් අයගේ වැඩ බලන්න ඔවුන්ගේ නම තෝරන්න. ඊළඟ කෙනාට මාරු වීමට “වෙත යන්න” තෝරන්න.');
  $('label').textContent=t('View as|බලන පුද්ගලයා');
  $('delay').textContent=t('Advance one day|දිනක් ඉදිරියට');
  $('restart').textContent=t('Start over|මුල සිට');
  $('viewer').replaceChildren(...practiceRoles.map(r=>new Option(t(people[r]),r,false,role===r)));
  progress();
  stop=mountLetting($('screen'),{si,poll:false,now:()=>clock,request:async body=>{
    const saved=runLetting(state,role,body,clock);
    state=saved.state;progress();
    return {task:saved.view};
  }});
}
$('viewer').onchange=e=>{role=e.target.value;draw();};
$('lang').onclick=()=>{si=!si;draw();};
$('restart').onclick=()=>{clock=start;role='owner';state=newLetting(clock);draw();};
$('delay').onclick=()=>{clock+=86400000;draw();};
draw();
</script></body></html>`);
