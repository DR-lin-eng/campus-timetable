import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, publicEncrypt, constants, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { SchoolClient, CaptchaRequired, encryptSchoolPassword } from '../server/portal.mjs';

const academic = JSON.parse(readFileSync(new URL('../fixtures/academic.json', import.meta.url)));
const periods = JSON.parse(readFileSync(new URL('../fixtures/periods.json', import.meta.url)));
const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
const jwk = publicKey.export({ format: 'jwk' });
const modulus = Buffer.from(jwk.n, 'base64url').toString('hex');
const exponent = Buffer.from(jwk.e, 'base64url').toString('hex');

test('学校密码算法与 OpenSSL 独立无填充 RSA 结果一致', () => {
  const password = 'fixture-Password123';
  const message = Buffer.alloc(128); Buffer.from(password).reverse().copy(message, 128 - password.length);
  const expected = publicEncrypt({ key: publicKey, padding: constants.RSA_NO_PADDING }, message).toString('hex');
  assert.equal(encryptSchoolPassword(password, modulus, exponent), expected);
});

test('复现门户验证码、ticket、签名、教务互认和自修查询，Cookie 严格按主机隔离', async () => {
  const calls = [];
  const transport = async (input, options) => {
    const url = new URL(input); calls.push(`${options.method || 'GET'} ${url.hostname}${url.pathname}`);
    const cookie = options.headers.get('Cookie') || '';
    if (url.hostname === 'ids.gzist.edu.cn') {
      assert.equal(url.protocol, 'https:');
      assert.equal(cookie.includes('portal_fixture'), false);
      if (url.pathname.endsWith('/login')) return new Response('<script src=/assets/js/app.fixture.js></script>');
      if (url.pathname.endsWith('app.fixture.js')) return new Response(`const parameters={public_exponent:"${exponent}",modulus:"${modulus}"}`);
      if (url.pathname.endsWith('/kaptcha')) return Response.json({ uid: 'fixture-captcha', content: 'data:image/png;base64,aW1hZ2U=', timeout: 300 });
      if (url.pathname.endsWith('/v1/tickets')) {
        const body = new URLSearchParams(options.body);
        assert.equal(body.get('service'), encodeURIComponent('https://portal.gzist.edu.cn/shiro-cas'));
        assert.equal(body.get('username'), 'fixture-account');
        assert.equal(body.get('code'), '1234');
        assert.equal(body.get('password'), encryptSchoolPassword('fixture-pass', modulus, exponent));
        return Response.json({ tgt: 'TGT-fixture', ticket: 'fixture-ticket' });
      }
      if (/\/v1\/tickets\/TGT-fixture$/.test(url.pathname)) {
        const body = new URLSearchParams(options.body);
        assert.equal(body.get('service'), 'http://jw.gzist.edu.cn/sso/lyiotlogin');
        assert.equal(body.get('loginToken'), 'loginToken');
        return new Response('ST-fixture-jw-ticket');
      }
    }
    if (url.hostname === 'portal.gzist.edu.cn') {
      assert.equal(url.protocol, 'https:');
      assert.equal(cookie.includes('jw_fixture'), false);
      if (url.pathname === '/shiro-cas') return new Response(null, { status: 302, headers: { Location: '/', 'Set-Cookie': 'Authorization=portal_fixture; Path=/; Secure; HttpOnly' } });
      if (url.pathname === '/') return new Response('<script src="/assets/js/app.fixture.js"></script>');
      if (url.pathname.endsWith('app.fixture.js')) return new Response('const config={GATEWAY_KEY:"fixture-public-client-value"}');
      if (url.pathname === '/tryLoginUserInfo') {
        assert.match(cookie, /Authorization=portal_fixture/);
        assert.ok(['undefined', 'null'].includes(options.headers.get('Authorization')));
        assert.equal(options.headers.get('csrfToken'), createHash('md5').update(`timestamp=${options.headers.get('csrfTimestamp')},key=fixture-public-client-value`).digest('hex'));
        return Response.json({ meta: { success: true }, data: { userId: 'fixture-user', orgId: 'fixture-org', departmentId: 'fixture-dept', accessToken: null, tokenId: 'fixture-token-id' } });
      }
    }
    if (url.hostname === 'jw.gzist.edu.cn') {
      assert.equal(url.protocol, 'http:');
      assert.equal(cookie.includes('portal_fixture'), false);
      assert.equal(options.headers.has('Authorization'), false);
      if (url.pathname === '/sso/lyiotlogin') {
        assert.equal(url.searchParams.get('ticket'), 'ST-fixture-jw-ticket');
        return new Response(null, { status: 302, headers: { Location: '/jwglxt/xtgl/index_initMenu.html', 'Set-Cookie': 'JSESSIONID=jw_fixture; Path=/; HttpOnly' } });
      }
      assert.match(cookie, /JSESSIONID=jw_fixture/);
      if (url.pathname.endsWith('index_initMenu.html')) return new Response('Academic home');
      assert.equal(url.searchParams.get('gnmkdm'), 'N2151');
      const body = new URLSearchParams(options.body); assert.equal(body.get('xnm'), '2026'); assert.equal(body.get('xqm'), '3');
      if (url.pathname.endsWith('cxXsgrkb.html')) return Response.json(academic);
      if (url.pathname.endsWith('cxRjc.html')) return Response.json(periods.map((p) => ({ xsdj: p.number, qssj: p.start, jssj: p.end })));
    }
    throw new Error('Unexpected mock request');
  };
  const client = new SchoolClient({ transport });
  let challenge;
  try { await client.login('fixture-account', 'fixture-pass'); } catch (error) { assert.ok(error instanceof CaptchaRequired); challenge = error.challenge; }
  assert.ok(challenge?.id);
  await client.login('fixture-account', 'fixture-pass', { id: challenge.id, code: '1234' });
  assert.equal(client.portalHeaders().Authorization, 'null');
  const result = await client.academic('2026-2027-1', '1');
  assert.equal(result.academic.names.length, 4); assert.equal(result.periods[2].start, '10:20');
  assert.ok(calls.includes('GET jw.gzist.edu.cn/sso/lyiotlogin'));
  const resumed = new SchoolClient({ session: client.exportSession(), transport });
  await resumed.refreshUser(); assert.equal(resumed.user.userId, 'fixture-user');
});

test('拒绝未知互认主机，不将票据或 Cookie 转发到外部地址', async () => {
  const client = new SchoolClient({ transport: async () => new Response(null, { status: 302, headers: { Location: 'https://untrusted.example/login' } }) });
  await assert.rejects(client.request('https://jw.gzist.edu.cn/sso/lyiotlogin'), /未知地址/);
});

test('只允许教务旧系统使用 HTTP，门户和身份认证不能降级', async () => {
  const client = new SchoolClient({ transport: async () => new Response('academic page') });
  assert.equal((await client.request('http://jw.gzist.edu.cn/sso/lyiotlogin')).text, 'academic page');
  await assert.rejects(client.request('http://portal.gzist.edu.cn/'), /未知地址/);
  await assert.rejects(client.request('http://ids.gzist.edu.cn/lyuapServer/login'), /未知地址/);
  await assert.rejects(client.request('http://untrusted.example/'), /未知地址/);
});
