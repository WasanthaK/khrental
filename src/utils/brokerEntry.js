// Navigation only. The server checks membership, eligible homes, profile visibility
// and consent. Never carry a person, workspace, property or arbitrary URL here.
export const isBrokerTask = value => ['find','join','find-si','join-si'].includes(value);

export function brokerEntry(search) {
  const params = new URLSearchParams(search);
  const task = params.get('broker');
  if (!isBrokerTask(task) || params.getAll('broker').length !== 1 ||
      params.has('listingId') || params.has('ownerCountry') || params.has('country') && params.get('country') !== 'LK') {
    return null;
  }
  const find = task.startsWith('find');
  const si = task.endsWith('-si');
  const query = '?broker=' + task;
  return {
    task, find, si, query,
    title: find ? (si ? 'තැරැව්කරුවෙකු සොයන්න' : 'Find a Broker') :
      (si ? 'තැරැව්කරුවෙකු ලෙස එක්වන්න' : 'Join as a Broker'),
    explain: find
      ? (si ? 'අනුමත තැරැව්කරුවන් සෙවීමට හිමිකරු ලෙස පිවිසෙන්න. ආරාධනා කරන්නේ කාටදැයි ඔබ තීරණය කරන්න.' :
        'Sign in as an owner to search approved brokers by name or district. You decide whom to invite.')
      : (si ? 'පිවිසී ඔබේ නම සහ දිස්ත්‍රික්කය යවන්න. අනුමත වූ පසු හිමිකරුවන්ට ඔබව සොයාගත හැකියි.' :
        'Sign in and submit your name and district. Owners can find you after Quixo approves your profile.'),
    signup: (find ? '/owner-sign-up' : '/seeker-sign-up') + query,
    start: '/owner-start?country=LK&broker=' + task,
    addHome: '/dashboard/properties/new?country=LK&private=1&broker=' + task,
    destination: (find ? '/dashboard/enquiries' : '/rental-journey') + query
  };
}

// Read the actual signed-in workspace. An unresolved membership must be
// recovered on the setup screen before showing any owner data.
export function brokerDestination(search, {user, membership=user?.membership}={}) {
  const entry=brokerEntry(search);
  if (!entry) {return null;}
  if (!entry.find) {return entry.destination;}
  const owner=user && user.tenantContextVerified!==false && membership?.tenant_id &&
    membership.status?.toLowerCase()==='active' && membership.role?.toLowerCase()==='admin';
  return owner ? entry.destination : entry.start;
}

// Compare district names in both scripts. Never translate people's names or
// change what an approved broker chose to display.
const normalize=value=>value.normalize().replace(/[\u200c\u200d]/g,'').trim().toLowerCase().replace(/\s+/g,' ');
const districts=[
  ['Ampara','අම්පාර'],['Anuradhapura','අනුරාධපුරය','අනුරාධපුර'],
  ['Badulla','බදුල්ල'],['Batticaloa','මඩකලපුව'],['Colombo','කොළඹ'],
  ['Galle','ගාල්ල'],['Gampaha','ගම්පහ'],['Hambantota','හම්බන්තොට'],
  ['Jaffna','යාපනය'],['Kalutara','කළුතර','කලුතර'],['Kandy','මහනුවර','නුවර'],
  ['Kegalle','කෑගල්ල'],['Kilinochchi','කිලිනොච්චිය'],['Kurunegala','කුරුණෑගල'],
  ['Mannar','මන්නාරම'],['Matale','මාතලේ'],['Matara','මාතර'],
  ['Monaragala','Moneragala','මොනරාගල','මොණරාගල'],['Mullaitivu','මුලතිව්','මුලතිවු'],
  ['Nuwara Eliya','නුවරඑළිය','නුවර එළිය'],['Polonnaruwa','පොළොන්නරුව','පොලොන්නරුව'],
  ['Puttalam','පුත්තලම'],['Ratnapura','Rathnapura','රත්නපුර','රත්නපුරය'],
  ['Trincomalee','ත්‍රිකුණාමලය'],['Vavuniya','වවුනියාව']
].map(row=>row.map(normalize));
const aliases=new Map(districts.flatMap(row=>row.map(d=>[d,row.join(' ')])));

export function filterBrokers(brokers,term){
  const words=normalize(term).split(' ');
  return brokers.filter(({name,district})=>{
    const area=normalize(district).replace(/\s+(?:district|දිස්ත්රික්කය|දිස්ත්රික්කයේ)$/u,'');
    const text=normalize(name+' '+district)+' '+(aliases.get(area)||'');
    return words.every(word=>text.includes(word));
  });
}
