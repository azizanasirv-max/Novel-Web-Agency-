export type IntegrationProvider = {
  id: string;
  feature: 'sms' | 'maps' | 'reviews' | 'analytics' | 'chat';
  name: string;
  summary: string;
  freeTier: string;
  signupUrl: string;
  docsUrl: string;
  apiBaseUrl: string;
  credentialLabel: string;
  credentialHint: string;
  agencySetupOnly?: boolean;
  requiresSelfHosting?: boolean;
};

export const INTEGRATION_CATALOG: IntegrationProvider[] = [
  { id:'twilio', feature:'sms', name:'Twilio', summary:'Programmable SMS through HTTPS REST endpoints.', freeTier:'30-day trial: 100 SMS; verified recipients and template restrictions.', signupUrl:'https://www.twilio.com/try-twilio', docsUrl:'https://www.twilio.com/docs/messaging/api', apiBaseUrl:'https://api.twilio.com', credentialLabel:'Account SID + Auth Token', credentialHint:'Enter the Account SID as the API key and the Auth Token as the API secret.' },
  { id:'sinch', feature:'sms', name:'Sinch', summary:'SMS API with delivery callbacks and global coverage.', freeTier:'Free Build account with trial credit and a test number; destination restrictions may apply.', signupUrl:'https://sinch.com/', docsUrl:'https://developers.sinch.com/docs/sms/', apiBaseUrl:'https://sms.api.sinch.com', credentialLabel:'Service Plan ID + API Token', credentialHint:'Use your Sinch service-plan ID and API token. Production sending requires regional compliance setup.' },
  { id:'geoapify', feature:'maps', name:'Geoapify', summary:'Geocoding, places, routing and map data over REST.', freeTier:'3,000 credits/day, no card required; commercial use allowed with Geoapify/OpenStreetMap attribution.', signupUrl:'https://myprojects.geoapify.com/', docsUrl:'https://apidocs.geoapify.com/', apiBaseUrl:'https://api.geoapify.com', credentialLabel:'API Key', credentialHint:'Create a project and copy its API key. Add Geoapify and OpenStreetMap attribution.' },
  { id:'locationiq', feature:'maps', name:'LocationIQ', summary:'Geocoding, routing and map services over REST.', freeTier:'5,000 requests/day; commercial use requires a prominent LocationIQ attribution link.', signupUrl:'https://my.locationiq.com/', docsUrl:'https://docs.locationiq.com/', apiBaseUrl:'https://us1.locationiq.com', credentialLabel:'API Token', credentialHint:'Copy your LocationIQ access token. Respect the 2 requests/second and 60 requests/minute free limits.' },
  { id:'google_places', feature:'reviews', name:'Google Places API', summary:'Place ratings and a limited set of public review data via REST.', freeTier:'Monthly free usage caps vary by SKU; billing account and API key are required.', signupUrl:'https://console.cloud.google.com/', docsUrl:'https://developers.google.com/maps/documentation/places/web-service', apiBaseUrl:'https://places.googleapis.com', credentialLabel:'Google Maps API Key', credentialHint:'Enable Places API (New), configure billing and restrict the key. Place Details returns a limited review set; comply with Google attribution and display rules.' },
  { id:'google_business_profile', feature:'reviews', name:'Google Business Profile API', summary:'Manage reviews for a business profile the account is authorized to manage.', freeTier:'No per-call price for standard quota, but Google project access approval and OAuth authorization are required.', signupUrl:'https://developers.google.com/my-business/content/prereqs', docsUrl:'https://developers.google.com/my-business/content/review-data', apiBaseUrl:'https://mybusiness.googleapis.com', credentialLabel:'OAuth access token', credentialHint:'Agency setup only: requires approved GBP API access and OAuth scopes. A simple API key is not sufficient.', agencySetupOnly:true },
  { id:'posthog', feature:'analytics', name:'PostHog', summary:'Product analytics, event capture, funnels and session insights.', freeTier:'1 million events/month, no credit card; usage stops at the free allowance.', signupUrl:'https://app.posthog.com/signup', docsUrl:'https://posthog.com/docs/api', apiBaseUrl:'https://us.i.posthog.com', credentialLabel:'Project API Key', credentialHint:'Use the project token for event capture. A personal API key is required for private analytics/query endpoints.' },
  { id:'umami', feature:'analytics', name:'Umami', summary:'Privacy-focused website analytics with REST reporting API.', freeTier:'Free Cloud Hobby plan for low-traffic sites; API key available for analytics data.', signupUrl:'https://cloud.umami.is/', docsUrl:'https://docs.umami.is/docs/cloud/api-key', apiBaseUrl:'https://api.umami.is/v1', credentialLabel:'API Key', credentialHint:'Create an API key in Umami Cloud. API requests are limited to 50 per 15 seconds.' },
  { id:'crisp', feature:'chat', name:'Crisp', summary:'Hosted live-chat inbox and conversations controlled through REST API.', freeTier:'Free plan available; website token supports up to 10,000 REST requests/day. Real-time events require RTM; initial integration can poll REST.', signupUrl:'https://crisp.chat/', docsUrl:'https://docs.crisp.chat/references/rest-api/v1/', apiBaseUrl:'https://api.crisp.chat/v1', credentialLabel:'Website Token ID + Secret', credentialHint:'Generate a website token in Workspace Settings. Store the token identifier and secret; never expose either in browser code.' },
  { id:'dchat', feature:'chat', name:'DChat', summary:'Self-hosted live chat with shared inbox and REST API.', freeTier:'Free Community edition with REST API and unlimited agents; requires your own hosting and SQL Server.', signupUrl:'https://dchat.com/', docsUrl:'https://dchat.com/features/developer-api.aspx', apiBaseUrl:'', credentialLabel:'DChat API credential', credentialHint:'Agency must deploy DChat and configure its API endpoint before a client can use it.', agencySetupOnly:true, requiresSelfHosting:true }
];

export const NATIVE_FEATURES = ['booking','enquiries','estimates','email','crm','scheduling','forms'] as const;
export const EXTERNAL_FEATURES = ['sms','maps','reviews','analytics','chat'] as const;
