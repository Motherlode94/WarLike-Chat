import {ISSUER,protectedResource,authorizationMetadata} from '../lib/ai-office-oauth.js';
export async function onRequest({request,next}){
 const url=new URL(request.url),headers={'cache-control':'no-store','x-content-type-options':'nosniff'};
 if(!url.pathname.startsWith('/.well-known/'))return next();
 if(url.origin!==ISSUER||request.method!=='GET')return Response.json({error:'not_found'},{status:404,headers});
 switch(url.pathname){
  case '/.well-known/oauth-protected-resource':
  case '/.well-known/oauth-protected-resource/api/office-mcp':return Response.json(protectedResource(),{headers});
  case '/.well-known/oauth-authorization-server':return Response.json(authorizationMetadata(),{headers});
  default:return Response.json({error:'not_found'},{status:404,headers});
 }
}
