const assert=require('node:assert/strict');
const {chromium}=require(process.env.FENGHAO_PLAYWRIGHT_MODULE||'playwright-core');
const path=require('node:path'),net=require('node:net'),{spawn}=require('node:child_process');
(async()=>{
 let server,b;
 try {
  const sock=net.createServer();await new Promise(r=>sock.listen(0,'127.0.0.1',r)); const port=sock.address().port;await new Promise(r=>sock.close(r));
  server=spawn(process.execPath,['server.cjs'],{cwd:path.join(__dirname,'..'),windowsHide:true,env:{...process.env,FENGHAO_MANAGEMENT_PORT:String(port),FENGHAO_MANAGEMENT_HOST:'127.0.0.1'}});
  await new Promise((r,reject)=>{server.stdout.once('data',r);server.once('exit',()=>reject(Error('server failed')))});
  const url='http://127.0.0.1:'+port+'/screen.html';
  const invite=url+'#token=test-link';
  b=await chromium.launch({channel:process.env.BROWSER||'chrome'});
  for(const [width,height,how] of [[1920,1080,'paste'],[1440,900,'address'],[390,844,'direct'],[1366,768,'replacement']]){
   let start=0,restore=0,requests=0,startedWith;const problems=[];
   const p=await b.newPage({viewport:{width,height}});p.setDefaultTimeout(6500);
   p.on('pageerror',e=>problems.push(e.message));
   await p.route('**/*',async r=>{
    const req=r.request(),u=new URL(req.url());
    if(u.origin!==new URL(url).origin||u.href.includes('test-link')){problems.push('unexpected destination');return r.abort()}
    if(!u.pathname.startsWith('/api/'))return r.continue();
    requests++;
    const ok=data=>r.fulfill({json:{success:true,data}});
    const session={accessSessionId:'example',deviceId:'fixture',deviceToken:'dummy',expiresAt:new Date(Date.now()+86400000).toISOString(),remainingUses:20,maxUses:21,projectId:'P1'};
    if(u.pathname==='/api/v1/screen/access-sessions'){startedWith=req.postDataJSON().token;start++;return ok(session)}
    if(u.pathname==='/api/v1/screen/access-sessions/example'){restore++;return ok(session)}
    if(u.pathname.endsWith('/config'))return ok({deviceId:'fixture',playback:{}});
    if(u.pathname.endsWith('/assistant/status'))return r.fulfill({json:{configured:false,speech:false}});
    return ok([]);
   });
   const button=p.getByRole('button',{name:'开始使用（扣 1 次）',exact:true});
   await p.goto(how==='direct'?invite:how==='replacement'?url+'#token=previous-link':url);
   if(how==='replacement'){
    await button.waitFor();
    await p.goto(invite);
    await p.waitForFunction(() => JSON.parse(sessionStorage.getItem('fenghao-screen-access') || '{}').token === 'test-link');
   }else if(how!=='direct'){
    const input=p.getByLabel('大屏授权链接',{exact:true});
    await input.waitFor();
    assert.equal(await button.count(),0);
    assert.equal(await p.locator('.admin-login-actions .terminal-guide').first().getAttribute('href'),'https://118.31.223.11/worker-guide/index.html');
    for(const text of ['',url,'https://wrong.invalid/screen.html#token=test-link',invite+'&token=second', invite+'%20spaces']){
      await input.fill(text);await p.getByRole('button',{name:'载入授权链接',exact:true}).click();
      assert.equal(await input.inputValue(),'');assert.equal(await input.getAttribute('aria-invalid'),'true');assert.equal(p.url(),url);
    }
    if(how==='paste'){await input.fill(invite);await p.getByRole('button',{name:'载入授权链接',exact:true}).click()}
    else await p.goto(invite);
   }
   await button.waitFor({timeout:3500}).catch(async e=>{console.error(how,p.url(),problems,(await p.locator('body').innerText()).slice(-380));throw e});assert.equal(await button.isEnabled(),true);assert.equal(requests,0);
   assert.equal(await button.evaluate(el=>{const b=el.getBoundingClientRect();return document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)===el}),true);
   await button.click();await p.waitForSelector('.assistant-actions .terminal-guide:visible');
   await p.waitForSelector('[aria-label="大屏访问授权"]',{state:'detached'});assert.equal(start,1);assert.equal(startedWith,'test-link');
   await p.reload();await p.waitForSelector('.assistant-actions .terminal-guide:visible');await p.waitForSelector('[aria-label="大屏访问授权"]',{state:'detached'});
   assert.equal(start,1);assert.equal(restore,1);assert.deepEqual(problems,[]);
   console.log('PASS',width,how,'one simulated start, one restore');await p.close();
  }
 }finally{if(b)await b.close();if(server)server.kill()}
})().catch(e=>{console.error(e);process.exitCode=1});
