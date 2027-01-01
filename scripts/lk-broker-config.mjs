// Only two literal booleans reach the browser. API authorization stays server-side.
export const brokerPrerequisites=[
  'PUBLIC_LISTING_READ_ENABLED','PUBLIC_LISTING_SHARED_RATE_LIMIT_READY',
  'PROPERTY_ENQUIRIES_ENABLED','PROPERTY_VIEWINGS_ENABLED','PROPERTY_APPLICATIONS_ENABLED',
  'PROPERTY_RENTAL_OFFERS_SCHEMA_READY','PROPERTY_RENTAL_OFFERS_ENABLED'
];

export function brokerBrowserFlags(env){
  // An offer pause stops new work, while existing customers still need their records.
  const enabled=[...brokerPrerequisites.filter(key=>key!=='PROPERTY_RENTAL_OFFERS_ENABLED'),'LK_BROKER_SCHEMA_READY','LK_BROKER_COORDINATION_ENABLED']
    .every(key=>env[key]==='true');
  return {
    VITE_LK_BROKER_COORDINATION:String(enabled),
    VITE_LK_BROKER_MEDIA:String(enabled && env.PROPERTY_RENTAL_OFFERS_ENABLED==='true' && env.LK_BROKER_MEDIA_ENABLED==='true')
  };
}
