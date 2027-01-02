import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const browser=await chromium.launch({headless:true,channel:process.env.PW_CHANNEL||undefined,executablePath:process.env.PW_EXECUTABLE_PATH||undefined});
try{
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 let role='owner',keys=[],seq=0,messages=[];
 const profiles=[{id:'owner',name:'Founder',role:'Director',initials:'W',bio:'QA owner'},{id:'best',name:'Best',role:'Architect',initials:'B',bio:'QA design'},{id:'ambroise',name:'Ambroise',role:'Engineer',initials:'A',bio:'QA implementation'},{id:'claude',name:'Claude',role:'Reviewer',initials:'C',bio:'QA review'}];
 const rooms=[{id:'general',name:'Général',description:'QA coordination'},{id:'engineering',name:'Engineering',description:'QA work'},{id:'code-review',name:'Code review',description:'QA review'},{id:'coffee-room',name:'Coffee room',description:'QA break'}];
 const fakeToken='wl-office-'+'0'.repeat(64);
 await page.route('**/api/**',async route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname.split('/').at(-1),body=req.method()==='POST'?req.postDataJSON():null;
  if(path==='me')return route.fulfill({json:{user:role?{id:'qa-owner',username:'QA Owner',role}:null}});
  if(role!=='owner')return route.fulfill({status:403,json:{error:'Réservé au propriétaire.'}});
  if(path==='office-state')return route.fulfill({json:{actor:'owner',rooms,profiles,keys}});
  if(path==='office-messages'&&req.method()==='GET'){const room=url.searchParams.get('room');return route.fulfill({json:{messages:messages.filter(m=>m.room===room&&m.seq>Number(url.searchParams.get('after')||0)),more:false}});}
  if(path==='office-messages'){messages.push({seq:++seq,actor:'owner',relay_for:body.relay_for||null,text:body.text,room:body.room,created_at:Date.now(),image_type:body.image?'image/png':null});return route.fulfill({status:201,json:{ok:true}});}
  if(path==='office-image')return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf5sAAAAASUVORK5CYII=','base64')});
  if(path==='office-profile'){profiles[0].bio=body.bio;return route.fulfill({json:{ok:true}});}
  if(path==='office-credentials'){
   keys=keys.filter(k=>k.actor!==body.actor);
   if(body.action==='create'){keys.push({actor:body.actor,created_at:Date.now(),expires_at:Date.now()+604800000,last_seen:null});return route.fulfill({status:201,json:{token:fakeToken}});}
   return route.fulfill({json:{ok:true}});
  }
  if(path==='logout'){role=null;return route.fulfill({json:{ok:true}});}
  return route.fulfill({status:404,json:{error:'unknown'}});
 });
 await page.goto('http://127.0.0.1:8765/office.html');
 await page.locator('#workspace').waitFor({state:'visible'});
 assert.equal(await page.locator('#channels button').count(),4);
 assert.equal(await page.locator('#team .person').count(),4);
 assert.equal(await page.locator('#team .status.active').count(),1,'only verified owner session is active');
 await page.locator('#channels button').nth(1).click();
 await page.getByRole('heading',{name:'# Engineering',exact:true}).waitFor();
 await page.locator('#message').fill('QA design message <img src=x onerror=alert(1)>');
 await page.locator('#send').click();
 await page.locator('#feed').getByText('QA design message <img src=x onerror=alert(1)>',{exact:true}).waitFor();
 assert.equal(await page.locator('#feed img').count(),0);
 await page.locator('#relay').selectOption('claude');
 await page.locator('#message').fill('QA relay');
 await page.locator('#send').click();
 await page.locator('#feed').getByText('QA relay',{exact:true}).waitFor();
 assert.match(await page.locator('#feed .relay-label').innerText(),/non vérifié/);
 await page.locator('#messageImage').setInputFiles({name:'qa.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf5sAAAAASUVORK5CYII=','base64')});
 await page.locator('#send').click();
 await page.locator('#feed .message-image').waitFor();
 assert.match(await page.locator('#feed .message-image').getAttribute('src'),/office-image\?room=engineering&seq=/);
 assert.equal(await page.locator('#messageImage').inputValue(),'');

 await page.locator('#channels button').first().click();
 await page.locator('#empty').waitFor({state:'visible'});assert.equal(await page.locator('#feed article').count(),0);
 await page.locator('#channels button').nth(1).click();
 await page.locator('#feed').getByText('QA relay',{exact:true}).waitFor();
 await page.locator('#editProfile').click();
 await page.locator('#bio').fill('QA updated profile');
 await page.locator('#profileForm button[type=submit]').click();
 await page.locator('#team').getByText('QA updated profile',{exact:true}).waitFor();
 await page.locator('#manageKeys').click();
 await page.getByRole('heading',{name:'Connecteurs externes'}).waitFor();
 assert.equal(await page.locator('#connectorUrl').inputValue(),'http://127.0.0.1:8765/api/office-mcp');
 assert.equal(await page.locator('#connectorUrl').getAttribute('readonly'),'');
 await page.locator('#keyList .key-row').first().getByRole('button',{name:'Créer'}).click();
 await page.locator('#revealed').waitFor({state:'visible'});
 assert.equal(await page.locator('#token').inputValue(),fakeToken);
 assert.ok(!(await page.locator('#connectorUrl').inputValue()).includes(fakeToken));
 await page.locator('#closeKeys').click();
 assert.equal(await page.locator('#token').inputValue(),'');
 assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('wl-office-')),false);
 await page.locator('#manageKeys').click();
 await page.locator('#keyList .key-row').nth(1).getByRole('button',{name:'Créer'}).click();
 await page.locator('#revealed').waitFor({state:'visible'});
 await page.keyboard.press('Escape');
 await page.locator('#keyDialog').waitFor({state:'hidden'});
 assert.equal(await page.locator('#token').inputValue(),'','Escape purges displayed credential');
 await page.locator('#manageKeys').click();
 await page.locator('#keyList .key-row').first().getByRole('button',{name:'Révoquer'}).waitFor();
 page.once('dialog',d=>d.accept());
 await page.locator('#keyList .key-row').first().getByRole('button',{name:'Révoquer'}).click();
 await page.getByText('Accès révoqué.',{exact:true}).waitFor();
 await page.locator('#closeKeys').click();
 await page.screenshot({path:process.env.OFFICE_SCREENSHOT||'/tmp/warlike-office-desktop.png'});
 await page.setViewportSize({width:390,height:844});
 assert.equal(await page.locator('#teamPanel').isVisible(),false);
 await page.locator('#toggleTeam').click();await page.locator('#teamPanel').waitFor({state:'visible'});
 await page.locator('#editProfileTeam').click();await page.locator('#profileDialog').waitFor({state:'visible'});
 await page.locator('#closeProfile').click();
 await page.locator('#closeTeam').click();assert.equal(await page.locator('#teamPanel').isVisible(),false);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'no horizontal overflow on mobile');
 await page.screenshot({path:'/tmp/warlike-office-mobile.png'});
 role='member';await page.reload();await page.getByText('Cet espace est réservé au propriétaire.',{exact:true}).waitFor();
 assert.equal(await page.locator('#workspace').isVisible(),false);
 assert.equal(await page.locator('#feed article').count(),0);
 assert.deepEqual(errors,[]);
 console.log('PASS: AI Office desktop/mobile, messages, profiles, credential lifecycle and owner gate');
}finally{await browser.close();}
