import test from 'node:test';
import assert from 'node:assert/strict';
import { SchoolClient, CaptchaRequired } from '../server/portal.mjs';

function clientWithCaptcha({ ocr, loginResult = 'success' } = {}) {
  let submitted = 0; let prepared = 0;
  const client = new SchoolClient({ ocrUrl: 'http://ocr:8000', ocrTransport: ocr || (async () => Response.json({ code: '8' })) });
  client.prepareLogin = async () => {
    prepared++;
    client.challenge = { id: 'fixture-id', uid: 'fixture-uid', modulus: 'ffffffffffffffffffffffffffffffff', exponent: '010001', image: 'data:image/png;base64,aW1hZ2U=', expiresAt: Date.now() + 300000 };
    return { id: client.challenge.id, image: client.challenge.image };
  };
  client.json = async (url, options) => {
    assert.match(url, /v1\/tickets$/); submitted++;
    const form = new URLSearchParams(options.body); assert.equal(form.get('code'), '8');
    if (loginResult === 'password') return { data: { code: 'PASSWORDERROR' } };
    if (loginResult === 'captcha' && submitted === 1) return { data: { code: 'CODEFALSE' } };
    return { ticket: 'fixture-ticket' };
  };
  client.request = async () => ({ text: 'fixture-home' });
  client.loadClientConstants = async () => 'const config={GATEWAY_KEY:"fixture-public-key"}';
  client.refreshUser = async () => { client.user = { userId: 'fixture-user' }; };
  return { client, counts: () => ({ submitted, prepared }) };
}

test('ddddocr 识别的算式结果自动用于登录，不要求人工验证码', async () => {
  const { client, counts } = clientWithCaptcha({ ocr: async (url, options) => {
    assert.equal(url, 'http://ocr:8000/recognize'); assert.ok(JSON.parse(options.body).image.startsWith('data:image/'));
    return Response.json({ code: '8' });
  } });
  await client.login('fixture-account', 'fixture-password');
  assert.equal(client.user.userId, 'fixture-user'); assert.deepEqual(counts(), { prepared: 1, submitted: 1 });
});

test('仅验证码错误才刷新重试；账号密码错误不反复提交', async () => {
  let context = clientWithCaptcha({ loginResult: 'captcha' });
  await context.client.login('fixture-account', 'fixture-password'); assert.equal(context.counts().submitted, 2);
  context = clientWithCaptcha({ loginResult: 'password' });
  await assert.rejects(context.client.login('fixture-account', 'fixture-password'), /学校登录未成功/);
  assert.equal(context.counts().submitted, 1);
});

test('OCR 不可用时有界尝试后保留人工验证码，不提交猜测结果', async () => {
  const { client, counts } = clientWithCaptcha({ ocr: async () => Response.json({ error: 'unavailable' }, { status: 503 }) });
  await assert.rejects(client.login('fixture-account', 'fixture-password'), CaptchaRequired);
  assert.deepEqual(counts(), { prepared: 4, submitted: 0 });
});
