import {cleanListingText,hasListingArea,hasListingTitle} from '../../utils/listingCopy.js';
import {PROPERTY_COUNTRIES} from '../../utils/constants.js';
import {useEffect,useState} from 'react';
import {useAuth} from '../../hooks/useAuth';
import {isAdministrator} from '../../utils/accessModel';
import {requestMssqlApi} from '../../services/mssqlApiClient';
import PropertyPhotoReview from './PropertyPhotoReview';

// The server may return 404 when public-listing management is not enabled.
// Do not present a misleading opt-out that cannot be persisted.
function ListingHelp({draft,rent,photo,dirty,saving,failed}){
  const si=document.documentElement.lang.startsWith('si');
  const needsTitle=!hasListingTitle(draft.headline);
  const needsTown=!hasListingArea(draft.locationLabel);
  const needsRent=!Number.isFinite(Number(rent))||Number(rent)<=0;
  return <aside className="rounded bg-sky-50 p-4 mb-4 text-sm" data-listing-help>
    <h3 className="font-medium">{si?'කුලී නිවැසියන්ට දැන්වීම සොයා ගැනීමට උදව් කරන්න':'Help renters find this property'}</h3>
    <ul className="list-disc pl-5 space-y-1 mt-1">
      {needsTitle&&<li><a className="underline" href="#public-title">{si?'නිදන කාමර ගණන වැනි විස්තරයක් මාතෘකාවට එක් කරන්න.':'Describe the property in the headline, for example “Two-bedroom flat with parking”.'}</a></li>}
      {needsTown&&<li><a className="underline" href="#public-location">{si?'නගරය හෝ ප්‍රදේශය එක් කරන්න. නිවසේ නිවැරදි ලිපිනය රහසිගතව තබන්න.':'Add a town or neighbourhood. Keep the street and house number private.'}</a></li>}
      {needsRent&&<li>{si?'දේපළ විස්තරවල මාසික කුලිය ඇතුළත් කරන්න. එවිට මිල අනුව සොයාගත හැකියි.':'Set the monthly rent in the property details so renters can find it by price.'}</li>}
      {photo==='missing'&&<li>{si?'දේපළ විස්තරවලට ඡායාරූපයක් එක් කර එය මෙහි පරීක්ෂා කරන්න.':'Add a photo in the property details, then review it here.'}</li>}
      {photo==='unavailable'&&<li>{si?'දැනට ඡායාරූපය සකස් කිරීමට හෝ අනුමත කිරීමට නොහැකියි. පසුව නැවත උත්සාහ කරන්න.':'Photo preparation or review is unavailable. Try again later.'}</li>}
      {photo==='prepare'&&<li><a href="#photo-selection" className="underline">{si?'පහතින් ඡායාරූපයක් තෝරා පෞද්ගලික පිටපතක් සකස් කරන්න.':'Choose a photo below and prepare a private copy.'}</a></li>}
      {photo==='review'&&<li><a href="#photo-review-title" className="underline">{si?'පහතින් පළ කිරීමට සුදුසු ඡායාරූපයක් පරීක්ෂා කර අනුමත කරන්න.':'Review and approve a photo below for the public listing.'}</a></li>}
      {photo==='unknown'&&<li>{si?'ඡායාරූප අනුමැතිය මෙතැනින් තහවුරු කළ නොහැකියි.':'Photo approval could not be confirmed here.'}</li>}
      {saving?<li>{si?'වෙනස්කම් සුරකිමින් පවතී…':'Saving changes…'}</li>
        :failed?<li>{si?'වෙනස්කම් සුරැකුණේ නැත. නැවත සුරකින්න.':'Changes were not saved. Try saving again.'}</li>
          :dirty?<li>{si?'වෙනස්කම් තවම සුරැකී නැත. පහතින් සුරකින්න.':'You have unsaved changes. Save them below.'}</li>
            :!needsTitle&&!needsTown&&!needsRent&&photo==='approved'&&<li>{si?'මාතෘකාව, ප්‍රදේශය, කුලිය හා අනුමත ඡායාරූපයක් ඇත.':'Headline, area, rent and an approved photo are included.'}</li>}
    </ul>
  </aside>;
}

