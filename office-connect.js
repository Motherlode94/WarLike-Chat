const $=id=>document.getElementById(id);
const query=location.search.slice(1);
let submitted=false;
async function api(path,body){
 const res=await fetch('/api/'+path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),cache:'no-store'});
 const data=await res.json();
 if(!res.ok){const e=new Error(data.error||'Erreur');e.status=res.status;throw e;}return data;
}
function status(text){$('status').textContent=text;}
async function load(){
 $('consent').hidden=true;$('loginForm').hidden=true;
 if(!query||query.length>4096){status('Demande de connexion invalide. Relance le connecteur depuis ton assistant.');return;}
 try{
  const {user}=await api('me');
  if(!user){$('loginForm').hidden=false;status('Connexion WarLike requise.');return;}
  if(user.role!=='owner'){status('Seul le propriétaire peut autoriser un assistant.');return;}
  const p=await api('office-oauth-preview',{query});
  const names={best:'Best (ChatGPT)',claude:'Claude'};
  if(!names[p.actor])throw Error('assistant inconnu');
  $('provider').textContent=names[p.actor];$('consent').hidden=false;status('Vérifie les permissions avant de confirmer.');
 }catch(e){status(e.status===401?'Reconnecte-toi puis relance le connecteur.':'Demande refusée ou momentanément indisponible. Relance le connecteur.');}
}
$('loginForm').addEventListener('submit',async e=>{
 e.preventDefault();const f=e.currentTarget,b=f.querySelector('button');b.disabled=true;const values=new FormData(f);
 try{await api('login',{username:values.get('username'),password:values.get('password')});await load();}
 catch{status('Connexion impossible. Vérifie tes identifiants.');}
 finally{f.elements.password.value='';b.disabled=false;}
});
async function consent(approve){
 if(submitted||$('consent').hidden)return;
 submitted=true;$('approve').disabled=$('deny').disabled=true;status('Traitement de la demande…');
 try{
  const {redirect}=await api('office-oauth-consent',{query,approve});
  const url=new URL(redirect);
  // Defense in depth: only exact known callback forms, from the server-validated request.
  if(url.origin==='https://chatgpt.com'&&(url.pathname==='/connector_platform_oauth_redirect'||/^\/connector\/oauth\/[A-Za-z0-9_-]{1,128}$/.test(url.pathname))||url.origin==='https://claude.ai'&&url.pathname==='/api/mcp/auth_callback')location.replace(url.href);
  else throw Error('redirect refused');
 }catch{status('Autorisation impossible. Réessaie ou relance le connecteur.');submitted=false;$('approve').disabled=$('deny').disabled=false;}
}
$('approve').addEventListener('click',()=>consent(true));
$('deny').addEventListener('click',()=>consent(false));
load();
