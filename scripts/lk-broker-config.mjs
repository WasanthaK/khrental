// Only two literal booleans reach the browser. API authorization stays server-side.
export const brokerPrerequisites=[
  'PUBLIC_LISTING_READ_ENABLED','PUBLIC_LISTING_SHARED_RATE_LIMIT_READY',
  'PROPERTY_ENQUIRIES_ENABLED','PROPERTY_VIEWINGS_ENABLED','PROPERTY_APPLICATIONS_ENABLED',
  'PROPERTY_RENTAL_OFFERS_SCHEMA_READY','PROPERTY_RENTAL_OFFERS_ENABLED'
];

export function brokerBrowserFlags(env){
  const enabled=[...brokerPrerequisites,'LK_BROKER_SCHEMA_READY','LK_BROKER_COORDINATION_ENABLED']
    .every(key=>env[key]==='true');
  return {
    VITE_LK_BROKER_COORDINATION:String(enabled),
    VITE_LK_BROKER_MEDIA:String(enabled && env.LK_BROKER_MEDIA_ENABLED==='true')
  };
}
