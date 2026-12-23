// Identical-input daily scheduler probe. All school and OCR responses are synthetic.
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
export async function probeAutoSync(root=resolve('.')) {
 const {Store}=await import(pathToFileURL(join(root,'server/store.mjs')));
 const {SchoolClient}=await import(pathToFileURL(join(root,'server/portal.mjs')));
 const {TimetableService}=await import(pathToFileURL(join(root,'server/service.mjs')));
 const fixture=name=>JSON.parse(readFileSync(join(root,'fixtures',`${name}.json`),'utf8'));
 const dir=mkdtempSync(join(tmpdir(),'kejian-auto-probe-'));
 try{
  let now=new Date('2026-10-25T12:00:00+08:00');
  const store=new Store(dir);store.update({username:'fixture-student',password:'fixture-password',barkKey:'fixture-device'});
  const counts={passwordLogins:0,expiredTicketRequests:0,ocrRequests:0};let expired=true;let generation=0;
  const client=new SchoolClient({ocrUrl:'http://fixture-ocr',ocrTransport:async()=>{counts.ocrRequests++;return Response.json({code:'8'});},transport:async(input,options)=>{
   const url=new URL(input);const path=url.pathname;
   if(path.endsWith('/v1/tickets')){
    counts.passwordLogins++;const form=new URLSearchParams(options.body);
    if(form.get('username')!=='fixture-student'||form.get('code')!=='8'||!form.get('password'))throw new Error('Invalid fixture login');
    expired=false;generation++;return Response.json({tgt:`TGT-fixture-${generation}`,ticket:`ST-fixture-${generation}`});
   }
   if(path.includes('/v1/tickets/')){
    if(expired){counts.expiredTicketRequests++;return new Response('Expired ticket fixture',{status:500});}
    return new Response('ST-fixture-jw');
   }
   if(path.endsWith('/login'))return new Response('<script src="/assets/js/app.fixture.js"></script>');
   if(path.endsWith('/kaptcha'))return Response.json({uid:'fixture-uid',content:'data:image/png;base64,aW1hZ2U=',timeout:300});
   if(path.endsWith('app.fixture.js'))return new Response('const params={modulus:"ffffffffffffffffffffffffffffffff",public_exponent:"010001",GATEWAY_KEY:"fixture-gateway"}');
   if(path==='/shiro-cas')return new Response('OK',{headers:{'Set-Cookie':`Authorization=fixture-cookie-${generation}; Path=/; Secure; HttpOnly`}});
   if(path==='/')return new Response('<script src="/assets/js/app.fixture.js"></script>');
   if(path==='/tryLoginUserInfo')return Response.json(expired?{meta:{success:false}}:{meta:{success:true},data:{userId:'fixture-student',tokenId:'fixture-identity',accessToken:null}});
   if(path.endsWith('/queryAWeekSchedule')){const payload=fixture('week-6');payload.data.zs=Number(url.searchParams.get('results'))||8;payload.data.weekcount=20;return Response.json(payload);}
   if(path==='/sso/lyiotlogin')return new Response('OK',{headers:{'Set-Cookie':'JSESSIONID=fixture-jw; Path=/; HttpOnly'}});
   if(path.endsWith('cxXsgrkb.html'))return Response.json(fixture('academic'));
   if(path.endsWith('cxRjc.html'))return Response.json(fixture('periods').map(p=>({xsdj:p.number,qssj:p.start,jssj:p.end})));
   throw new Error('Unexpected fixture request');
  }});
  await client.jar.setCookie('Authorization=expired-fixture; Path=/; Secure; HttpOnly','https://portal.gzist.edu.cn');
  client.user={userId:'fixture-student',accessToken:null,tokenId:'fixture-old'};client.tgt='TGT-expired-fixture';client.gatewayKey='fixture-gateway';
  store.secrets.portalSession=client.exportSession();
  const oldAt=new Date(now.getTime()-25*3600000).toISOString();
  store.state.status={term:'2026-2027-1',currentWeek:8,weekCount:20,semesterStart:'2026-08-31',lastSyncAt:oldAt,lastAttemptAt:oldAt};
  store.state.config.bark.enabled=true;store.save();
  const service=new TimetableService(store,{client,now:()=>now,barkTransport:async()=>{throw new Error('Unexpected Bark send in daily probe');}});
  await service.tick();await service.warming;
  const first={success:store.state.status.lastSyncAt===now.toISOString(),error:store.state.status.error||null,passwordLogins:counts.passwordLogins,cachedWeeks:service.cachedWeeks().length,pushAllowed:service.pushAllowed()};
  await service.tick();const unchangedWithinDay=counts.passwordLogins===first.passwordLogins;
  const persisted=new Store(dir);const sessionPersisted=Boolean(persisted.secrets.portalSession?.tgt?.startsWith('TGT-fixture-'));
  now=new Date(now.getTime()+25*3600000);expired=true;
  await service.tick();await service.warming;
  const second={success:store.state.status.lastSyncAt===now.toISOString(),error:store.state.status.error||null,passwordLogins:counts.passwordLogins};
  return {scenario:'daily tick; expired portal Cookie; TGT HTTP500; saved password and OCR',firstDay:first,secondDay:second,unchangedWithinDay,sessionPersisted,expiredTicketRequests:counts.expiredTicketRequests,realNetworkRequests:0};
 }finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)console.log(JSON.stringify(await probeAutoSync(resolve(process.argv[2]||'.'))));
