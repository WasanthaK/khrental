import {actions,choose,headings,people,milestones,progressNotes} from './lettingText.js';
import {practiceDraft} from './practiceDraft.js';

const node=(tag,text,css)=>{
  const result=document.createElement(tag);
  if (text) {result.textContent=text;}
  if (css) {result.className=css;}
  return result;
};
const time=stamp=>new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Colombo'}).format(stamp);
const money=n=>'Rs. '+n.toLocaleString('en-US');
const localInput=stamp=>new Date(stamp+19800000).toISOString().slice(0,16);
const parseLocal=s=>Date.parse(s+':00+05:30');
const config={
  invite:['fee','endAt','agree'],replace:['fee','endAt','agree'],acceptWork:['agree'],
  prepareAdvert:['rent','channel'],changeAdvert:['rent','channel'],bookVisit:['at'],scheduleSigning:['at'],
  inviteApplicant:['consent'],apply:['consent'],applyWithoutCheck:['consent'],issue:['until'],keepRent:['until'],
  update:['note'],counter:['rent'],prepareDraft:['limit','route'],sign:['confirm']
};
function configure(view,action,t,now,send,cancel) {
  const form=node('form',null,'lk-form');
  const fields=config[action]||[];
  const caption=action==='issue' && view.phase==='countered'?
    t('Offer Ravi’s requested rent|රවි ඉල්ලූ කුලිය යෝජනා කරන්න')+' · '+money(view.requested):t(actions[action]);
  form.append(node('h3',caption));
  const labels={
    note:'Update for Maya|මායාට දැනුම් දෙන පණිවිඩය',fee:'Agreed broker fee (Rs.)|එකඟ වූ ගාස්තුව (රු.)',endAt:'Appointment ends · Sri Lanka|පත්වීම අවසන් වන වේලාව',
    at:'Agreed time · Sri Lanka|එකඟ වූ වේලාව',until:'Offer expires · Sri Lanka|යෝජනාව අවසන් වන වේලාව',
    rent:'Monthly rent (Rs.)|මාසික කුලිය (රු.)',limit:'Repair limit per job (Rs.) · optional|එක් වැඩකට සීමාව (රු.) · අනිවාර්ය නැහැ',
    channel:'Advert channels|දැන්වීම පළ කරන තැන්',route:'Signing route|අත්සන් කරන ක්‍රමය',
    agree:'I agree to the work and one fee by bank transfer or deposit with proof after both confirm keys.|දෙදෙනාම යතුරු භාරදීම තහවුරු කළ පසු සාක්ෂි සහිතව බැංකුව හරහා එක් ගාස්තුවක් ගෙවීමට හා වැඩවලට එකඟයි.',
    confirm:'I reviewed this version. This is a practice signature only.|මේ පිටපත බැලුවා. මෙය ආදර්ශ අත්සනක් පමණයි.',
    consent:action==='inviteApplicant'?'Ravi agreed to a private invitation.|රවි පෞද්ගලික ඇරයුමට එකඟයි.':'Share my sample application with Maya for this home.|මේ නිවස සඳහා මගේ ආදර්ශ අයදුම්පත මායාට යවන්න.'
  };
  const choices={note:progressNotes,channel:{social:'Social media|සමාජ මාධ්‍ය',web:'Website|වෙබ් අඩවිය',both:'Both|දෙකම'},
    route:{notary:'Paper with a notary|නොතාරිස්වරයෙකු ඉදිරියේ',simple:'Simple agreement|සරල ගිවිසුම'}};
  for (const key of fields) {
    const label=node('label',t(labels[key]));
    const field=node(choices[key]?'select':'input');
    field.name=key;field.required=key!=='limit';
    if (choices[key]) {
      for (const [value,option] of Object.entries(choices[key])) {
        field.add(new Option(t(option),value,false,view[key]===value));
      }
    } else if (['consent','agree','confirm'].includes(key)) {
      field.type='checkbox';label.className='lk-check';
    } else if (['at','until','endAt'].includes(key)) {
      field.type='datetime-local';field.min=localInput(now+60000);
      field.value=localInput(now+(key==='endAt'?30:key==='at'?1:2)*86400000);
    } else {
      field.type='number';field.min='1';field.max='99999999';
      field.value=key==='limit'?(view.limit??''):key==='fee'?view.fee:action==='counter'?'':view.rent;
    }
    label.append(field);form.append(label);
  }
  if (!fields.length) {form.append(node('p',t('Confirm this step for Lake Road, Unit 2.|ලේක් පාර ඒකකය 2 සඳහා මෙම පියවර තහවුරු කරන්න.')));}
  if (['correct','returnDraft'].includes(action)) {form.append(node('p',t('A new version needs fresh approval and signatures.|නව පිටපතට නැවත අනුමැතිය සහ අත්සන් අවශ්‍යයි.')));}
  if (['takeOver','replace'].includes(action)) {form.append(node('p',t('The old broker loses access immediately. Unfinished work returns to Maya.|පැරණි අවසර වහාම අවසන් වෙයි. ඉතිරි වැඩ මායාට ලැබෙයි.')));}
  const back=node('button',t('Cancel|අවලංගු කරන්න'),'lk-secondary');
  back.type='button';back.onclick=cancel;
  const yes=node('button',t('Confirm|තහවුරු කරන්න'),'lk-primary');
  yes.type='submit';form.append(yes,back);
  form.onsubmit=e=>{
    e.preventDefault();
    const data={};
    for (const key of fields) {
      const input=form.elements.namedItem(key);
      data[key]=input.type==='checkbox'?input.checked:input.type==='number'?(input.value?Number(input.value):null):
        input.type==='datetime-local'?parseLocal(input.value):input.value;
    }
    if (action==='sign') {data.version=view.version;}
    send({action,data,revision:view.revision});
  };
  return form;
}

