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
  { id:'twilio', feature:'sms', name:'Twilio', summary:'Programmable SMS through HTTPS REST endpoints.', signupUrl:'https://www.twilio.com/try-twilio', docsUrl:'https://www.twilio.com/docs/messaging/api', apiBaseUrl:'https://api.twilio.com', credentialFields:[{id:'account_sid',label:'Account SID',required:true,placeholder:'AC…'},{id:'auth_token',label:'Auth Token',required:true,secret:true}], credentialHint:'Use the Account SID as the Basic Auth username and Auth Token as the password.' },
  { id:'sinch', feature:'sms', name:'Sinch', summary:'SMS API with delivery callbacks and global coverage.', signupUrl:'https://sinch.com/', docsUrl:'https://developers.sinch.com/docs/sms/', apiBaseUrl:'https://sms.api.sinch.com', credentialFields:[{id:'service_plan_id',label:'Service Plan ID',required:true},{id:'api_token',label:'API Token',required:true,secret:true}], credentialHint:'Both the Service Plan ID and API Token are required.' },
  { id:'geoapify', feature:'maps', name:'Geoapify', summary:'Geocoding, places, routing and map data over REST.', signupUrl:'https://myprojects.geoapify.com/', docsUrl:'https://apidocs.geoapify.com/', apiBaseUrl:'https://api.geoapify.com', credentialFields:[{id:'api_key',label:'API Key',required:true,secret:true}], credentialHint:'Use the project API key. Map attribution requirements still apply.' },
  { id:'locationiq', feature:'maps', name:'LocationIQ', summary:'Geocoding, routing and map services over REST.', signupUrl:'https://my.locationiq.com/', docsUrl:'https://docs.locationiq.com/', apiBaseUrl:'https://us1.locationiq.com', credentialFields:[{id:'api_token',label:'API Token',required:true,secret:true}], credentialHint:'Use the LocationIQ access token.' },
  { id:'google_places', feature:'reviews', name:'Google Places API', summary:'Place ratings and a limited set of public review data via REST.', signupUrl:'https://console.cloud.google.com/', docsUrl:'https://developers.google.com/maps/documentation/places/web-service', apiBaseUrl:'https://places.googleapis.com', credentialFields:[{id:'api_key',label:'Google Maps API Key',required:true,secret:true},{id:'place_id',label:'Google Place ID',required:true,help:'The Place ID for the business whose public rating and review snippets should be displayed.'}], credentialHint:'Enable Places API (New), configure billing and restrict the API key. The API returns only a limited set of reviews.' },
  { id:'google_business_profile', feature:'reviews', name:'Google Business Profile API', summary:'Manage reviews for a business profile the account is authorized to manage.', signupUrl:'https://developers.google.com/my-business/content/prereqs', docsUrl:'https://developers.google.com/my-business/content/review-data', apiBaseUrl:'https://mybusiness.googleapis.com', credentialFields:[{id:'oauth_access_token',label:'OAuth Access Token',required:true,secret:true},{id:'account_id',label:'Business Profile Account ID',required:true},{id:'location_id',label:'Business Profile Location ID',required:true}], credentialHint:'Agency-only: requires approved GBP API access, OAuth consent and refresh-token handling.', agencySetupOnly:true },
  { id:'posthog', feature:'analytics', name:'PostHog', summary:'Product analytics, event capture, funnels and session insights.', signupUrl:'https://app.posthog.com/signup', docsUrl:'https://posthog.com/docs/api', apiBaseUrl:'https://us.i.posthog.com', credentialFields:[{id:'project_api_key',label:'Project API Key',required:true,secret:true},{id:'personal_api_key',label:'Personal API Key (query/reporting)',required:false,secret:true,help:'Only needed for private analytics/query APIs. Event capture uses the project key.'}], credentialHint:'Project key is used for event capture. Add a personal API key only if private query/reporting endpoints are required.' },
  { id:'umami', feature:'analytics', name:'Umami', summary:'Privacy-focused website analytics with REST reporting API.', signupUrl:'https://cloud.umami.is/', docsUrl:'https://docs.umami.is/docs/cloud/api-key', apiBaseUrl:'https://api.umami.is/v1', credentialFields:[{id:'api_key',label:'API Key',required:true,secret:true},{id:'website_id',label:'Website ID',required:true}], credentialHint:'Both the API key and the Umami website ID are needed for reporting.' },
  { id:'crisp', feature:'chat', name:'Crisp', summary:'Hosted live-chat inbox and conversations controlled through REST API.', signupUrl:'https://crisp.chat/', docsUrl:'https://docs.crisp.chat/references/rest-api/v1/', apiBaseUrl:'https://api.crisp.chat/v1', credentialFields:[{id:'website_id',label:'Website ID',required:true},{id:'token_id',label:'Plugin Token ID',required:true},{id:'token_key',label:'Plugin Token Key',required:true,secret:true}], credentialHint:'Crisp REST authentication requires the Website ID plus both plugin token credentials.' },
  { id:'dchat', feature:'chat', name:'DChat', summary:'Self-hosted live chat with shared inbox and REST API.', signupUrl:'https://dchat.com/', docsUrl:'https://dchat.com/features/developer-api.aspx', apiBaseUrl:'', credentialFields:[{id:'api_base_url',label:'DChat API Base URL',required:true,placeholder:'https://chat.example.com/api'},{id:'api_key',label:'DChat API Credential',required:true,secret:true}], credentialHint:'Agency-hosted setup: provide the deployed API URL and API credential.', agencySetupOnly:true, requiresSelfHosting:true }
];

export const NATIVE_FEATURES = ['booking','enquiries','estimates','email','crm','scheduling','forms'] as const;
export const EXTERNAL_FEATURES = ['sms','maps','reviews','analytics','chat'] as const;
