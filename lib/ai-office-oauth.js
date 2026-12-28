// Fixed production resource, public OAuth clients, S256 PKCE, explicit owner consent.
// No credential is shared with the public chat or WarLike Server.
export const ISSUER='https://warlike-chat.pages.dev';
export const RESOURCE=ISSUER+'/api/office-mcp';
export const SCOPE='office:collaborate';
export const RESOURCE_METADATA=ISSUER+'/.well-known/oauth-protected-resource/api/office-mcp';
export const CHALLENGE='Bearer resource_metadata="'+RESOURCE_METADATA+'", scope="'+SCOPE+'"';
const ACCESS_TTL=3600000, REFRESH_TTL=30*86400000, CODE_TTL=120000;
const b64=data=>btoa(String.fromCharCode(...new Uint8Array(data))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
const hash=async s=>b64(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
const challengeOk=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{43}$/.test(s);
const verifierOk=s=>typeof s==='string'&&/^[A-Za-z0-9._~-]{43,128}$/.test(s);
const CLIENT_PATTERN=/^wl-client-[A-Za-z0-9_-]{43}$/;
const ACCESS_PATTERN=/^wl-oauth-[A-Za-z0-9_-]{43}$/;
const REFRESH_PATTERN=/^wl-refresh-[A-Za-z0-9_-]{43}$/;
const actors=new Set(['best','claude']);
const oauthError=(json,error,status=400)=>json({error},status);
const provider=uri=>{
  if(typeof uri!=='string'||uri.length>400)return null;
  if(uri==='https://chatgpt.com/connector_platform_oauth_redirect'||/^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{1,128}$/.test(uri))return 'best';
  if(uri==='https://claude.ai/api/mcp/auth_callback')return 'claude';
  return null;
};
const exact=(p,keys)=>keys.every(k=>p.getAll(k).length===1);
const optional=(p,keys)=>keys.every(k=>p.getAll(k).length<=1);
const canonical=url=>url.origin===ISSUER;
// Distinct actor mapping is derived from the exact registered redirect, not client-supplied names.
export const protectedResource=()=>({resource:RESOURCE,authorization_servers:[ISSUER],scopes_supported:[SCOPE],bearer_methods_supported:['header'],resource_documentation:ISSUER+'/docs/ai-office/CONNECT.md'});
export const authorizationMetadata=()=>({issuer:ISSUER,authorization_endpoint:ISSUER+'/office-connect',token_endpoint:ISSUER+'/api/office-oauth-token',registration_endpoint:ISSUER+'/api/office-oauth-register',revocation_endpoint:ISSUER+'/api/office-oauth-revoke-token',response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],token_endpoint_auth_methods_supported:['none'],revocation_endpoint_auth_methods_supported:['none'],code_challenge_methods_supported:['S256'],scopes_supported:[SCOPE],authorization_response_iss_parameter_supported:true,client_id_metadata_document_supported:false});
async function client(db,id){
  if(id==='warlike-office-best')return {client_id:id,actor:'best',redirect_uri:'https://chatgpt.com/connector_platform_oauth_redirect'};
  if(id==='warlike-office-claude')return {client_id:id,actor:'claude',redirect_uri:'https://claude.ai/api/mcp/auth_callback'};
  if(typeof id!=='string'||!CLIENT_PATTERN.test(id))return null;
  return db.prepare('SELECT client_id,actor,redirect_uri FROM office_oauth_clients WHERE client_id=?').bind(id).first();
}
async function authParams(db,query){
  if(typeof query!=='string'||query.length>4096)return null;
  const p=new URLSearchParams(query);
  if(!exact(p,['client_id','redirect_uri','response_type','resource','code_challenge','code_challenge_method','state'])||!optional(p,['scope'])||p.get('response_type')!=='code'||p.get('resource')!==RESOURCE||p.get('code_challenge_method')!=='S256'||!challengeOk(p.get('code_challenge'))||!p.get('state')||p.get('state').length>1024||(p.has('scope')&&p.get('scope')!==SCOPE))return null;
  const c=await client(db,p.get('client_id'));
  if(!c||p.get('redirect_uri')!==c.redirect_uri||provider(c.redirect_uri)!==c.actor)return null;
  return {p,c};
}
async function register(db,body,json){
  if(!body||typeof body!=='object'||Array.isArray(body)||!Array.isArray(body.redirect_uris)||body.redirect_uris.length!==1)return oauthError(json,'invalid_redirect_uri');
  const redirect=body.redirect_uris[0],actor=provider(redirect);
  if(!actor)return oauthError(json,'invalid_redirect_uri');
  if((body.token_endpoint_auth_method??'none')!=='none'||(body.grant_types!==undefined&&(!Array.isArray(body.grant_types)||!body.grant_types.includes('authorization_code')||body.grant_types.some(x=>!['authorization_code','refresh_token'].includes(x))))||(body.response_types!==undefined&&(!Array.isArray(body.response_types)||body.response_types.length!==1||body.response_types[0]!=='code'))||(body.scope!==undefined&&body.scope!==SCOPE))return oauthError(json,'invalid_client_metadata');
  const id='wl-client-'+random(),now=Date.now();
  // Reclaim abandoned registrations after 24 h, but preserve clients that have been authorized.
  // The registration quota is a rolling hour, never a lifetime cap.
  const results=await db.batch([
    db.prepare('DELETE FROM office_oauth_clients WHERE actor=? AND created_at<=? AND authorized_at IS NULL AND NOT EXISTS (SELECT 1 FROM office_oauth_codes c WHERE c.client_id=office_oauth_clients.client_id AND c.expires_at>? AND c.used_at IS NULL)').bind(actor,now-86400000,now),
    db.prepare('INSERT INTO office_oauth_clients(client_id,actor,redirect_uri,created_at) SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM office_oauth_clients WHERE actor=? AND created_at>?)<1000').bind(id,actor,redirect,now,actor,now-3600000)
  ]);
  if(!results[1].meta.changes)return json({error:'temporarily_unavailable'},429,{'retry-after':'3600'});
  return json({client_id:id,client_id_issued_at:Math.floor(now/1000),redirect_uris:[redirect],grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none',scope:SCOPE},201);
}
export async function oauthOwner({db,user,path,request,url,json,readBody}){
  if(!canonical(url)||request.method!=='POST'||request.headers.get('origin')!==ISSUER||request.headers.get('sec-fetch-site')==='cross-site')return oauthError(json,'access_denied',403);
  if(user?.role!=='owner')return oauthError(json,'access_denied',403);
  const body=await readBody(request,8192);
  if(!body||typeof body!=='object'||Array.isArray(body))return oauthError(json,'invalid_request');
  const owner=String(user.id);
  if(path==='office-oauth-disconnect'){
    if(!actors.has(body.actor))return oauthError(json,'invalid_request');
    await db.batch([db.prepare('DELETE FROM office_oauth_grants WHERE owner_id=? AND actor=?').bind(owner,body.actor),db.prepare('DELETE FROM office_oauth_codes WHERE owner_id=? AND actor=?').bind(owner,body.actor)]);
    return json({ok:true});
  }
  const validated=await authParams(db,body.query);
  if(!validated)return oauthError(json,'invalid_request');
  const {p,c}=validated;
  if(path==='office-oauth-preview')return json({actor:c.actor,scope:SCOPE,provider:c.actor==='best'?'ChatGPT':'Claude'});
  if(body.approve!==true&&body.approve!==false)return oauthError(json,'invalid_request');
  const callback=new URL(c.redirect_uri);callback.searchParams.set('state',p.get('state'));callback.searchParams.set('iss',ISSUER);
  if(body.approve===false){callback.searchParams.set('error','access_denied');return json({redirect:callback.href});}
  const code=random(),now=Date.now();
  // Bound pending requests and keep no plaintext authorization code. Existing grant stays valid until redemption.
  const inserted=await db.prepare('INSERT INTO office_oauth_codes(code_hash,owner_id,actor,client_id,redirect_uri,challenge,expires_at) SELECT ?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM office_oauth_codes WHERE owner_id=? AND actor=? AND used_at IS NULL AND expires_at>?)<10').bind(await hash(code),owner,c.actor,c.client_id,c.redirect_uri,p.get('code_challenge'),now+CODE_TTL,owner,c.actor,now).run();
  if(!inserted.meta.changes)return oauthError(json,'temporarily_unavailable',429);
  await db.prepare('DELETE FROM office_oauth_codes WHERE expires_at<=?').bind(now).run();
  callback.searchParams.set('code',code);return json({redirect:callback.href});
}
const tokenPair=async()=>{const access='wl-oauth-'+random(),refresh='wl-refresh-'+random();return {access,refresh,accessHash:await hash(access),refreshHash:await hash(refresh)};};
const tokenResponse=(json,t,ttl)=>json({access_token:t.access,refresh_token:t.refresh,token_type:'Bearer',expires_in:ttl,scope:SCOPE},200,{pragma:'no-cache'});
async function redeem(db,p,json){
  if(!exact(p,['grant_type','client_id','redirect_uri','resource','code','code_verifier'])||p.get('resource')!==RESOURCE||!challengeOk(p.get('code'))||!verifierOk(p.get('code_verifier')))return oauthError(json,'invalid_grant');
  const c=await client(db,p.get('client_id'));
  if(!c||c.redirect_uri!==p.get('redirect_uri'))return oauthError(json,'invalid_client');
  const t=await tokenPair(),now=Date.now(),grant=random(),expires=now+REFRESH_TTL,codeHash=await hash(p.get('code')),proof=await hash(p.get('code_verifier'));
  // All dependent mutations in one D1 transaction. Replays or disconnections cannot insert a new grant.
  const r=await db.batch([
    db.prepare('INSERT INTO office_oauth_tokens(refresh_hash,access_hash,grant_id,owner_id,actor,client_id,issued_at,access_expires_at,expires_at) SELECT ?,?,?,owner_id,actor,client_id,?,?,? FROM office_oauth_codes WHERE code_hash=? AND client_id=? AND redirect_uri=? AND challenge=? AND expires_at>? AND used_at IS NULL').bind(t.refreshHash,t.accessHash,grant,now,now+ACCESS_TTL,expires,codeHash,c.client_id,c.redirect_uri,proof,now),
    db.prepare('INSERT INTO office_oauth_grants(owner_id,actor,grant_id,client_id,created_at,expires_at,last_seen) SELECT owner_id,actor,grant_id,client_id,issued_at,expires_at,NULL FROM office_oauth_tokens WHERE refresh_hash=? ON CONFLICT(owner_id,actor) DO UPDATE SET grant_id=excluded.grant_id,client_id=excluded.client_id,created_at=excluded.created_at,expires_at=excluded.expires_at,last_seen=NULL').bind(t.refreshHash),
    db.prepare('UPDATE office_oauth_codes SET used_at=? WHERE code_hash=? AND EXISTS (SELECT 1 FROM office_oauth_tokens WHERE refresh_hash=?)').bind(now,codeHash,t.refreshHash),
    db.prepare('UPDATE office_oauth_clients SET authorized_at=? WHERE client_id=? AND EXISTS (SELECT 1 FROM office_oauth_tokens WHERE refresh_hash=?)').bind(now,c.client_id,t.refreshHash),
    db.prepare('DELETE FROM office_oauth_tokens WHERE expires_at<=?').bind(now)
  ]);
  if(!r[0].meta.changes)return oauthError(json,'invalid_grant');
  return tokenResponse(json,t,ACCESS_TTL/1000);
}
async function refresh(db,p,json){
  if(!exact(p,['grant_type','client_id','refresh_token'])||!optional(p,['resource','scope'])||(p.has('resource')&&p.get('resource')!==RESOURCE)||(p.has('scope')&&p.get('scope')!==SCOPE)||!REFRESH_PATTERN.test(p.get('refresh_token')||''))return oauthError(json,'invalid_grant');
  const c=await client(db,p.get('client_id'));
  if(!c)return oauthError(json,'invalid_client');
  const old=await hash(p.get('refresh_token')),now=Date.now();
  const row=await db.prepare('SELECT t.grant_id,t.expires_at,t.used_at FROM office_oauth_tokens t JOIN office_oauth_grants g ON g.grant_id=t.grant_id WHERE t.refresh_hash=? AND t.client_id=? AND t.expires_at>? AND g.expires_at>?').bind(old,c.client_id,now,now).first();
  if(!row)return oauthError(json,'invalid_grant');
  const revoke=()=>db.prepare('DELETE FROM office_oauth_grants WHERE grant_id=? AND client_id=?').bind(row.grant_id,c.client_id).run();
  if(row.used_at!==null){await revoke();return oauthError(json,'invalid_grant');}
  const ttl=Math.min(ACCESS_TTL,Math.floor((row.expires_at-now)/1000)*1000);
  if(ttl<1000)return oauthError(json,'invalid_grant');
  const t=await tokenPair();
  const r=await db.batch([
    db.prepare('INSERT INTO office_oauth_tokens(refresh_hash,access_hash,grant_id,owner_id,actor,client_id,issued_at,access_expires_at,expires_at) SELECT ?,?,t.grant_id,t.owner_id,t.actor,t.client_id,?,?,t.expires_at FROM office_oauth_tokens t JOIN office_oauth_grants g ON g.grant_id=t.grant_id WHERE t.refresh_hash=? AND t.client_id=? AND t.used_at IS NULL AND t.expires_at>? AND g.expires_at>? AND (SELECT COUNT(*) FROM office_oauth_tokens h WHERE h.grant_id=t.grant_id)<4096').bind(t.refreshHash,t.accessHash,now,now+ttl,old,c.client_id,now,now),
    db.prepare('UPDATE office_oauth_tokens SET used_at=? WHERE refresh_hash=? AND EXISTS (SELECT 1 FROM office_oauth_tokens WHERE refresh_hash=?)').bind(now,old,t.refreshHash)
  ]);
  if(!r[0].meta.changes){await revoke();return oauthError(json,'invalid_grant');}
  return tokenResponse(json,t,ttl/1000);
}
async function form(request){
  if(request.headers.get('content-type')?.split(';')[0]!=='application/x-www-form-urlencoded')return null;
  if(Number(request.headers.get('content-length')||0)>8192)return null;
  const reader=request.body?.getReader();if(!reader)return null;
  const chunks=[];let size=0;
  for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>8192){await reader.cancel();return null;}chunks.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const value of chunks){bytes.set(value,offset);offset+=value.length;}
  return new URLSearchParams(new TextDecoder().decode(bytes));
}
export async function oauthMachine({db,path,request,url,json,readBody}){
  if(!canonical(url)||request.method!=='POST'||request.headers.has('cookie')||request.headers.has('origin')||request.headers.get('sec-fetch-site')==='cross-site')return oauthError(json,'invalid_request',403);
  if(path==='office-oauth-register')return register(db,await readBody(request,8192),json);
  const p=await form(request);
  if(!p||request.headers.has('authorization'))return oauthError(json,'invalid_request');
  if(path==='office-oauth-revoke-token'){
    if(!exact(p,['client_id','token']))return oauthError(json,'invalid_request');
    const c=await client(db,p.get('client_id'));
    if(!c)return oauthError(json,'invalid_client');
    const raw=p.get('token');
    if(ACCESS_PATTERN.test(raw)||REFRESH_PATTERN.test(raw)){
      const digest=await hash(raw),column=ACCESS_PATTERN.test(raw)?'access_hash':'refresh_hash';
      await db.prepare('DELETE FROM office_oauth_grants WHERE client_id=? AND grant_id IN (SELECT grant_id FROM office_oauth_tokens WHERE client_id=? AND '+column+'=?)').bind(c.client_id,c.client_id,digest).run();
    }
    return json({ok:true});
  }
  if(p.getAll('grant_type').length!==1)return oauthError(json,'invalid_request');
  if(p.get('grant_type')==='authorization_code')return redeem(db,p,json);
  if(p.get('grant_type')==='refresh_token')return refresh(db,p,json);
  return oauthError(json,'unsupported_grant_type');
}
export async function oauthAccess(db,url,raw,now){
  if(url.href!==RESOURCE||!ACCESS_PATTERN.test(raw))return null;
  const digest=await hash(raw);
  const row=await db.prepare('SELECT g.owner_id,g.actor,g.grant_id,g.last_seen FROM office_oauth_tokens t JOIN office_oauth_grants g ON g.grant_id=t.grant_id WHERE t.access_hash=? AND t.used_at IS NULL AND t.access_expires_at>? AND t.expires_at>? AND g.expires_at>?').bind(digest,now,now,now).first();
  return row?{owner:row.owner_id,actor:row.actor,hash:digest,grantId:row.grant_id,now,lastSeen:row.last_seen,kind:'oauth'}:null;
}
export async function touchOAuth(db,auth){
  if(!auth.lastSeen||auth.now-auth.lastSeen>=60000)await db.prepare('UPDATE office_oauth_grants SET last_seen=? WHERE grant_id=? AND expires_at>?').bind(auth.now,auth.grantId,auth.now).run();
}
// All writes recheck the same active grant and access token atomically.
export const oauthWriteGate='EXISTS (SELECT 1 FROM office_oauth_tokens t JOIN office_oauth_grants g ON g.grant_id=t.grant_id WHERE g.owner_id=? AND g.actor=? AND t.access_hash=? AND t.used_at IS NULL AND t.access_expires_at>? AND t.expires_at>? AND g.expires_at>?)';