const PropertyPublicVisibility=({propertyId,monthlyRent})=>{
  const {user,membership}=useAuth();
  const admin=isAdministrator({user,membership}) && String(membership?.status||'active')==='active';
  const [draft,setDraft]=useState(null);
  const [dirty,setDirty]=useState(false);
  const [pilot,setPilot]=useState(null);
  const [photo,setPhoto]=useState('unknown');
  const [previewError,setPreviewError]=useState('');
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    if(!admin||!propertyId){setLoading(false);return()=>{active=false;};}
    setLoading(true);setDirty(false);setPhoto('unknown');setDraft(null);setError('');setPilot(null);setPreviewError('');
    requestMssqlApi('/api/public-listing-preferences/'+encodeURIComponent(propertyId)+'/pilot-preview')
      .then(data=>{if(active){setPilot(data);}})
      .catch(()=>{if(active){setPreviewError('Listing eligibility preview is unavailable. Refresh before release.');}});
    requestMssqlApi('/api/public-listing-preferences/'+encodeURIComponent(propertyId))
      .then(data=>{if(active){setDraft({
        countryCode:data.countryCode||'',
        optedOut:Boolean(data.optedOut),
        headline:data.headline||'',
        locationLabel:data.locationLabel||''
      });}})
      .catch(err=>{if(active&&err.status!==404){setError(err.message||'Unable to read public listing settings.');}})
      .finally(()=>{if(active){setLoading(false);}});
    return()=>{active=false;};
  },[admin,propertyId,membership?.tenant_id,user?.id]);
  if(!admin||loading||!draft){return null;}
  const update=(field,value)=>{setDirty(true);setError('');setDraft(prev=>({...prev,[field]:value}));};
  const save=async()=>{
    try{
      setSaving(true);setError('');setPreviewError('');
      const values={...(draft.countryCode ? {countryCode:draft.countryCode} : {}),optedOut:draft.optedOut,
        headline:cleanListingText(draft.headline)||null,locationLabel:cleanListingText(draft.locationLabel)||null};
      const data=await requestMssqlApi('/api/public-listing-preferences/'+encodeURIComponent(propertyId),
        {method:'PATCH',body:values});
      setDirty(false);setPilot(null);
      setDraft({countryCode:data.countryCode||'',optedOut:Boolean(data.optedOut),
        headline:data.headline||'',locationLabel:data.locationLabel||''});
      try{setPilot(await requestMssqlApi('/api/public-listing-preferences/'+encodeURIComponent(propertyId)+'/pilot-preview'));}
      catch{setPreviewError('Listing eligibility preview is unavailable. Refresh before release.');}
    }catch(err){setError(err.message||'Unable to save public listing preferences.');}
    finally{setSaving(false);}
  };
  return <section className="bg-white rounded-lg shadow p-6 mt-6" aria-labelledby="public-visibility-title">
    <h2 id="public-visibility-title" className="text-lg font-semibold mb-2">Quixo.Homes public listing</h2>
    <p className="text-sm text-gray-600 mb-4">
      Available rentals in supported markets appear publicly by default when their country is set. Rented or reserved properties are hidden automatically.
      You can opt out at any time. Private contact details, invoices, agreements and original attachments are never public.
    </p>
    {draft.countryCode==='LK'&&<ListingHelp draft={draft} rent={pilot?.publicPreview?.monthlyRent??monthlyRent} photo={photo} dirty={dirty} saving={saving} failed={!!error}/>}
    <div className="border rounded p-3 mb-4" aria-label="Private listing release preview">
      <h3 className="font-semibold">Private listing release preview</h3>
      <p className="text-sm">This check does not publish the property. Availability is checked again on every public read; photo approval and release settings are separate.</p>
      {pilot&&<>
        <p className="text-sm">Public listing reference: <code>{pilot.publicId}</code></p>
        <p className="text-sm">{pilot.eligible?'Eligible at last server check.':'Not currently eligible for public listing.'}</p>
        {pilot.publicPreview&&<dl className="text-sm">
          <dt>Public title</dt><dd>{pilot.publicPreview.title}</dd>
          <dt>Public location</dt><dd>{pilot.publicPreview.location}</dd>
          <dt>Country</dt><dd>{pilot.publicPreview.country}</dd>
          <dt>Category</dt><dd>{pilot.publicPreview.category}</dd>
          <dt>Monthly rent</dt><dd>{pilot.publicPreview.monthlyRent===null?'Rent on request':pilot.publicPreview.currency+' '+pilot.publicPreview.monthlyRent}</dd>
        </dl>}
      </>}
      {previewError&&<p role="alert" className="text-red-700">{previewError}</p>}
    </div>
    <label className="block text-sm font-medium mb-2" htmlFor="public-country">Property country</label>
    <select id="public-country" value={draft.countryCode} onChange={e=>update('countryCode',e.target.value)}
      className="w-full border rounded p-2 mb-4" disabled={saving}>
      <option value="">Select country</option>
      {[...PROPERTY_COUNTRIES].sort((a,b)=>a.name.localeCompare(b.name)).map(country=>(
        <option key={country.code} value={country.code}>{country.name} ({country.code})</option>
      ))}
    </select>
    <label className="block text-sm font-medium mb-2" htmlFor="public-title">Public headline (optional)</label>
    <input id="public-title" maxLength={150} value={draft.headline}
      onChange={e=>update('headline',e.target.value)}
      placeholder="Two-bedroom flat with parking" className="w-full border rounded p-2 mb-4" disabled={saving}/>
    <label className="block text-sm font-medium mb-2" htmlFor="public-location">General public location (optional)</label>
    <input id="public-location" maxLength={120} value={draft.locationLabel}
      onChange={e=>update('locationLabel',e.target.value)}
      placeholder="District or city only — no private street or unit number"
      className="w-full border rounded p-2 mb-4" disabled={saving}/>
    <label className="flex items-center gap-2 text-sm mb-3" htmlFor="public-optout">
      <input id="public-optout" type="checkbox" checked={draft.optedOut}
        onChange={e=>update('optedOut',e.target.checked)} disabled={saving}/>
      <span>Do not advertise this property on Quixo.Homes</span>
    </label>
    <p className="text-xs text-gray-500 mb-3">
      {dirty?'Save changes to update listing visibility.':draft.optedOut?'Owner opt-out is selected. The listing is hidden.':
        !draft.countryCode?'Choose a country before the listing can appear in the right market.':
          !['LK','BN'].includes(draft.countryCode)?'This country is not yet supported on the public website.':
            'Property will appear when availability and website release checks allow it.'}
    </p>
    {error&&<p role="alert" className="text-sm text-red-700 mb-3">{error}</p>}
    <button type="button" onClick={save} disabled={saving}
      className="px-4 py-2 bg-blue-800 text-white rounded disabled:opacity-50">
      {saving?'Saving…':'Save public listing preferences'}
    </button>
    <PropertyPhotoReview key={String(user?.id)+':'+String(membership?.tenant_id)+':'+propertyId} propertyId={propertyId} onPhotoStatus={setPhoto} publicPreview={pilot?.eligible?pilot.publicPreview:null}/>
  </section>;
};
export default PropertyPublicVisibility;