export function mountLetting(root,{request,si=false,now=Date.now,poll=true}) {
  let view=null,disposed=false,pending=false;
  const t=label=>choose(label,si);
  const status=node('div',null,'lk-status');status.setAttribute('role','status');
  const panel=node('div',null,'lk-body');const main=node('section',null,'lk-flow');
  main.lang=si?'si':'en';main.append(status,panel);root.replaceChildren(main);
  function paint(focus=false) {
    panel.replaceChildren();
    if (!view) {
      status.textContent=t('This task is no longer assigned to you.|මෙම වැඩය දැන් ඔබට පවරා නැහැ.');
      return;
    }
    main.dataset.role=view.role;
    const state=view.phase;
    const mine=view.actor===view.role;
    const waiting=view.actor && !mine;
    const next=waiting?t('Waiting for|පිළිතුර ලැබිය යුත්තේ')+' · '+t(people[view.actor]):t(headings[state]);
    const heading=node('h2',next);
    heading.tabIndex=-1;
    const turn=mine?t('Your turn|ඔබේ වාරයයි'):t('For your information|ඔබේ දැනගැනීමට');
    panel.append(node('div',t(people[view.role])+'   /   '+turn,'lk-role'),heading);
    if (view.actor) {
      const label=mine?t('Next|ඊළඟට')+' · '+t(people[view.actor]):
        t('Their task|ඔවුන්ගේ කාර්යය')+' · '+t(headings[state]);
      panel.append(node('p',label,'lk-next'));
    }
    if (view.late) {panel.append(node('p',t('An update is late. No decision has been made for you.|දැනුම්දීම ප්‍රමාදයි. ඔබ වෙනුවෙන් තීරණයක් ගෙන නැහැ.'),'lk-warning'));}
    const describe=event=>{
      const detail=event.note?t(progressNotes[event.note]):t(milestones[event.action]);
      const extra=event.amount?money(event.amount):event.visit?time(event.visit):event.version?'v'+event.version:'';
      return [time(event.at),t(people[event.actor]),detail,extra].filter(Boolean).join(' · ');
    };
    if (view.activity?.length) {
      panel.append(node('p',t('Latest update|අලුත්ම තොරතුරු')+' · '+describe(view.activity.at(-1)),'lk-last'));
    }
    if (view.awaitingUpdate) {panel.append(node('p',t('You asked for an update. Waiting for a reply.|ඔබ ප්‍රගතිය විමසුවා. පිළිතුරක් ලැබෙන තුරු රැඳී සිටින්න.')));}
    if (view.removalPending) {
      const todo=view.lead===view.role?'Check that outside adverts are down.|පිටත දැන්වීම් ඉවත් කර ඇත්දැයි බලන්න.':
        'Checking that outside adverts are down.|පිටත දැන්වීම් ඉවත් කර ඇත්දැයි බලනවා.';
      panel.append(node('p',t('Quixo listing paused|Quixo දැන්වීම නවතා ඇත')+' · '+t(people[view.lead])+' · '+t(todo),'lk-warning'));
    }
    if (view.question) {panel.append(node('p',t('Maya asked for an update.|මායා ප්‍රගතිය ගැන විමසුවා.')));}
    if (view.reminder) {panel.append(node('p',t('You have a reminder on this task.|මේ වැඩය ගැන මතක් කිරීමක් ලැබී ඇත.')));}
    const info=node('dl');
    const line=(label,value)=>{
      if (value!==undefined && value!==null && value!=='') {info.append(node('dt',t(label)),node('dd',String(value)));}
    };
    if (view.role==='owner' || view.role==='renter') {line('Contact|අමතන්න',t(people[view.lead]));}
    if (view.endAt && state==='invitation' && view.appointed) {line('Invitation for|ඇරයුම ලැබෙන්නේ',t(people[view.appointed]));}
    if (view.visit) {line('Viewing|නිවස බලන වේලාව',time(view.visit));}
    if (view.nextBy) {
      line(['offered','negotiating','countered'].includes(state)?'Offer expires · Sri Lanka|යෝජනාව අවසන් වන වේලාව':'Next update · Sri Lanka|ඊළඟ දැනුම්දීම',time(view.nextBy));
    }
    if (view.endAt && state==='invitation') {line('Appointment ends|පත්වීම අවසන්',time(view.endAt));}
    if (view.rent) {
      line('Monthly rent|මාසික කුලිය',money(view.rent));line('Security deposit|තැන්පතුව',money(view.deposit));
    }
    if (view.requested) {line('Ravi requests|රවිගේ ඉල්ලීම',money(view.requested));}
    if (view.fee && ['appoint','invitation','closed'].includes(state)) {line('Fee after keys|යතුරු දුන් පසු ගාස්තුව',money(view.fee));}
    if (view.feeRecipient) {line('Original introduction|මුලින් හඳුන්වා දුන්නේ',t(people[view.feeRecipient]));}
    if (view.channel) {line('Advert|දැන්වීම',t(({web:'Web|වෙබ්',social:'Social media|සමාජ මාධ්‍ය',both:'Social media + web|සමාජ මාධ්‍ය සහ වෙබ්'})[view.channel]));}
    if (state==='checking') {line('Reference permission|තොරතුරු විමසීමට අවසරය',view.referenceConsent?t('Given|ලැබී ඇත'):t('None|නැහැ'));}
    if (view.check) {line('Reference|තොරතුරු විමසීම',t(({checked:'Checked|බලා ඇත',pending:'Pending|බලා සිටී',notRequested:'No check|විමසීමක් නැත'})[view.check]));}
    if (view.version) {
      line('Lease version|ගිවිසුමේ පිටපත',view.version);
      line('Route|ක්‍රමය',view.route==='simple'?t('Simple|සරල'):t('Notary|නොතාරිස්'));
      line('Repair limit|අලුත්වැඩියා සීමාව',view.limit?money(view.limit):t('Lease terms|ගිවිසුම අනුව'));
      if (view.signingAt) {line('Signing time|අත්සන් කරන වේලාව',time(view.signingAt));}
      line('Signatures|අත්සන්',view.signed.length+' / 2');
    }
    if (view.proof) {line('Sample slips|ආදර්ශ රිසිට්පත්',view.proof.join(' · '));}
    if (view.receipts?.length) {line('Credits checked|බැරවීම් තහවුරුයි',view.receipts.length+' / 2');}
    panel.append(info);
    if (['appoint','invitation'].includes(state)) {
      panel.append(node('p',t('The broker organises the letting through signing. Maya approves the advert, chooses the renter and agrees the terms. One fee after both confirm keys.|අත්සන් කරන තුරු තැරැව්කරු වැඩ මෙහෙයවයි. දැන්වීම, නිවැසියා සහ කොන්දේසි ගැන මායා තීරණය කරයි. දෙදෙනාම යතුරු භාරදීම තහවුරු කළ පසු එක් ගාස්තුවක් ගෙවයි.')));
    }
    if (view.version && ['owner','renter'].includes(view.role) && state!=='draft') {
      const details=node('details');details.append(node('summary',t('Read practice lease · English|ආදර්ශ ගිවිසුම බලන්න · ඉංග්‍රීසි')));
      const draft=practiceDraft(view);
      for (const clause of draft.clauses) {details.append(node('h4',clause.heading),node('p',clause.lines.join(' ')));}
      panel.append(details);
    }
    if (state==='payment'||state==='credit') {panel.append(node('p',t('Maya checks the actual credits. DP-300 is the deposit. TX-301 is first rent. A slip alone does not release keys.|මායා බැරවීම් බලනවා. DP-300 තැන්පතුවයි. TX-301 පළමු කුලියයි. රිසිට්පත පමණක් මත යතුරු දෙන්න බැහැ.')));}
    if (view.feeStatus) {panel.append(node('p',view.feeStatus==='due'?t('One broker fee is now due.|තැරැව්කරුට එක් ගාස්තුවක් දැන් ගෙවිය යුතුයි.'):t('Review the original introduction before billing.|ගාස්තුවට පෙර මුල් හඳුන්වාදීම බලන්න.')));}
    if (view.trialAvailable && view.role==='owner') {panel.append(node('p',t('Optional 45-day trial available. No automatic charge.|දින 45ක නොමිලේ අත්හදා බැලීමක් ලබාගත හැකියි. ඉබේ අය කිරීමක් නැහැ.')));}
    const buttons=node('div',null,'lk-buttons');panel.append(buttons);
    for (const [index,key] of view.actions.entries()) {
      const caption=key==='issue' && state==='countered'?t('Offer Ravi’s requested rent|රවි ඉල්ලූ කුලිය යෝජනා කරන්න'):t(actions[key]);
      const btn=node('button',caption,index===0 && mine?'lk-primary':'lk-secondary');
      btn.type='button';btn.dataset.action=key;
      btn.onclick=()=>{
        if (pending) {return;}
        const form=configure(view,key,t,now(),run,()=>{paint();panel.querySelector('[data-action="'+key+'"]')?.focus();});
        buttons.replaceChildren(form);
        form.querySelector('input,select,button')?.focus();
      };
      buttons.append(btn);
    }
    if (view.activity?.length) {
      const history=node('details');
      history.append(node('summary',t('Recent activity|මෑත කටයුතු')));
      for (const event of view.activity.slice().reverse()) {
        history.append(node('p',describe(event)));
      }
      panel.append(history);
    }
    if (focus) {heading.focus();}
  }
  async function run(body={action:'view'}) {
    if (pending || disposed) {return;}
    pending=true;
    const write=body.action!=='view';
    if (write) {for (const b of panel.querySelectorAll('button')) {b.disabled=true;}}
    try {
      const result=await request(body);
      if (disposed) {return;}
      const next=result.task;
      if (write || !next || next.revision!==view?.revision || next.late!==view?.late ||
          next.actions.join()!==view?.actions.join()) {
        view=next;
        status.textContent='';
        paint(write);
        if (!write && next) {
          status.textContent=next.actor && next.actor!==next.role?
            t('Waiting for|පිළිතුර ලැබිය යුත්තේ')+' · '+t(people[next.actor]):t(headings[next.phase]);
        }
      }
    } catch (e) {
      if (disposed) {return;}
      view=null;panel.replaceChildren();
      status.textContent=e.status===404?t('No active task for this account.|මේ ගිණුමට වැඩ පවරා නැහැ.'):
        t('Check the latest task before retrying.|නැවත උත්සාහ කිරීමට පෙර අලුත්ම තත්ත්වය බලන්න.');
      const reload=node('button',t('Refresh|නැවත බලන්න'),'lk-secondary');
      reload.onclick=()=>run();panel.append(reload);
    } finally {pending=false;}
  }
  run();
  // Recheck access with a form open. An unchanged view preserves inputs.
  const resume=()=>{if (!document.hidden) {run();}};
  if (poll) {document.addEventListener('visibilitychange',resume);}
  const timer=poll?setInterval(resume,15000):null;
  return ()=>{
    disposed=true;clearInterval(timer);
    if (poll) {document.removeEventListener('visibilitychange',resume);}
    root.replaceChildren();
  };
}
