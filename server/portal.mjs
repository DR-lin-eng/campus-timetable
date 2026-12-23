import { CookieJar } from 'tough-cookie';
import { createHash, randomBytes } from 'node:crypto';
import { academicTerm, parseAcademic, parsePeriods } from './schedule.mjs';

const PORTAL = process.env.SCHOOL_PORTAL_URL || "https://portal.gzist.edu.cn";
const IDS = process.env.SCHOOL_IDS_URL || "https://ids.gzist.edu.cn";
// All four supplied captures use HTTP for the legacy academic system. Portal
// and identity authentication use HTTPS; passwords are only posted to IDS.
const JW = process.env.SCHOOL_ACADEMIC_URL || "http://jw.gzist.edu.cn";
const SERVICE = `${PORTAL}/shiro-cas`;
const ALLOWED_HOSTS = new Set([new URL(PORTAL).hostname, new URL(IDS).hostname, new URL(JW).hostname]);

export class CaptchaRequired extends Error {
  constructor(challenge) { super('请填写学校验证码后继续同步'); this.challenge = challenge; }
}

class CaptchaRejected extends Error {}
export class SchoolAccessDenied extends Error {}
class SchoolHttpError extends Error {
  constructor(status) { super(`学校服务返回 HTTP ${status}`); this.status = status; }
}
class SchoolSessionExpired extends Error {}
const temporaryFailure = (error) => /无法连接|HTTP 5\d\d|HTTP 429/.test(error.message);

function modPow(base, power, modulus) {
  let result = 1n;
  for (; power > 0n; power >>= 1n) { if (power & 1n) result = result * base % modulus; base = base * base % modulus; }
  return result;
}

// Matches the school's RSAUtils encryptedString: little-endian UTF-16 char codes,
// zero-filled chunks and raw modular exponentiation. It is not PKCS#1 padding.
export function encryptSchoolPassword(password, modulusHex, exponentHex) {
  const modulus = BigInt(`0x${modulusHex}`); const exponent = BigInt(`0x${exponentHex}`);
  const chunkSize = 2 * (Math.ceil(modulus.toString(16).length / 4) - 1);
  if (chunkSize < 2 || chunkSize > 1024 || password.length > 256) throw new Error('学校 RSA 参数无效');
  const chars = Array.from({ length: password.length }, (_, index) => password.charCodeAt(index));
  while (chars.length % chunkSize) chars.push(0);
  const blocks = [];
  for (let offset = 0; offset < chars.length; offset += chunkSize) {
    let message = 0n;
    for (let i = 0; i < chunkSize; i += 2) message += BigInt(chars[offset + i] + (chars[offset + i + 1] << 8)) << BigInt(i * 8);
    const hex = modPow(message, exponent, modulus).toString(16);
    blocks.push(hex.padStart(Math.ceil(hex.length / 4) * 4, '0'));
  }
  return blocks.join(' ');
}

function scriptUrls(html, base) {
  return [...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']?([^\s"'>]+)[^>]*>/gi)].map((m) => new URL(m[1].replace(/&amp;/g, '&'), base)).filter((u) => /\/assets\/js\/app[^/]*\.js$/.test(u.pathname));
}

export class SchoolClient {
  constructor({ session, transport = fetch, ocrUrl = process.env.OCR_URL, ocrTransport = fetch } = {}) {
    this.jar = session?.cookies ? CookieJar.deserializeSync(session.cookies) : new CookieJar();
    this.user = session?.user || null;
    this.gatewayKey = session?.gatewayKey || null;
    this.tgt = session?.tgt || null;
    this.sessionInfo = session?.info || {};
    this.transport = transport;
    this.challenge = null;
    this.ocrUrl = ocrUrl || '';
    this.ocrTransport = ocrTransport;
    this.loginParameters = null;
    this.captchaUid = '';
  }

