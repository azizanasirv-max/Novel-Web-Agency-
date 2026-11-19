export type ProviderCredentialField = {
  id: string;
  label: string;
  required?: boolean;
  secret?: boolean;
  placeholder?: string;
  help?: string;
};

export type IntegrationProvider = {
  id: string;
  feature: 'sms' | 'maps' | 'reviews' | 'analytics' | 'chat';
  name: string;
  summary: string;
  signupUrl: string;
  docsUrl: string;
  apiBaseUrl: string;
  credentialFields: ProviderCredentialField[];
  credentialHint: string;
  agencySetupOnly?: boolean;
  requiresSelfHosting?: boolean;
};

export const INTEGRATION_CATALOG: IntegrationProvider[] = [
  { id:'twilio', feature:'sms', name:'Twilio', summary:'Programmable SMS through HTTPS REST endpoints.', signupUrl:'https://www.twilio.com/try-twilio', docsUrl:'https://www.twilio.com/docs/messaging/api', apiBaseUrl:'https://api.twilio.com', credentialFields:[{id:'account_sid',label:'Account SID',required:true,placeholder:'AC…'},{id:'auth_token',label:'Auth Token',required:true,secret:true},{id:'from_number',label:'Twilio Sender Phone Number',required:true,placeholder:'+1…'}], credentialHint:'Use the Account SID and Auth Token for Basic Auth, plus a Twilio phone number enabled for SMS as the sender.' },
  { id:'telnyx', feature:'sms', name:'Telnyx', summary:'SMS REST API with delivery events and messaging profiles.', signupUrl:'https://telnyx.com/', docsUrl:'https://developers.telnyx.com/docs/messaging/messages/send-message', apiBaseUrl:'https://api.telnyx.com/v2', credentialFields:[{id:'api_key',label:'Telnyx API v2 Key',required:true,secret:true},{id:'from_number',label:'SMS-enabled Telnyx Phone Number',required:true,placeholder:'+1…'}], credentialHint:'Use an API v2 key and a Telnyx number enabled for SMS and assigned to a messaging profile. US A2P registration and destination-country rules may apply.' },
  { id:'geoapify', feature:'maps', name:'Geoapify', summary:'Geocoding, places, routing and map data over REST.', signupUrl:'https://myprojects.geoapify.com/', docsUrl:'https://apidocs.geoapify.com/', apiBaseUrl:'https://api.geoapify.com', credentialFields:[{id:'api_key',label:'API Key',required:true,secret:true}], credentialHint:'Use the project API key. Map attribution requirements still apply.' },
  { id:'locationiq', feature:'maps', name:'LocationIQ', summary:'Geocoding, routing and map services over REST.', signupUrl:'https://my.locationiq.com/', docsUrl:'https://docs.locationiq.com/', apiBaseUrl:'https://us1.locationiq.com', credentialFields:[{id:'api_token',label:'API Token',required:true,secret:true}], credentialHint:'Use the LocationIQ access token.' },
  { id:'google_places', feature:'reviews', name:'Google Places API', summary:'Place ratings and a limited set of public review data via REST.', signupUrl:'https://console.cloud.google.com/', docsUrl:'https://developers.google.com/maps/documentation/places/web-service', apiBaseUrl:'https://places.googleapis.com', credentialFields:[{id:'api_key',label:'Google Maps API Key',required:true,secret:true}], credentialHint:'Enable Places API (New), configure billing and restrict the API key. Novel will resolve the business using its saved business name and address; no Place ID is entered by the client. The API returns only a limited set of reviews.' },
  { id:'google_business_profile', feature:'reviews', name:'Google Business Profile API', summary:'Manage reviews for a business profile the account is authorized to manage.', signupUrl:'https://developers.google.com/my-business/content/prereqs', docsUrl:'https://developers.google.com/my-business/content/review-data', apiBaseUrl:'https://mybusiness.googleapis.com', credentialFields:[{id:'oauth_access_token',label:'OAuth Access Token (or use refresh-token fields)',required:false,secret:true},{id:'oauth_refresh_token',label:'OAuth Refresh Token',required:false,secret:true},{id:'oauth_client_id',label:'OAuth Client ID',required:false,secret:true},{id:'oauth_client_secret',label:'OAuth Client Secret',required:false,secret:true},{id:'account_id',label:'Business Profile Account ID',required:true},{id:'location_id',label:'Business Profile Location ID',required:true}], credentialHint:'Agency-only: requires approved GBP API access and OAuth. Supply an access token, or a refresh token together with OAuth client ID and client secret.', agencySetupOnly:true },
  { id:'posthog', feature:'analytics', name:'PostHog', summary:'Product analytics, event capture, funnels and session insights.', signupUrl:'https://app.posthog.com/signup', docsUrl:'https://posthog.com/docs/api', apiBaseUrl:'https://us.i.posthog.com', credentialFields:[{id:'project_api_key',label:'Project API Key',required:true,secret:true},{id:'api_host',label:'PostHog API Host (optional)',required:false,placeholder:'https://eu.i.posthog.com',help:'Leave blank for the US cloud region. Use https://eu.i.posthog.com for EU projects or your self-hosted HTTPS API origin.'}], credentialHint:'Only the project API key is required for server-side event capture. Set the API host only for EU or self-hosted PostHog. Novel currently sends events; private dashboard/report queries are not part of this adapter.' },
  { id:'chatwoot', feature:'chat', name:'Chatwoot', summary:'REST API for a hosted or self-hosted shared inbox; Novel can provide the customer-facing chat interface.', signupUrl:'https://www.chatwoot.com/', docsUrl:'https://developers.chatwoot.com/api-reference/introduction', apiBaseUrl:'https://app.chatwoot.com', credentialFields:[{id:'api_base_url',label:'Chatwoot API Base URL',required:true,placeholder:'https://app.chatwoot.com'},{id:'account_id',label:'Chatwoot Account ID',required:true},{id:'inbox_id',label:'API Inbox ID',required:true},{id:'api_access_token',label:'API Access Token',required:true,secret:true}], credentialHint:'Use the Chatwoot API base URL, account ID, API inbox ID and profile access token. This uses an API inbox and does not ask for a Website ID or require the Chatwoot website widget.' }
];

export const NATIVE_FEATURES = ['booking','enquiries','estimates','email','crm','scheduling','forms'] as const;
export const EXTERNAL_FEATURES = ['sms','maps','reviews','analytics','chat'] as const;
