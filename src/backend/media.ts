import { Hono } from 'hono';
import { getDb } from './db';
import { requireAuth, requireAdmin, Env } from './middleware/authMiddleware';
import { logAuditEvent } from './auth';
import crypto from 'node:crypto';

const allowed = new Set(['image/jpeg','image/png','image/webp','image/avif']);
export function registerMediaRoutes(app: Hono<Env>) {
  app.get('/api/media/status', requireAdmin, async c => {
    const privateKey = c.env?.IMAGEKIT_PRIVATE_KEY;
    const publicKey = c.env?.IMAGEKIT_PUBLIC_KEY;
    const endpoint = c.env?.IMAGEKIT_URL_ENDPOINT;
    if (!privateKey || !publicKey || !endpoint) return c.json({configured:false,connected:false,message:'ImageKit Worker secrets are incomplete.'});
    try {
      const response = await fetch('https://api.imagekit.io/v1/files?limit=1', {headers:{Authorization:'Basic '+btoa(String(privateKey)+':')}});
      if (!response.ok) return c.json({configured:true,connected:false,message:'ImageKit rejected the server credential. Check the private key.'});
      return c.json({configured:true,connected:true,endpoint:String(endpoint),message:'ImageKit API authentication succeeded.'});
    } catch { return c.json({configured:true,connected:false,message:'Could not reach ImageKit API.'}); }
  });

  // Admin sees one tenant at a time; clients are restricted to their own tenant.
  app.get('/api/media/assets', requireAuth, async c => {
    const user = c.get('user');
    const db = getDb(c.env?.DB);
    const requestedClient = c.req.query('client_id');
    const clientId = user.role === 'admin' ? requestedClient : user.client_id;
    if (!clientId) return c.json({assets:[]});
    if (user.role === 'client' && requestedClient && requestedClient !== user.client_id) return c.json({error:'Forbidden'},403);
    const websiteId = c.req.query('website_id') || null;
    if (websiteId) {
      const site = await db.queryFirst<any>('SELECT id,client_id FROM websites WHERE id = ?', [websiteId]);
      if (!site || site.client_id !== clientId) return c.json({error:'Not Found',message:'Website not found for this client.'},404);
    }
    const assets = await db.query<any>(
      `SELECT a.id,a.client_id,a.website_id,a.file_name,a.content_type,a.byte_size,a.created_at,
              a.imagekit_url AS url,a.imagekit_file_path AS file_path,a.approval_status,a.approved_at,a.media_purpose,w.name AS website_name
       FROM website_assets a LEFT JOIN websites w ON w.id=a.website_id
       WHERE a.client_id=? AND (? IS NULL OR a.website_id=?)
       ORDER BY a.created_at DESC LIMIT 250`,
      [clientId,websiteId,websiteId]
    );
    const incoming = websiteId ? [] : await db.query<any>(
      `SELECT id,client_id,NULL AS website_id,file_name,content_type,byte_size,created_at,
              imagekit_url AS url,imagekit_file_path AS file_path,approval_status,approved_at,media_purpose,
              'Awaiting website setup' AS website_name
       FROM client_media_assets WHERE client_id=? ORDER BY created_at DESC LIMIT 250`,
      [clientId]
    );
    return c.json({assets:[...assets,...incoming].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))).slice(0,250)});
  });

  // Client can upload business media as soon as their portal account exists,
  // before the agency has created a website record.
  app.post('/api/media/client/upload', requireAuth, async c => {
    const user=c.get('user');
    if(user.role!=='client'||!user.client_id)return c.json({error:'Forbidden',message:'A client portal account is required.'},403);
    const db=getDb(c.env?.DB);
    const client=await db.queryFirst<any>('SELECT id FROM clients WHERE id=?',[user.client_id]);
    if(!client)return c.json({error:'Not Found',message:'Client account not found.'},404);
    const privateKey=c.env?.IMAGEKIT_PRIVATE_KEY,endpoint=c.env?.IMAGEKIT_URL_ENDPOINT;
    if(!privateKey||!endpoint)return c.json({error:'Media Storage Not Configured',message:'ImageKit server credentials are not available on this Worker.'},503);
    const form=await c.req.formData(),file=form.get('file');
    if(!(file instanceof File))return c.json({error:'Validation Error',message:'Choose an image file.'},400);
    if(!allowed.has(file.type)||file.size<1||file.size>5*1024*1024)return c.json({error:'Validation Error',message:'Images must be JPG, PNG, WebP or AVIF and no larger than 5 MB.'},400);
    const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,'-').slice(-100)||'image';
    const purposeValue=String(form.get('purpose')||'general');
    const mediaPurpose=['general','logo','business_photo','team_photo','product_service','other'].includes(purposeValue)?purposeValue:'general';
    const upload=new FormData();
    upload.set('file',file,safeName);upload.set('fileName',safeName);
    upload.set('folder','/clients/'+client.id+'/incoming-media');
    upload.set('useUniqueFileName','true');upload.set('tags','novel-web-agency,client-media,incoming');
    const response=await fetch('https://upload.imagekit.io/api/v1/files/upload',{method:'POST',headers:{Authorization:'Basic '+btoa(privateKey+':')},body:upload});
    const payload:any=await response.json().catch(()=>({}));
    if(!response.ok||!payload.fileId||!payload.url){
      console.error('[IMAGEKIT_CLIENT_MEDIA_UPLOAD_FAILED]',response.status,String(payload.message||payload.help||'').slice(0,240));
      return c.json({error:'Media Upload Failed',message:'ImageKit could not store this image. Check the ImageKit account and server credentials.'},502);
    }
    const id='incoming-'+crypto.randomUUID(),now=new Date().toISOString();
    await db.execute(
      'INSERT INTO client_media_assets (id,client_id,file_name,content_type,byte_size,imagekit_file_id,imagekit_url,imagekit_file_path,approval_status,approved_by,approved_at,media_purpose,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [id,client.id,safeName,file.type,file.size,payload.fileId,payload.url,payload.filePath||null,'pending',null,null,mediaPurpose,now]
    );
    await logAuditEvent(db,user.id,client.id,'CLIENT_MEDIA_UPLOADED','CLIENT_MEDIA_ASSET',id,{provider:'imagekit',content_type:file.type,byte_size:file.size,media_purpose:mediaPurpose},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,asset:{id,file_name:safeName,content_type:file.type,byte_size:file.size,url:payload.url,website_id:null,media_purpose:mediaPurpose,provider:'imagekit'}},201);
  });

  app.post('/api/media/websites/:websiteId/upload', requireAuth, async c => {
    const user = c.get('user');
    const db = getDb(c.env?.DB);
    const website = await db.queryFirst<any>('SELECT id,client_id,name FROM websites WHERE id = ?', [c.req.param('websiteId')]);
    if (!website) return c.json({error:'Not Found',message:'Website not found.'},404);
    if (user.role === 'client' && website.client_id !== user.client_id) return c.json({error:'Forbidden',message:'Access denied.'},403);
    const privateKey = c.env?.IMAGEKIT_PRIVATE_KEY;
    const endpoint = c.env?.IMAGEKIT_URL_ENDPOINT;
    if (!privateKey || !endpoint) return c.json({error:'Media Storage Not Configured',message:'ImageKit server credentials are not available on this Worker.'},503);
    const form = await c.req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) return c.json({error:'Validation Error',message:'Choose an image file.'},400);
    if (!allowed.has(file.type) || file.size < 1 || file.size > 5*1024*1024) return c.json({error:'Validation Error',message:'Images must be JPG, PNG, WebP or AVIF and no larger than 5 MB.'},400);
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g,'-').slice(-100) || 'image';
    const purposeValue=String(form.get('purpose')||'general');
    const mediaPurpose=['general','logo','business_photo','team_photo','product_service','other'].includes(purposeValue)?purposeValue:'general';
    const folder = '/clients/' + website.client_id + '/websites/' + website.id;
    const upload = new FormData();
    upload.set('file',file,safeName);
    upload.set('fileName',safeName);
    upload.set('folder',folder);
    upload.set('useUniqueFileName','true');
    upload.set('tags','novel-web-agency,website-asset');
    const response = await fetch('https://upload.imagekit.io/api/v1/files/upload',{method:'POST',headers:{Authorization:'Basic '+btoa(privateKey + ':')},body:upload});
    const payload:any = await response.json().catch(()=>({}));
    if (!response.ok || !payload.fileId || !payload.url) {
      console.error('[IMAGEKIT_UPLOAD_FAILED]',response.status, String(payload.message||payload.help||'').slice(0,240));
      return c.json({error:'Media Upload Failed',message:'ImageKit could not store this image. Check the ImageKit account and server credentials.'},502);
    }
    const id = 'asset-' + crypto.randomUUID();
    const now = new Date().toISOString();
    await db.execute(
      'INSERT INTO website_assets (id,website_id,client_id,file_name,content_type,byte_size,object_key,data_base64,created_at,imagekit_file_id,imagekit_url,imagekit_file_path,approval_status,approved_by,approved_at,media_purpose) VALUES (?,?,?,?,?,?,NULL,NULL,?,?,?,?,?,?,?,?)',
      [id,website.id,website.client_id,safeName,file.type,file.size,now,payload.fileId,payload.url,payload.filePath||null,user.role==='admin'?'approved':'pending',user.role==='admin'?user.id:null,user.role==='admin'?now:null,mediaPurpose]
    );
    await logAuditEvent(db,user.id,website.client_id,'WEBSITE_ASSET_UPLOADED','WEBSITE_ASSET',id,{provider:'imagekit',content_type:file.type,byte_size:file.size},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,asset:{id,file_name:safeName,content_type:file.type,byte_size:file.size,url:payload.url,website_id:website.id,media_purpose:mediaPurpose,provider:'imagekit'}},201);
  });

  // Admin reviews pre-website uploads and can approve/reject them before website creation.
  app.patch('/api/media/client-assets/:id/approval',requireAdmin,async c=>{
    const db=getDb(c.env?.DB),asset=await db.queryFirst<any>('SELECT id,client_id FROM client_media_assets WHERE id=?',[c.req.param('id')]);
    if(!asset)return c.json({error:'Not Found',message:'Client media asset not found.'},404);
    const body=await c.req.json().catch(()=>({})),status=String(body.status||'');
    if(!['approved','rejected','pending'].includes(status))return c.json({error:'Validation Error',message:'Choose approved, rejected or pending.'},400);
    const now=new Date().toISOString(),approvedBy=status==='approved'?c.get('user').id:null,approvedAt=status==='approved'?now:null;
    await db.execute('UPDATE client_media_assets SET approval_status=?,approved_by=?,approved_at=? WHERE id=?',[status,approvedBy,approvedAt,asset.id]);
    await logAuditEvent(db,c.get('user').id,asset.client_id,'CLIENT_MEDIA_REVIEWED','CLIENT_MEDIA_ASSET',asset.id,{approval_status:status},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,approval_status:status});
  });

  app.patch('/api/media/assets/:id/approval',requireAdmin,async c=>{
    const db=getDb(c.env?.DB),asset=await db.queryFirst<any>('SELECT id,client_id,website_id FROM website_assets WHERE id=?',[c.req.param('id')]);
    if(!asset){
      const incoming=await db.queryFirst<any>('SELECT id,client_id FROM client_media_assets WHERE id=?',[c.req.param('id')]);
      if(!incoming)return c.json({error:'Not Found',message:'Media asset not found.'},404);
      const body=await c.req.json().catch(()=>({})),status=String(body.status||'');
      if(!['approved','rejected','pending'].includes(status))return c.json({error:'Validation Error',message:'Choose approved, rejected or pending.'},400);
      const now=new Date().toISOString(),approvedBy=status==='approved'?c.get('user').id:null,approvedAt=status==='approved'?now:null;
      await db.execute('UPDATE client_media_assets SET approval_status=?,approved_by=?,approved_at=? WHERE id=?',[status,approvedBy,approvedAt,incoming.id]);
      await logAuditEvent(db,c.get('user').id,incoming.client_id,'CLIENT_MEDIA_REVIEWED','CLIENT_MEDIA_ASSET',incoming.id,{approval_status:status},c.req.header('cf-connecting-ip')||null);
      return c.json({success:true,approval_status:status});
    }
    const body=await c.req.json().catch(()=>({})),status=String(body.status||'');
    if(!['approved','rejected','pending'].includes(status))return c.json({error:'Validation Error',message:'Choose approved, rejected or pending.'},400);
    const now=new Date().toISOString(),approvedBy=status==='approved'?c.get('user').id:null,approvedAt=status==='approved'?now:null;
    await db.execute('UPDATE website_assets SET approval_status=?,approved_by=?,approved_at=? WHERE id=?',[status,approvedBy,approvedAt,asset.id]);
    await logAuditEvent(db,c.get('user').id,asset.client_id,'WEBSITE_ASSET_REVIEWED','WEBSITE_ASSET',asset.id,{website_id:asset.website_id,approval_status:status},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true,approval_status:status});
  });

  app.delete('/api/media/assets/:id', requireAuth, async c => {
    const user = c.get('user');
    const db = getDb(c.env?.DB);
    let asset = await db.queryFirst<any>('SELECT * FROM website_assets WHERE id=?',[c.req.param('id')]);
    const incoming = asset ? null : await db.queryFirst<any>('SELECT * FROM client_media_assets WHERE id=?',[c.req.param('id')]);
    if (!asset && !incoming) return c.json({error:'Not Found',message:'Media asset not found.'},404);
    const tenantAsset=asset||incoming;
    if (user.role === 'client' && tenantAsset.client_id !== user.client_id) return c.json({error:'Forbidden'},403);
    if (tenantAsset.imagekit_file_id) {
      const key = c.env?.IMAGEKIT_PRIVATE_KEY;
      if (!key) return c.json({error:'Media Storage Not Configured',message:'ImageKit private key is not configured.'},503);
      const response = await fetch('https://api.imagekit.io/v1/files/'+encodeURIComponent(tenantAsset.imagekit_file_id),{method:'DELETE',headers:{Authorization:'Basic '+btoa(key+':')}});
      if (!response.ok && response.status !== 404) return c.json({error:'Media Delete Failed',message:'ImageKit did not confirm deletion. The library record was retained.'},502);
    } else if (asset?.data_base64) {
      return c.json({error:'Unsupported Asset',message:'This legacy stored asset cannot be deleted through the current media provider.'},409);
    }
    if(asset)await db.execute('DELETE FROM website_assets WHERE id=?',[asset.id]);
    else await db.execute('DELETE FROM client_media_assets WHERE id=?',[incoming!.id]);
    await logAuditEvent(db,user.id,tenantAsset.client_id,'WEBSITE_ASSET_DELETED',asset?'WEBSITE_ASSET':'CLIENT_MEDIA_ASSET',tenantAsset.id,{website_id:asset?.website_id||null},c.req.header('cf-connecting-ip')||null);
    return c.json({success:true});
  });
}
