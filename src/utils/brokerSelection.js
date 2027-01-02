// Only a same-tab navigation aid. Never store a fee, agreement, search
// text, consent or visibility decision. The server still authorizes each POST.
export function selectionKey(userId,workspaceId){
  return userId&&workspaceId?'quixo.broker-selection.v1:'+JSON.stringify([userId,workspaceId]):null;
}
const id=value=>typeof value==='string'&&value.length<=80?value:'';
export function readSelection(key){
  if(!key){return {};}
  try{
    const value=JSON.parse(sessionStorage.getItem(key));
    if(value&&Number.isFinite(value.expires)&&Date.now()<value.expires){
      return {property:id(value.property),broker:id(value.broker)};
    }
    sessionStorage.removeItem(key);
  }catch{/* Storage can be unavailable on shared devices. */}
  return {};
}
export function saveSelection(key,{property,broker}){
  if(!key){return;}
  try{
    if(!property&&!broker){sessionStorage.removeItem(key);return;}
    sessionStorage.setItem(key,JSON.stringify({property:id(property),broker:id(broker),expires:Date.now()+3600000}));
  }catch{/* Keep the current form usable. */}
}

export function resumeSelection(key,homes,brokers){
  const saved=readSelection(key);
  const home=homes.find(h=>h.id===saved.property);
  // Do not silently replace a previously chosen property with another one.
  const property=home?.id||(!saved.property&&homes.length===1?homes[0].id:'');
  const broker=(!saved.property||home)&&brokers.some(b=>b.id===saved.broker)?saved.broker:'';
  return {property,broker};
}
