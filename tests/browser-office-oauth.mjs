import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const browser=await chromium.launch({headless:true,channel:process.env.PW_CHANNEL||undefined,executablePath:process.env.PW_EXECUTABLE_PATH||undefined});
try{
 const page=await browser.newPage({viewport:{width:440,height:800}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 let role='owner',approvals=0,decision=null;
 await page.route('**/api/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname.split('/').at(-1);
  if(path==='me')return route.fulfill({json:{user:role?{id:'qa-owner',username:'QA Owner',role}:null}});
  if(path==='office-oauth-preview')return route.fulfill({json:{actor:'best',provider:'ChatGPT',scope:'office:collaborate'}});
  if(path==='office-oauth-consent'){approvals++;decision=req.postDataJSON().approve;return route.fulfill({json:{redirect:'https://chatgpt.com/connector_platform_oauth_redirect?state=qa&'+(decision?'code=qa-code':'error=access_denied')}});}
  return route.fulfill({status:404,json:{error:'unknown'}});
 });
 await page.route('https://chatgpt.com/connector_platform_oauth_redirect?**',route=>route.fulfill({status:200,contentType:'text/html',body:'<p>QA callback</p>'}));
 const url='http://127.0.0.1:8765/office-connect.html?state=qa';
 await page.goto(url);await page.getByRole('heading',{name:'Best (ChatGPT)'}).waitFor();
 assert.equal(approvals,0,'explicit owner gesture needed');
 assert.equal(await page.locator('#approve').isVisible(),true);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'no horizontal overflow');
 await page.locator('#approve').click();await page.getByText('QA callback',{exact:true}).waitFor();assert.equal(approvals,1);assert.equal(decision,true);
 await page.goto(url);await page.locator('#deny').waitFor();await page.locator('#deny').click();await page.getByText('QA callback',{exact:true}).waitFor();assert.equal(approvals,2);assert.equal(decision,false);
 role='member';await page.goto(url);await page.getByText('Seul le propriétaire peut autoriser un assistant.').waitFor();
 assert.equal(await page.locator('#approve').isVisible(),false);assert.equal(approvals,2);
 role=null;await page.goto(url);await page.locator('#loginForm').waitFor();assert.equal(await page.locator('#consent').isVisible(),false);
 assert.deepEqual(errors,[]);
 console.log('PASS: OAuth consent desktop/mobile, explicit approval, deny, owner gate and login gate');
}finally{await browser.close();}
