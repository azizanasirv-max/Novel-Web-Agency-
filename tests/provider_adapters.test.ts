import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeProviderAction, verifyProviderConnection } from '../src/backend/providerAdapters';

const jsonResponse=(body:any,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
const credentials=(value:Record<string,string>)=>JSON.stringify(value);

afterEach(()=>vi.unstubAllGlobals());

describe('provider REST adapters',()=>{
  it('sends SMS through Twilio REST with Basic Auth and the configured sender',async()=>{
    const fetchMock=vi.fn(async()=>jsonResponse({sid:'SM123',status:'queued'}));
    vi.stubGlobal('fetch',fetchMock);
    const response=await executeProviderAction({feature:'sms',provider:'twilio',secret:credentials({account_sid:'AC'+'a'.repeat(32),auth_token:'secret',from_number:'+15551234567'}),action:'send_sms',payload:{to:'+15557654321',message:'Hello'}});
    expect(response.ok).toBe(true);
    expect(response.data?.message_sid).toBe('SM123');
    const [url,init]=fetchMock.mock.calls[0] as any;
    expect(String(url)).toContain('/Messages.json');
    expect(init.headers.Authorization).toMatch(/^Basic /);
    expect(init.body).toContain('From=%2B15551234567');
  });

  it('sends SMS through Telnyx API v2 using Bearer authentication',async()=>{
    const fetchMock=vi.fn(async()=>jsonResponse({data:{id:'msg-123',to:[{status:'queued'}]}}));
    vi.stubGlobal('fetch',fetchMock);
    const response=await executeProviderAction({feature:'sms',provider:'telnyx',secret:credentials({api_key:'KEY',from_number:'+15551234567'}),action:'send_sms',payload:{to:'+15557654321',message:'Hello'}});
    expect(response.ok).toBe(true);
    const [url,init]=fetchMock.mock.calls[0] as any;
    expect(String(url)).toBe('https://api.telnyx.com/v2/messages');
    expect(init.headers.Authorization).toBe('Bearer KEY');
    expect(JSON.parse(init.body).text).toBe('Hello');
  });

  it('geocodes with LocationIQ without exposing its token in the response',async()=>{
    const fetchMock=vi.fn(async()=>jsonResponse([{display_name:'New York',lat:'40.7',lon:'-74.0'}]));
    vi.stubGlobal('fetch',fetchMock);
    const response=await executeProviderAction({feature:'maps',provider:'locationiq',secret:credentials({api_token:'PRIVATE'}),action:'geocode',payload:{address:'New York'}});
    expect(response.ok).toBe(true);
    expect(response.data?.results[0]).toMatchObject({formatted:'New York',lat:40.7,lon:-74});
    expect(JSON.stringify(response)).not.toContain('PRIVATE');
  });

  it('requests Geoapify route geometry from ordered waypoints',async()=>{
    const fetchMock=vi.fn(async()=>jsonResponse({type:'FeatureCollection',features:[{geometry:{type:'LineString',coordinates:[]}}]}));
    vi.stubGlobal('fetch',fetchMock);
    const response=await executeProviderAction({feature:'maps',provider:'geoapify',secret:credentials({api_key:'KEY'}),action:'route',payload:{waypoints:[{lat:40.7,lon:-74},{lat:40.8,lon:-73.9}],mode:'drive'}});
    expect(response.ok).toBe(true);
    const [url]=fetchMock.mock.calls[0] as any;
    expect(String(url)).toContain('api.geoapify.com/v1/routing');
    expect(String(url)).toContain('waypoints=40.7%2C-74%7C40.8%2C-73.9');
  });

  it('resolves a Google Place by business name and returns only the selected review fields',async()=>{
    const fetchMock=vi.fn(async()=>jsonResponse({places:[{id:'place-id',displayName:{text:'Example Auto'},rating:4.8,userRatingCount:90,reviews:[{rating:5,text:{text:'Great service'}}]}]}));
    vi.stubGlobal('fetch',fetchMock);
    const response=await executeProviderAction({feature:'reviews',provider:'google_places',secret:credentials({api_key:'KEY'}),action:'lookup_reviews',payload:{business_name:'Example Auto',address:'New York'}});
    expect(response.ok).toBe(true);
    expect(response.data?.places[0].name).toBe('Example Auto');
    const [,init]=fetchMock.mock.calls[0] as any;
    expect(init.headers['X-Goog-FieldMask']).toContain('places.reviews');
  });

  it('tests Chatwoot authentication with the profile endpoint',async()=>{
    const fetchMock=vi.fn(async()=>jsonResponse({id:12,name:'Agent'}));
    vi.stubGlobal('fetch',fetchMock);
    const response=await verifyProviderConnection('chat','chatwoot',credentials({api_base_url:'https://app.chatwoot.com',api_access_token:'TOKEN',account_id:'1',inbox_id:'2'}));
    expect(response.ok).toBe(true);
    const [url,init]=fetchMock.mock.calls[0] as any;
    expect(String(url)).toBe('https://app.chatwoot.com/api/v1/profile');
    expect(init.headers.api_access_token).toBe('TOKEN');
  });

  it('rejects unsupported provider actions rather than sending arbitrary API requests',async()=>{
    const fetchMock=vi.fn(async()=>jsonResponse({}));
    vi.stubGlobal('fetch',fetchMock);
    const response=await executeProviderAction({feature:'analytics',provider:'posthog',secret:credentials({project_api_key:'KEY'}),action:'delete_all_data',payload:{}});
    expect(response.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
