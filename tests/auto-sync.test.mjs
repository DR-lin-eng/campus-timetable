import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {SchoolClient} from '../server/portal.mjs';
import {probeAutoSync} from '../scripts/probe-auto-sync.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
test('每天的 tick 遇到过期 Cookie 和 TGT HTTP500 自动识别验证码重新登录；连续两天缓存成功且日内不重复',async()=>{
 const result=await probeAutoSync(root);
 assert.deepEqual(result.firstDay,{success:true,error:null,passwordLogins:1,cachedWeeks:20,pushAllowed:true});
 assert.deepEqual(result.secondDay,{success:true,error:null,passwordLogins:2});
 assert.equal(result.unchangedWithinDay,true);assert.equal(result.sessionPersisted,true);assert.equal(result.expiredTicketRequests,2);
});

function expiredClient(transport){
 const client=new SchoolClient({transport});client.tgt='TGT-fixture-expired';client.gatewayKey='fixture-gateway';
 return client;
}

test('仅旧票据换票的 HTTP500 允许续登，门户 HTTP500、换票503/429和连接失败不提交密码',async()=>{
 for(const failure of ['portal500','ticket503','ticket429','timeout','denied']){
  let logins=0;
  const client=expiredClient(async(input)=>{
   const path=new URL(input).pathname;
   if(path==='/tryLoginUserInfo')return failure==='portal500'?new Response(null,{status:500}):Response.json({meta:{success:false}});
   if(path.includes('/v1/tickets/')){
    if(failure==='timeout')throw new Error('fixture timeout');
    if(failure==='denied')return Response.json({meta:{success:true},data:{code:'NOAUTHORIZATION'}});
    return new Response(null,{status:failure==='ticket503'?503:429});
   }
   throw new Error('Unexpected request');
  });
  client.login=async()=>{logins++;};
  await assert.rejects(client.ensurePortal('fixture-student','fixture-password'));
  assert.equal(logins,0,failure);
 }
});

test('教务 Cookie 与 TGT 过期时只续登一次，保存密码错误立即失败',async()=>{
 let logins=0;let ticketRequests=0;
 const client=expiredClient(async(input)=>{
  const path=new URL(input).pathname;
  if(path.endsWith('cxXsgrkb.html'))return new Response(null,{status:401});
  if(path.includes('/v1/tickets/')){ticketRequests++;return new Response(null,{status:500});}
  throw new Error('Unexpected request');
 });
 await client.jar.setCookie('JSESSIONID=fixture-expired; Path=/','http://jw.gzist.edu.cn');
 client.login=async()=>{logins++;throw new Error('学校登录未成功，请检查账号、密码或是否需要二次验证');};
 await assert.rejects(client.academic('2026-2027-1','1',{username:'fixture-student',password:'fixture-password'}),/学校登录未成功/);
 assert.equal(logins,1);assert.equal(ticketRequests,1);
});

test('仅扫码账号无密码时，旧票据过期明确要求重新扫码；有效 Cookie 优先复用',async()=>{
 let logins=0;const client=expiredClient(async()=>Response.json({meta:{success:false}}));
 client.exchangeTicket=async()=>{throw new Error('统一认证票据已失效');};client.login=async()=>{logins++;};
 await assert.rejects(client.ensurePortal('fixture-student'),/扫码登录/);assert.equal(logins,0);
 const valid=new SchoolClient({transport:async(input)=>{
  assert.equal(new URL(input).pathname,'/tryLoginUserInfo');return Response.json({meta:{success:true},data:{userId:'fixture-student',tokenId:'fixture-token'}});
 }});valid.gatewayKey='fixture-gateway';await valid.ensurePortal('fixture-student','fixture-password');
 assert.equal(valid.user.userId,'fixture-student');
});