  exportSession() { return { cookies: this.jar.serializeSync(), user: this.user, gatewayKey: this.gatewayKey, tgt: this.tgt, info: this.sessionInfo }; }

  fork() { return new SchoolClient({ transport: this.transport, ocrUrl: this.ocrUrl, ocrTransport: this.ocrTransport }); }

  async exchangeTicket(service) {
    if (!this.tgt) throw new Error('统一认证会话缺少互认票据');
    let response;
    try {
      response = await this.request(`${IDS}/lyuapServer/v1/tickets/${encodeURIComponent(this.tgt)}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', Origin: IDS, Referer: `${IDS}/lyuapServer/login` }, body: new URLSearchParams({ service, loginToken: 'loginToken' }).toString() });
    } catch (error) {
      // This CAS deployment returns HTTP 500 for an expired TGT. Treat only
      // that ticket-exchange response as an unusable session, so the caller
      // can perform one normal login. Other service failures stay failures.
      if (error instanceof SchoolHttpError && error.status === 500) {
        this.tgt = null;
        throw new SchoolSessionExpired('统一认证票据已过期，需要重新登录');
      }
      throw error;
    }
    const text = response.text.trim(); const ticket = text.split(';', 1)[0];
    let code = ticket;
    try { const result = JSON.parse(text); code = result?.data?.code || result?.code || ''; } catch { /* Older CAS versions return a plain ST or code. */ }
    if (code === 'NOAUTHORIZATION') throw new SchoolAccessDenied('学校返回 NOAUTHORIZATION：当前账号未获教务访问授权，请在学校门户确认教务应用可用后重新同步');
    if (code === 'NOREGISTER') throw new SchoolAccessDenied('学校未注册此互认服务，请核对门户教务入口');
    if (!/^ST-[A-Za-z0-9-]+$/.test(ticket)) throw new SchoolSessionExpired('统一认证票据已失效');
    return ticket;
  }

  async ensurePortal(username, password, answer) {
    if (!answer?.code) {
      try {
        if (!this.gatewayKey) {
          const home = await this.request(PORTAL);
          const script = await this.loadClientConstants(PORTAL, home.text);
          this.gatewayKey = /\bGATEWAY_KEY\s*:\s*["']([^"']+)["']/.exec(script)?.[1];
        }
        await this.refreshUser(); return;
      } catch (error) { if (temporaryFailure(error)) throw error; }
      if (this.tgt) {
        try { await this.finishLogin(await this.exchangeTicket(SERVICE)); return; }
        catch (error) { if (error instanceof SchoolAccessDenied || temporaryFailure(error)) throw error; }
      }
    }
    if (!username || !password) throw new Error('学校会话已过期，请在后台微信扫码登录，或保存校园密码');
    await this.login(username, password, answer);
  }

  async createQrLogin() {
    await this.request(`${IDS}/lyuapServer/login?service=${encodeURIComponent(SERVICE)}`);
    const result = await this.json(`${IDS}/lyuapServer/weChat/CreateQRcode`);
    if (typeof result.uuid !== 'string' || !result.uuid || result.uuid.length > 512 || typeof result.content !== 'string' || result.content.length > 1000000 || !/^data:image\/png;base64,[a-z\d+/=]+$/i.test(result.content)) throw new Error('学校未返回有效的微信登录二维码');
    return { state: result.uuid, image: result.content, expiresAt: Date.now() + 300000 };
  }

  async pollQrLogin(state, expectedUsername) {
    const result = await this.json(`${IDS}/lyuapServer/weChat/wx/CheckScan`, { method: 'POST', headers: { 'Content-Type': 'application/json;charset=UTF-8', Origin: IDS, Referer: `${IDS}/lyuapServer/login` }, body: JSON.stringify({ state }) });
    if (!result?.meta?.success) return { status: /过期|失效/.test(result?.meta?.message || '') ? 'expired' : 'waiting' };
    const data = result.data;
    if (!data || typeof data.userName !== 'string' || typeof data.passWord !== 'string' || !data.passWord || data.passWord.length > 4096) throw new Error('学校扫码确认结果无效，请刷新二维码');
    if (data.userName.trim() !== expectedUsername.trim()) throw new Error('扫码账号与已保存的校园账号不一致，请使用对应账号重新扫码');
    const response = await this.json(`${IDS}/lyuapServer/v1/tickets`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', Origin: IDS, Referer: `${IDS}/lyuapServer/login` }, body: new URLSearchParams({ username: data.userName, password: data.passWord, service: encodeURIComponent(SERVICE), loginType: '3', id: '', code: '' }).toString() });
    if (typeof response.ticket !== 'string' || !response.ticket || typeof response.tgt !== 'string' || !response.tgt) throw new Error('学校扫码认证未完成，可能需要在学校页面完成二次验证');
    this.tgt = response.tgt;
    await this.finishLogin(response.ticket);
    this.sessionInfo = { ...this.sessionInfo, loginMethod: 'wechat', authenticatedAt: new Date().toISOString() };
    return { status: 'authenticated' };
  }

  async request(input, options = {}, depth = 0) {
    const url = new URL(input);
    const allowedProtocol = url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === new URL(JW).hostname);
    if (!allowedProtocol || !ALLOWED_HOSTS.has(url.hostname)) throw new Error('学校互认登录跳转到未知地址，已停止');
    if (depth > 10) throw new Error('学校互认登录重定向过多');
    const headers = new Headers(options.headers);
    headers.set('User-Agent', 'Mozilla/5.0 CampusTimetable/1.0');
    const cookies = await this.jar.getCookieString(url.href);
    if (cookies) headers.set('Cookie', cookies);
    let response;
    try { response = await this.transport(url.href, { ...options, headers, redirect: 'manual', signal: AbortSignal.timeout(18000) }); }
    catch { throw new Error('无法连接学校服务，请稍后重试'); }
    for (const cookie of response.headers.getSetCookie()) await this.jar.setCookie(cookie, url.href);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new Error('学校登录跳转缺少目标地址');
      const next = new URL(location, url);
      const converted = response.status === 303 || ((response.status === 301 || response.status === 302) && options.method === 'POST');
      // Never forward portal identity headers across origins.
      return this.request(next.href, { method: converted ? 'GET' : options.method || 'GET', ...(converted ? {} : { body: options.body }), headers: next.origin === url.origin ? options.headers : undefined }, depth + 1);
    }
    const text = await response.text();
    if (!response.ok) throw new SchoolHttpError(response.status);
    if (text.length > 12000000) throw new Error('学校响应超过大小限制');
    return { text, url: url.href, status: response.status, headers: response.headers };
  }

  async json(url, options) {
    const { text } = await this.request(url, options);
    try { return JSON.parse(text); } catch { throw new Error('学校返回了登录页面，会话可能已失效'); }
  }

  async loadClientConstants(origin, html) {
    const urls = scriptUrls(html, origin);
    if (!urls.length) throw new Error('学校前端结构变化，未找到登录脚本');
    const { text } = await this.request(urls[0].href);
    return text;
  }

  async prepareLogin() {
    if (!this.loginParameters || this.loginParameters.expiresAt < Date.now()) {
      const page = await this.request(`${IDS}/lyuapServer/login?service=${encodeURIComponent(SERVICE)}`);
      const script = await this.loadClientConstants(IDS, page.text);
      const modulus = /\bmodulus\s*:\s*["']([a-f\d]+)["']/i.exec(script)?.[1];
      const exponent = /\bpublic_exponent\s*:\s*["']([a-f\d]+)["']/i.exec(script)?.[1];
      if (!modulus || !exponent) throw new Error('学校登录加密参数发生变化');
      this.loginParameters = { modulus, exponent, expiresAt: Date.now() + 3600000 };
    }
    const { modulus, exponent } = this.loginParameters;
    const captcha = await this.json(`${IDS}/lyuapServer/kaptcha?uid=${encodeURIComponent(this.captchaUid)}`);
    if (!captcha.uid || !/^data:image\/(?:png|jpeg|gif);base64,[a-z\d+/=]+$/i.test(captcha.content || '')) throw new Error('未能取得学校图形验证码');
    const id = randomBytes(16).toString('hex');
    this.captchaUid = captcha.uid;
    this.challenge = { id, uid: captcha.uid, image: captcha.content, modulus, exponent, expiresAt: Date.now() + Math.min(Number(captcha.timeout) || 300, 300) * 1000 };
    return { id, image: captcha.content };
  }

  async login(username, password, answer) {
    if (answer?.code) {
      if (!this.challenge || answer.id !== this.challenge.id || Date.now() >= this.challenge.expiresAt) throw new CaptchaRequired(await this.prepareLogin());
      try { return await this.submitLogin(username, password, answer.code); }
      catch (error) { if (error instanceof CaptchaRejected) throw new CaptchaRequired(await this.prepareLogin()); throw error; }
    }
    if (this.ocrUrl) {
      for (let attempt = 0; attempt < 3; attempt++) {
        await this.prepareLogin();
        let code;
        try { code = await this.recognizeCaptcha(this.challenge.image); }
        catch { continue; }
        try { return await this.submitLogin(username, password, code); }
        catch (error) { if (!(error instanceof CaptchaRejected)) throw error; }
      }
    }
    throw new CaptchaRequired(await this.prepareLogin());
  }

  async recognizeCaptcha(image) {
    const response = await this.ocrTransport(`${this.ocrUrl.replace(/\/$/, '')}/recognize`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image }), redirect: 'error', signal: AbortSignal.timeout(12000) });
    const result = await response.json();
    if (!response.ok || typeof result.code !== 'string' || !/^\d{1,4}$/.test(result.code)) throw new Error('验证码未识别');
    return result.code;
  }

  async submitLogin(username, password, code) {
    const challenge = this.challenge; this.challenge = null;
    const body = new URLSearchParams({ username: username.replace(/\s+/g, ''), password: encryptSchoolPassword(password.replace(/\s+/g, ''), challenge.modulus, challenge.exponent), service: encodeURIComponent(SERVICE), loginType: '', id: challenge.uid, code: code.trim() });
    const result = await this.json(`${IDS}/lyuapServer/v1/tickets`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', Origin: IDS, Referer: `${IDS}/lyuapServer/login` }, body: body.toString() });
    if (!result.ticket || typeof result.ticket !== 'string') {
      const code = result?.data?.code || result?.code;
      if (code === 'CODEFALSE') throw new CaptchaRejected('学校验证码错误，请重新获取');
      throw new Error('学校登录未成功，请检查账号、密码或是否需要二次验证');
    }
    if (typeof result.tgt === 'string' && result.tgt.length > 0) this.tgt = result.tgt;
    await this.finishLogin(result.ticket);
    this.sessionInfo = { ...this.sessionInfo, loginMethod: 'password', authenticatedAt: new Date().toISOString() };
  }

  async finishLogin(ticket) {
    await this.request(`${SERVICE}?ticket=${encodeURIComponent(ticket)}`);
    const home = await this.request(PORTAL);
    const script = await this.loadClientConstants(PORTAL, home.text);
    this.gatewayKey = /\bGATEWAY_KEY\s*:\s*["']([^"']+)["']/.exec(script)?.[1];
    if (!this.gatewayKey) throw new Error('未能取得门户请求签名参数');
    await this.refreshUser();
  }

  portalHeaders() {
    const stamp = String(Date.now());
    const headers = { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', Referer: `${PORTAL}/`, gatewayAppId: 'ly-upp' };
    if (this.gatewayKey) Object.assign(headers, { csrfTimestamp: stamp, csrfToken: createHash('md5').update(`timestamp=${stamp},key=${this.gatewayKey}`).digest('hex') });
    // The captured deployment authenticates with cookies. Its frontend sends the
    // literal "null" when accessToken is null, and "undefined" before user info.
    // tokenId is a different field and must not be substituted as an access token.
    if (this.user) Object.assign(headers, { Authorization: this.user.accessToken == null ? 'null' : this.user.accessToken, loginUserId: this.user.userId, loginUserName: this.user.userId, loginUserOrgId: this.user.orgId || '', loginUserDeptId: this.user.departmentId || '' });
    else headers.Authorization = 'undefined';
    return headers;
  }

  async refreshUser() {
    const result = await this.json(`${PORTAL}/tryLoginUserInfo`, { method: 'POST', headers: this.portalHeaders() });
    if (!result?.meta?.success || !result.data?.userId || !(result.data.accessToken || result.data.tokenId)) { this.user = null; throw new Error('门户会话已过期，请重新填写验证码登录'); }
    const { userId, orgId, departmentId, accessToken, tokenId } = result.data;
    this.user = { userId, orgId, departmentId, accessToken, tokenId };
    this.sessionInfo.validatedAt = new Date().toISOString();
  }

  async week(cardId, week = '', term = '') {
    const params = new URLSearchParams({ _t: String(Math.floor(Date.now() / 1000)), cardId, results: String(week), years: term });
    const result = await this.json(`${PORTAL}/api/uppcard/kbsz/queryAWeekSchedule?${params}`, { headers: this.portalHeaders() });
    if (!result?.meta?.success) throw new Error('门户课表查询失败或登录已过期');
    return result;
  }

  async academic(term, campusId, credentials = {}) {
    // Try the persisted JW cookie before consuming another CAS service ticket.
    let response;
    if ((await this.jar.getCookies(JW)).length) {
      try { response = await this.academicRows(term); }
      catch (error) { if (temporaryFailure(error)) throw error; }
    }
    if (!response) {
      const service = `${JW}/sso/lyiotlogin`;
      if (!this.tgt) {
        // The IDS browser session can also complete the portal's mutual login.
        await this.request(`${IDS}/lyuapServer/login?service=${encodeURIComponent(service)}`);
        try { response = await this.academicRows(term); } catch { /* Fall back to a fresh identity login below. */ }
      }
      if (!response) {
        let ticket;
        try { ticket = await this.exchangeTicket(service); }
        catch (error) {
          if (!credentials.username || !credentials.password || error instanceof SchoolAccessDenied || temporaryFailure(error)) throw error;
          await this.login(credentials.username, credentials.password);
          ticket = await this.exchangeTicket(service);
        }
        await this.request(`${service}?ticket=${encodeURIComponent(ticket)}`);
        response = await this.academicRows(term);
      }
    }
    const academic = parseAcademic(response, term);
    this.sessionInfo.jwValidatedAt = new Date().toISOString();
    let periods = null;
    try {
      const timeRows = await this.json(`${JW}/jwglxt/kbcx/xskbcx_cxRjc.html?gnmkdm=N2151`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams({ ...academicTerm(term), xqh_id: campusId }).toString() });
      periods = parsePeriods(timeRows);
    } catch { /* Keep the last confirmed bell times if only this auxiliary call fails. */ }
    return { academic, periods };
  }

  async academicRows(term) {
    const body = new URLSearchParams({ ...academicTerm(term), kzlx: 'ck', xsdm: '', kclbdm: '', kclxdm: '' });
    const response = await this.json(`${JW}/jwglxt/kbcx/xskbcx_cxXsgrkb.html?gnmkdm=N2151`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest', Referer: `${JW}/jwglxt/kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151&layout=default` }, body: body.toString() });
    parseAcademic(response, term);
    return response;
  }
}
