import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDown, ArrowLeft, ArrowRight, Bell, BellOff, BookOpen, CalendarDays, Check, CheckCheck, ChevronLeft, ChevronRight, Clock3, ExternalLink, GraduationCap, LayoutDashboard, Leaf, LoaderCircle, LogOut, MapPin, Maximize2, Minimize2, Moon, QrCode, RefreshCw, Settings2, ShieldCheck, Sun, UserRound, X } from 'lucide-react';
import './styles.css';

const DAYS = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];
const CN_DAYS = ['一', '二', '三', '四', '五', '六', '日'];
const cx = (...classes) => classes.filter(Boolean).join(' ');
const fmtDate = (date) => date ? date.slice(5).replace('-', '.') : '—';
const periodLabel = (course) => course.startPeriod === course.endPeriod ? `第 ${course.startPeriod} 节` : `第 ${course.startPeriod}–${course.endPeriod} 节`;
const localDate = (date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

async function api(path, options = {}) {
  const response = await fetch(path, { credentials: 'same-origin', ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  let data;
  try { data = await response.json(); } catch { throw new Error('服务暂时不可用，请稍后重试'); }
  if (!response.ok) { const error = new Error(data.error || '操作未成功'); error.status = response.status; error.challenge = data.challenge; throw error; }
  return data;
}

function Brand({ compact = false }) {
  return <a href="/" className="brand" aria-label="课间首页"><span className="brand-mark"><span /><span /><span /></span>{!compact && <span>课间<span className="brand-en">KEJIAN</span></span>}</a>;
}

function IconButton({ children, label, className, ...props }) {
  return <button className={cx('icon-button', className)} title={label} aria-label={label} {...props}>{children}</button>;
}

function useClock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(timer); }, []);
  return now;
}

function Clock({ now }) {
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  return <div className="live-clock"><span>{time}<span className="clock-dot">.</span></span><small>{new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric', weekday: 'long' }).format(now)}</small></div>;
}

function PublicPage() {
  const params = new URLSearchParams(window.location.search);
  const demo = params.get('demo') === '1';
  const [week, setWeek] = useState(params.get('week') ? Number(params.get('week')) : undefined);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [view, setView] = useState('week');
  const [rangeLength, setRangeLength] = useState(4);
  const [range, setRange] = useState(null);
  const [rangeError, setRangeError] = useState('');
  const [rangeLoading, setRangeLoading] = useState(false);
  const [selected, setSelected] = useState(null);
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement));
  const [dark, setDark] = useState(localStorage.getItem('kejian-theme') === 'dark');
  const now = useClock();
  const today = localDate(now);
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; localStorage.setItem('kejian-theme', dark ? 'dark' : 'light'); }, [dark]);
  useEffect(() => {
    const change = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', change); return () => document.removeEventListener('fullscreenchange', change);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let first = true;
    async function load() {
      if (first) setLoading(true);
      try {
        const query = new URLSearchParams({ ...(demo ? { demo: '1' } : {}), ...(week ? { week: String(week) } : {}) });
        const result = await api(`/api/public/schedule?${query}`, { signal: controller.signal });
        setData(result); setError('');
      } catch (err) { if (err.name !== 'AbortError') setError(err.message); }
      finally { if (!controller.signal.aborted) setLoading(false); first = false; }
    }
    load(); const timer = setInterval(load, 60000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [week, demo, refresh]);
  useEffect(() => {
    if (view !== 'multi' || !data?.term) return;
    const controller = new AbortController(); setRange(null); setRangeError(''); setRangeLoading(true);
    const start = rangeLength === 60 ? (demo ? 6 : 1) : data.week;
    const query = new URLSearchParams({ week: String(start), count: String(rangeLength), ...(demo ? { demo: '1' } : {}) });
    api(`/api/public/schedule/range?${query}`, { signal: controller.signal }).then(setRange).catch(err => { if (err.name !== 'AbortError') setRangeError(err.message); }).finally(() => { if (!controller.signal.aborted) setRangeLoading(false); });
    return () => controller.abort();
  }, [view, rangeLength, data?.week, data?.term, data?.updatedAt, demo, refresh]);
  const courses = data?.courses || [];
  const upcoming = courses.filter((course) => !course.selfStudy && Date.parse(course.endsAt) > now.getTime()).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
  const activeCount = courses.filter((course) => !course.selfStudy).length;
  const selfCount = courses.length - activeCount;
  const fullToggle = async () => { try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); } catch { setError('当前浏览器不支持全屏，可使用浏览器全屏快捷键'); } };
  const move = (next) => {
    setWeek(next); const url = new URL(window.location.href); if (next) url.searchParams.set('week', String(next)); else url.searchParams.delete('week'); window.history.replaceState({}, '', url);
  };
  const ready = Boolean(data?.courses);
  const weeks = data?.availableWeeks || Array.from({ length: data?.weekCount || 20 }, (_, i) => i + 1);
  return <div className={cx('app-shell', fullscreen && 'is-fullscreen')}>
    <aside className="rail"><Brand compact /><div className="rail-links"><a className="rail-item active" href={demo ? '/?demo=1' : '/'} title="课表总览" aria-label="课表总览"><LayoutDashboard size={21} /></a><a className="rail-item" href="#self-study" title="自修课程" aria-label="自修课程"><BookOpen size={21} /></a><a className="rail-item" href="/admin#push" title="推送设置" aria-label="推送设置"><Bell size={21} /></a></div><a className="rail-item rail-bottom" href="/admin" title="后台设置" aria-label="后台设置"><Settings2 size={21} /></a><span className="rail-vertical">MAKE ROOM FOR LEARNING</span></aside>
    <div className="workspace">
      <header className="topbar"><div className="breadcrumb"><span>我的校园</span><ChevronRight size={14} /><strong>课表总览</strong></div><div className="topbar-actions"><span className="public-tag"><span />公开课表</span><IconButton label={dark ? '切换浅色模式' : '切换深色模式'} onClick={() => setDark(!dark)}>{dark ? <Sun size={19} /> : <Moon size={19} />}</IconButton><IconButton label={fullscreen ? '退出全屏' : '全屏大屏'} onClick={fullToggle}>{fullscreen ? <Minimize2 size={19} /> : <Maximize2 size={19} />}</IconButton><a className="admin-link" href="/admin"><Settings2 size={16} />后台管理</a></div></header>
      <main>
        <section className="page-heading"><div><div className="eyebrow"><span className="tiny-line" />A LITTLE MORE ORGANIZED</div><h1>{data?.display?.title || '我的课表'}<span className="heading-dot">.</span></h1><p>{data?.display?.subtitle || '示例高校 · 每一节，都心中有数'}</p></div><Clock now={now} /></section>
        {demo && <div className="notice demo-notice"><GraduationCap size={17} /><span>正在查看抓包示例 · 2026–2027 学年第一学期，示例不会发送推送。</span><a href="/">返回实时课表<ArrowRight size={14} /></a></div>}
        {error && <div className="notice error-notice" role="alert"><span>{error}{ready ? ' · 当前保留上次显示的课表。' : ''}</span><button onClick={() => setRefresh((n) => n + 1)}>重试</button></div>}
        {loading && !ready ? <div className="loading-state"><LoaderCircle className="spin" size={25} /><p>正在整理课表…</p></div> : !ready ? <section className="onboarding"><div className="onboarding-icon"><CalendarDays size={38} /></div><span className="eyebrow">YOUR WEEK, AT A GLANCE</span><h2>把一周，安排明白。</h2><p>{data?.reason || (data?.configured ? '校园账号已配置，等待管理员完成登录与首次同步。' : '在后台连接校园账号，即可在这里公开查看每一节课。')}<br />上课地点、自修标记和课前提醒，都替你记好。</p><div><a className="button primary" href="/admin">连接我的课表<ArrowRight size={17} /></a><a className="button secondary" href="/?demo=1">先看看课表示例</a></div><div className="onboarding-features"><span><ShieldCheck size={16} />账号在后台配置</span><span><Bell size={16} />Bark 课前提醒</span><span><Leaf size={16} />自修课程免打扰</span></div></section> : <>
          <section className="overview"><div className="overview-greeting"><div className="round-icon"><CalendarDays size={23} /></div><div><span className="small-label">把时间留给重要的事</span><h2>{data.week === data.currentWeek ? '新的一周，从容一点。' : `看看第 ${data.week} 周的安排。`}</h2><div className="overview-term">{data.term.replace(/-(\d)$/, ' · 第 $1 学期')}<span />第 {data.week} 教学周</div></div><span className="decorative-sun" aria-hidden="true">✳</span></div><div className="stat"><span>本周课程</span><strong>{String(courses.length).padStart(2, '0')}<small>次</small></strong><span className="stat-foot">{activeCount} 次到课 · {selfCount} 次自修</span></div><div className="stat"><span>自修课程</span><strong>{String(data.selfStudyNames.length).padStart(2, '0')}<small>门</small></strong><span className="stat-foot"><Leaf size={12} />留在课表，免于打扰</span></div></section>
          {!demo && <div className="calendar-note"><CalendarDays size={14} /><span>第 1 周从 {data.semesterStart} 开始 · 已缓存 {data.cachedWeeks?.length || 0}/{data.weekCount} 周 · 当前第 {data.currentWeek} 周，按北京时间自动推算{data.calendarPhase === 'after' ? ' · 本学期已结束' : data.calendarPhase === 'before' ? ' · 本学期尚未开始' : ''}</span></div>}
          <section className="schedule-section" aria-label="周课表"><div className="section-toolbar"><div className="section-title"><span className="section-dot" /><h2>一周安排</h2><span className="sub-label">WEEKLY SCHEDULE</span></div><div className="schedule-tools"><div className="view-toggle"><button className={view === 'week' ? 'selected' : ''} onClick={() => setView('week')}>周视图</button><button className={view === 'list' ? 'selected' : ''} onClick={() => setView('list')}>列表</button><button className={view === 'multi' ? 'selected' : ''} onClick={() => setView('multi')}>多周</button></div><div className="week-picker"><IconButton label="上一周" disabled={loading || weeks.indexOf(data.week) <= 0} onClick={() => move(weeks[weeks.indexOf(data.week) - 1])}><ChevronLeft size={17} /></IconButton><select aria-label="选择教学周" value={data.week} onChange={(e) => move(Number(e.target.value))}>{weeks.map((value) => <option key={value} value={value}>第 {value} 周</option>)}</select><IconButton label="下一周" disabled={loading || weeks.indexOf(data.week) >= weeks.length - 1} onClick={() => move(weeks[weeks.indexOf(data.week) + 1])}><ChevronRight size={17} /></IconButton></div><button className="text-button current-week" onClick={() => move(undefined)}>回到本周</button><IconButton label="刷新课表" onClick={() => setRefresh((n) => n + 1)} disabled={loading}><RefreshCw size={16} className={loading ? 'spin' : ''} /></IconButton></div></div>
            {view === 'multi' && <div className="range-toolbar"><span>连续查看，提前安排。</span><label>显示范围<select aria-label="连续周数" value={rangeLength} onChange={e => setRangeLength(Number(e.target.value))}><option value={4}>连续 4 周</option><option value={8}>连续 8 周</option><option value={60}>整个学期</option></select></label></div>}
            {view === 'week' ? <Timetable data={data} today={today} onSelect={setSelected} now={now} /> : view === 'list' ? <CourseList data={data} today={today} onSelect={setSelected} /> : rangeLoading ? <div className="loading-state"><LoaderCircle className="spin" /><p>正在读取多周缓存…</p></div> : rangeError ? <div className="notice error-notice" role="alert">{rangeError}<button onClick={() => setRefresh(n => n + 1)}>重试</button></div> : <MultiWeek data={range} today={today} onSelect={setSelected} />}
            <div className="table-footer"><div className="legend"><span><i className="legend-normal" />到课课程</span><span><i className="legend-study" />自修 · 不推送</span><span><i className="legend-today" />今天</span></div><span className="table-hint">点击课程，查看完整信息<ArrowDown size={13} /></span></div>
          </section>
          <div className="bottom-grid"><section className="self-study-panel" id="self-study"><div className="panel-title"><div><Leaf size={19} /><h2>自修，也是一种节奏</h2></div><span className={cx('subtle-tag', !data.selfStudyVerified && 'warning')}>{data.selfStudyVerified ? '已核对教务标记' : '等待教务确认'}</span></div><p>自修课程照常展示，Bark 上课提醒会自动跳过这些课程名称。</p><div className="self-study-chips">{data.selfStudyNames.length ? data.selfStudyNames.map(({ name }) => <span key={name}><Check size={13} />{name}</span>) : <span className="muted">{data.selfStudyVerified ? '本学期暂无标记为自修的课程' : '教务同步后将在这里展示自修课程名称'}</span>}</div></section><section className="next-panel"><div className="panel-title"><div><Clock3 size={18} /><h2>下一节到课课程</h2></div><ArrowRight size={17} /></div>{upcoming ? <><h3>{upcoming.name}</h3><p><span>{fmtDate(upcoming.date)} · {upcoming.startTime}</span><span><MapPin size={14} />{upcoming.location}</span></p></> : <><h3>把空闲时间，还给自己。</h3><p>{demo ? '示例课表中的课程已结束' : '所选周暂无待上的到课课程'}<Leaf size={15} /></p></>}</section></div>
          <footer className="page-footer"><span><span className={cx('status-dot', data.stale && 'stale')} />{data.stale ? '正在显示缓存课表' : demo ? '抓包数据示例' : '课表已同步'}<i />{data.updatedAt ? new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(data.updatedAt)) : ''}<i />{demo ? '示例不推送' : data.pushEnabled ? `课前 ${data.pushMinutes} 分钟提醒` : '自动提醒未启用或等待核验'}</span><span>好好上课，也好好生活 <Leaf size={13} /></span></footer>
        </>}
      </main>
    </div>
    {selected && <CourseModal course={selected} data={data} onClose={() => setSelected(null)} />}
  </div>;
}

const palette = (name) => { let sum = 0; for (const c of name) sum += c.codePointAt(0); return ['sage', 'lavender', 'sand', 'blue'][sum % 4]; };

function Timetable({ data, today, onSelect, now }) {
  const month = data.days[0]?.date ? new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', month: 'short' }).format(new Date(`${data.days[0].date}T12:00:00+08:00`)).toUpperCase() : 'WEEK';
  return <div className="table-scroll"><div className="timetable" style={{ '--rows': 12 }} role="table" aria-label={`第 ${data.week} 周课表`}><div className="grid-corner" role="columnheader"><span>{month}</span><small>{data.days[0]?.date?.slice(0, 4)}</small></div>{data.days.map((day) => <div key={day.weekday} className={cx('day-header', day.date === today && 'is-today', day.weekday > 5 && 'weekend')} role="columnheader"><span>{DAYS[day.weekday - 1]}</span><strong>{fmtDate(day.date)}{day.date === today && <i />}</strong></div>)}
    {data.periods.map((period) => <React.Fragment key={period.number}><div className={cx('period-label', [5, 9].includes(period.number) && 'session-start')} style={{ gridColumn: 1, gridRow: period.number + 1 }} role="rowheader"><strong>{String(period.number).padStart(2, '0')}</strong><span>{period.start}</span><span>{period.end}</span></div>{data.days.map((day) => <div key={day.weekday} className={cx('grid-cell', day.date === today && 'today-cell', [5, 9].includes(period.number) && 'session-start', day.weekday > 5 && 'weekend')} style={{ gridColumn: day.weekday + 1, gridRow: period.number + 1 }} />)}</React.Fragment>)}
    {data.courses.map((course) => { const active = Date.parse(course.startsAt) <= now.getTime() && Date.parse(course.endsAt) > now.getTime(); return <button key={course.id} className={cx('course-card', palette(course.name), course.selfStudy && 'self-study', active && 'in-progress')} style={{ gridColumn: course.weekday + 1, gridRow: `${course.startPeriod + 1} / span ${course.endPeriod - course.startPeriod + 1}` }} onClick={() => onSelect(course)} aria-label={`${course.name}，${DAYS[course.weekday - 1]}，${periodLabel(course)}，${course.location}${course.selfStudy ? '，自修不推送' : ''}`}><div className="course-card-top"><span>{course.startTime}–{course.endTime}</span>{course.selfStudy && <span className="self-badge">自修</span>}</div><h3>{course.name}</h3><div className="course-card-bottom"><span><MapPin size={12} />{course.location || '待安排'}</span>{course.teacher && <span className="teacher"><UserRound size={11} />{course.teacher}</span>}</div>{active && <span className="in-progress-label">进行中</span>}</button>; })}
    {data.courses.length === 0 && <div className="week-empty"><Leaf size={26} /><span>这一周没有课程安排</span></div>}
  </div></div>;
}

function CourseList({ data, today, onSelect }) {
  return <div className="course-list">{data.days.map((day) => { const courses = data.courses.filter((course) => course.weekday === day.weekday); return <section key={day.weekday} className={cx('list-day', day.date === today && 'today-list')}><div className="list-day-label"><strong>周{CN_DAYS[day.weekday - 1]}</strong><span>{fmtDate(day.date)}</span>{day.date === today && <span className="subtle-tag">今天</span>}</div><div className="list-day-courses">{courses.length ? courses.map((course) => <button className={cx('list-course', course.selfStudy && 'self-study')} key={course.id} onClick={() => onSelect(course)}><span className="list-course-time">{course.startTime}<small>{course.endTime}</small></span><div><h3>{course.name}{course.selfStudy && <span className="self-badge">自修</span>}</h3><span>{periodLabel(course)}<i />{course.teacher}</span></div><span className="list-location"><MapPin size={14} />{course.location}</span><ChevronRight size={16} /></button>) : <p className="no-course">没有课程，留一点空白。</p>}</div></section>; })}</div>;
}

function MultiWeek({ data, today, onSelect }) {
  if (!data) return null;
  const weeks = Array.from({ length: Math.max(0, data.endWeek - data.startWeek + 1) }, (_, i) => data.startWeek + i);
  return <div className="multiweek-list">{weeks.map(week => {
    const schedule = data.weeks.find(item => item.week === week);
    return <section className="multiweek-section" key={week} aria-label={`第 ${week} 周安排`}><div className="multiweek-heading"><h3>第 {week} 周{week === data.currentWeek && <span className="subtle-tag">本周</span>}</h3><span>{schedule ? `${fmtDate(schedule.days[0].date)} — ${fmtDate(schedule.days[6].date)} · ${schedule.courses.length} 次课程` : '等待缓存'}</span></div>{schedule ? schedule.courses.length ? <CourseList data={schedule} today={today} onSelect={onSelect} /> : <p className="no-course">这一周没有课程安排。</p> : <p className="no-course">此周尚未缓存，管理员同步后会自动补齐。</p>}</section>;
  })}</div>;
}

function Modal({ children, onClose, label }) {
  const closeRef = useRef(null);
  const closeAction = useRef(onClose);
  closeAction.current = onClose;
  useEffect(() => {
    const previous = document.activeElement; closeRef.current?.focus();
    const handle = (event) => {
      if (event.key === 'Escape') closeAction.current();
      if (event.key === 'Tab') {
        const nodes = closeRef.current?.closest('[role="dialog"]')?.querySelectorAll('button, a, input, select, [tabindex="0"]');
        if (!nodes?.length) return;
        const first = nodes[0], last = nodes[nodes.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', handle); return () => { document.removeEventListener('keydown', handle); previous?.focus(); };
  }, []);
  return <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}><section className="modal" role="dialog" aria-modal="true" aria-label={label}><button ref={closeRef} className="icon-button modal-close" aria-label="关闭" onClick={onClose}><X size={20} /></button>{children}</section></div>;
}

function CourseModal({ course, data, onClose }) {
  return <Modal onClose={onClose} label="课程详情"><span className="eyebrow">COURSE DETAILS</span><h2>{course.name}</h2><div className="modal-course-badges"><span className="subtle-tag">第 {course.week} 周</span><span className="subtle-tag">{DAYS[course.weekday - 1]}</span>{course.selfStudy && <span className="self-badge">自修 · 不推送</span>}</div><dl className="course-details"><div><dt><Clock3 size={17} />节次与时间</dt><dd>{periodLabel(course)}<small>{course.startTime}–{course.endTime}</small></dd></div><div><dt><MapPin size={17} />上课地点</dt><dd>{course.location || '未安排'}</dd></div>{course.teacher && <div><dt><UserRound size={17} />任课老师</dt><dd>{course.teacher}</dd></div>}{course.className && <div><dt><GraduationCap size={17} />班级名称</dt><dd>{course.className}</dd></div>}<div><dt><CalendarDays size={17} />上课日期</dt><dd>{course.date || '未提供日期'}</dd></div></dl><div className="course-reminder-note">{course.selfStudy ? <><Leaf size={17} /><span>教务标记为自修，保留展示，不发送上课提醒。</span></> : <><Bell size={17} /><span>{data.pushEnabled ? `将于课前 ${data.pushMinutes} 分钟通过 Bark 提醒。` : data.demo ? '这是抓包示例，不会发送提醒。' : 'Bark 提醒需在后台启用并完成教务核验。'}</span></>}</div></Modal>;
}

function Field({ label, hint, children }) {
  const control = React.isValidElement(children) && ['input', 'textarea', 'select'].includes(children.type) ? React.cloneElement(children, { 'aria-label': label }) : children;
  return <label className="field"><span>{label}</span>{control}{hint && <small>{hint}</small>}</label>;
}
function Toggle({ checked, onChange, label, hint, disabled }) { return <label className="toggle-field"><span><strong>{label}</strong>{hint && <small>{hint}</small>}</span><input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><span className="switch" /></label>; }

function AdminPage() {
  const [csrf, setCsrf] = useState('');
  const [password, setPassword] = useState('');
  const [detail, setDetail] = useState(null);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState('');
  const [qr, setQr] = useState(null);
  const qrNow = useClock();
  const [tab, setTab] = useState(window.location.hash === '#push' ? 'push' : 'account');
  const loggedIn = Boolean(csrf);
  const headers = { 'X-CSRF-Token': csrf };
  const fill = (result) => {
    setDetail(result); setDraft({ ...result.config, username: result.username, password: '', barkKey: '', manualText: result.config.selfStudy.manualNames.join('\n') });
  };
  useEffect(() => {
    let ignore = false;
    (async () => { try { const session = await api('/api/admin/session'); const config = await api('/api/admin/config'); if (!ignore) { setCsrf(session.csrf); fill(config); } } catch { /* The login form is the expected initial state. */ } })();
    return () => { ignore = true; };
  }, []);
  const work = async (name, fn) => {
    setBusy(name); setError(''); setMessage('');
    try { await fn(); } catch (err) { setError(err.message); if (err.status === 401) setCsrf(''); } finally { setBusy(''); }
  };
  useEffect(() => {
    if (!qr?.id || !csrf) return;
    let stopped = false; let timer;
    const poll = async () => {
      if (Date.now() >= Date.parse(qr.expiresAt)) { setQr(old => old?.id === qr.id ? { ...old, status: 'expired' } : old); return; }
      try {
        const result = await api(`/api/admin/school/qr/${qr.id}/poll`, { method: 'POST', headers: { 'X-CSRF-Token': csrf }, body: '{}' });
        if (stopped) return;
        setQr(old => old?.id === qr.id ? { ...old, status: result.status } : old);
        if (result.status === 'authenticated') { setMessage('微信扫码登录成功，学校会话已加密保存'); setDetail(await api('/api/admin/config')); return; }
        if (result.status !== 'waiting') return;
        timer = setTimeout(poll, 2000);
      } catch (err) { if (!stopped) { setQr(old => old?.id === qr.id ? { ...old, status: 'failed', error: err.message } : old); if (err.status === 401) setCsrf(''); } }
    };
    timer = setTimeout(poll, 1500);
    return () => { stopped = true; clearTimeout(timer); api(`/api/admin/school/qr/${qr.id}`, { method: 'DELETE', headers: { 'X-CSRF-Token': csrf } }).catch(() => {}); };
  }, [qr?.id, csrf]);
  useEffect(() => {
    if (!csrf || (!detail?.runtime?.syncing && !detail?.status?.cacheProgress?.running)) return;
    const timer = setInterval(() => api('/api/admin/config').then(setDetail).catch(() => {}), 3000);
    return () => clearInterval(timer);
  }, [csrf, detail?.runtime?.syncing, detail?.status?.cacheProgress?.running]);
  const closeQr = () => setQr(null);
  const startQr = async () => { setQr(null); await save(); const result = await api('/api/admin/school/qr', { method: 'POST', headers, body: '{}' }); setQr(result); };
  const patch = (section, key, value) => setDraft((old) => ({ ...old, [section]: { ...old[section], [key]: value } }));
  const login = (e) => { e.preventDefault(); work('login', async () => { const session = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ password }) }); setCsrf(session.csrf); setPassword(''); fill(await api('/api/admin/config')); }); };
  const save = async () => {
    const { manualText, ...payload } = draft;
    payload.selfStudy = { manualNames: manualText.split('\n').map((line) => line.trim()).filter(Boolean) };
    const result = await api('/api/admin/config', { method: 'PUT', headers, body: JSON.stringify(payload) }); fill(result); setMessage('配置已保存');
  };
  const sync = async (answer) => {
    try { const result = await api('/api/admin/sync', { method: 'POST', headers, body: JSON.stringify(answer ? { answer } : {}) }); fill(result); setChallenge(null); setCode(''); setMessage('门户课表已更新；教务核验结果见下方状态'); }
    catch (err) { if (err.challenge) { setChallenge(err.challenge); setCode(''); } else throw err; }
  };
  return <div className="admin-page"><header className="admin-header"><Brand /><a href="/" className="text-button"><ArrowLeft size={15} />返回公开课表</a>{loggedIn && <button className="text-button" onClick={() => work('logout', async () => { await api('/api/admin/logout', { method: 'POST', headers }); setQr(null); setCsrf(''); setDetail(null); })}><LogOut size={15} />退出登录</button>}</header>{!loggedIn ? <main className="login-wrap"><div className="login-card"><div className="login-icon"><ShieldCheck size={27} /></div><span className="eyebrow">A QUIET CORNER FOR SETTINGS</span><h1>课表，由你安排。</h1><p>登录后台，连接校园账号与课前提醒。</p><form onSubmit={login}><Field label="后台管理密码" hint="使用服务器 .env 中的 ADMIN_PASSWORD。"><input autoFocus autoComplete="current-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="输入后台管理密码" required /></Field>{error && <div className="form-error" role="alert">{error}</div>}<button className="button primary full-width" disabled={Boolean(busy)}>{busy ? <LoaderCircle className="spin" size={17} /> : <>登录后台<ArrowRight size={17} /></>}</button></form><span className="login-footer"><ShieldCheck size={13} />校园密码仅保存在服务端加密配置中</span></div></main> : !draft ? <div className="loading-state"><LoaderCircle className="spin" /></div> : <main className="admin-main"><div className="admin-heading"><div><span className="eyebrow">MAKE IT YOURS</span><h1>后台设置<span className="heading-dot">.</span></h1><p>配置一次，课表与提醒自动为你更新。</p></div><div className="admin-heading-actions"><button className="button secondary" disabled={Boolean(busy)} onClick={() => work('sync', async () => { await save(); await sync(); })}><RefreshCw size={16} className={busy === 'sync' ? 'spin' : ''} />保存并同步</button><button className="button primary" disabled={Boolean(busy)} onClick={() => work('save', save)}>{busy === 'save' ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}保存配置</button></div></div>
    {error && <div className="notice error-notice" role="alert">{error}</div>}{message && <div className="notice success-notice" role="status"><CheckCheck size={17} />{message}</div>}
    <div className="admin-status"><div><span className={cx('status-dot', (!detail.status.lastSyncAt || detail.status.error || detail.status.academicError) && 'stale')} /><strong>{detail.status.lastSyncAt ? '已有课表缓存' : '等待首次连接'}</strong>{detail.status.lastSyncAt && <span>最近同步 {new Date(detail.status.lastSyncAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</span>}</div><p>{detail.status.error || detail.status.academicError || '每天自动更新课表与自修标记。Bark 仍会按课程时间检查提醒。'}</p>{detail.runtime?.semesterStart && <p>第 1 周起始：{detail.runtime.semesterStart} · 当前第 {detail.runtime.currentWeek} 周 · 已缓存 {detail.runtime.cachedWeeks.length}/{detail.runtime.weekCount} 周{detail.status.cacheProgress?.running ? ' · 正在补齐全学期课表…' : ''}</p>}{detail.status.cacheProgress?.error && <p>{detail.status.cacheProgress.error}</p>}{detail.status.calendarWarning && <p>{detail.status.calendarWarning}</p>}</div>
    <nav className="admin-tabs" aria-label="设置分类">{[['account', '校园账号', GraduationCap], ['display', '大屏展示', LayoutDashboard], ['study', '自修课程', Leaf], ['push', 'Bark 推送', Bell], ['times', '作息时间', Clock3]].map(([id, label, Icon]) => <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}><Icon size={17} />{label}</button>)}</nav>
    {tab === 'account' && <section className="settings-card"><div className="settings-card-title"><GraduationCap size={23} /><div><h2>连接示例高校</h2><p>登录门户后，通过校内互认访问教务系统，无需再填一套教务密码。</p></div></div><div className="form-grid"><Field label="校园账号"><input value={draft.username} autoComplete="username" onChange={(e) => setDraft({ ...draft, username: e.target.value })} placeholder="输入统一身份认证账号" /></Field><Field label="校园密码" hint={detail.hasPassword ? '密码已加密保存，留空则保留原密码。' : '仅用于学校统一身份认证，不向公开页面返回。'}><input type="password" autoComplete="new-password" value={draft.password} onChange={(e) => setDraft({ ...draft, password: e.target.value })} placeholder={detail.hasPassword ? '已保存 · 留空不修改' : '输入校园密码'} /></Field><Field label="课表卡片 ID"><input value={draft.school.cardId} onChange={(e) => patch('school', 'cardId', e.target.value)} /></Field><Field label="校区 ID" hint="抓包中的校区为 1；换校区后请重新同步作息。"><input value={draft.school.campusId} onChange={(e) => patch('school', 'campusId', e.target.value)} /></Field></div><div className="settings-note"><ShieldCheck size={18} /><span>{detail.ocrEnabled ? '先保存账号，再点击“保存并同步”，学校图形验证码会自动识别；识别未通过或需要二次认证时，可在这里人工补充。' : '当前未连接验证码自动识别服务。先保存账号，再点击“保存并同步”填写学校验证码；Docker 部署默认启用自动识别。'}</span></div><div className="school-session"><div><strong><ShieldCheck size={16} />{detail.schoolSession?.stored ? '学校会话已加密保存' : '尚未保存学校会话'}</strong><p>{detail.schoolSession?.stored ? `优先复用门户 Cookie → 教务 Cookie → 统一认证票据，失效后才重新登录。${detail.schoolSession.loginMethod === 'wechat' ? '最近通过微信扫码登录。' : ''}` : '微信扫码可完成校园认证，无需在网页输入校园密码。'}</p>{detail.schoolSession?.validatedAt && <small>最近验证 {new Date(detail.schoolSession.validatedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</small>}</div><button className="button secondary" disabled={Boolean(busy) || detail.runtime?.syncing} onClick={() => work('qr', startQr)}><QrCode size={18} />微信扫码登录</button></div><p className="qr-account-hint">扫码前自动保存当前配置，请使用与“校园账号”一致的学校绑定微信。</p><div className="connection-steps"><span><i>1</i>保存校园账号</span><ChevronRight size={15} /><span><i>2</i>{detail.ocrEnabled ? '自动识别学校验证码' : '填写学校验证码'}</span><ChevronRight size={15} /><span><i>3</i>课表与自修自动同步</span></div></section>}
    {tab === 'display' && <section className="settings-card"><div className="settings-card-title"><LayoutDashboard size={23} /><div><h2>让大屏更像你的课表</h2><p>公开页面只展示课程信息，访问者无需登录。</p></div></div><div className="form-grid"><Field label="页面标题"><input maxLength={40} value={draft.display.title} onChange={(e) => patch('display', 'title', e.target.value)} /></Field><Field label="副标题"><input maxLength={100} value={draft.display.subtitle} onChange={(e) => patch('display', 'subtitle', e.target.value)} /></Field></div><Toggle checked={draft.display.showTeacher} onChange={(value) => patch('display', 'showTeacher', value)} label="展示任课老师" hint="在课程卡片与详情中显示老师姓名。" /><Toggle checked={draft.display.showClass} onChange={(value) => patch('display', 'showClass', value)} label="展示班级名称" hint="在课程详情中公开完整教学班名称。" /><div className="settings-note"><Maximize2 size={18} /><span>大屏页面右上角支持全屏与深色模式，手机端可切换列表视图。</span></div></section>}
    {tab === 'study' && <section className="settings-card"><div className="settings-card-title"><Leaf size={23} /><div><h2>保留自修课程，减少打扰</h2><p>依据教务课表课程名称中的 [自修] 标记识别，按完整名称排除上课推送。</p></div></div><div className="automatic-study"><span className="small-label">教务自动识别</span><div className="self-study-chips">{detail.academic?.names?.length ? detail.academic.names.map(({ name }) => <span key={name}><Check size={13} />{name}</span>) : <span className="muted">首次同步教务后展示识别结果</span>}</div></div><Field label="补充自修课程名称" hint="每行一门，使用完整课程名。补充名单只增加排除项，不会覆盖教务自修标记。"><textarea rows={5} value={draft.manualText} onChange={(e) => setDraft({ ...draft, manualText: e.target.value })} placeholder={'例如：项目管理基础\n信息可视化'} /></Field><div className="settings-note"><BellOff size={18} /><span>自修名称在本学期内生效，同名实践课程也不推送。教务核验失效时暂停所有自动推送，课表仍保留。</span></div></section>}
    {tab === 'push' && <section className="settings-card" id="push"><div className="settings-card-title"><Bell size={23} /><div><h2>出发前，轻轻提醒一下</h2><p>Bark 会将课程名称、课室号、时间和老师推送到你的设备。</p></div></div><Toggle checked={draft.bark.enabled} onChange={(value) => patch('bark', 'enabled', value)} label="启用课前提醒" hint="每门到课课程按开课时间提醒一次，自修课程自动跳过。" /><div className="form-grid"><Field label="Bark 服务地址"><input type="url" value={draft.bark.server} onChange={(e) => patch('bark', 'server', e.target.value)} placeholder="https://api.day.app" /></Field><Field label="Bark 设备 Key" hint={detail.hasBarkKey ? 'Key 已加密保存，留空保留。' : '从 Bark App 中复制设备 Key，不要填写整条推送链接。'}><input type="password" autoComplete="new-password" value={draft.barkKey} onChange={(e) => setDraft({ ...draft, barkKey: e.target.value })} placeholder={detail.hasBarkKey ? '已保存 · 留空不修改' : '输入设备 Key'} /></Field><Field label="提前提醒"><div className="input-suffix"><input type="number" min={1} max={120} value={draft.bark.minutesBefore} onChange={(e) => patch('bark', 'minutesBefore', Number(e.target.value))} /><span>分钟</span></div></Field><Field label="推送分组"><input value={draft.bark.group} onChange={(e) => patch('bark', 'group', e.target.value)} /></Field><Field label="提醒铃声"><select value={draft.bark.sound} onChange={(e) => patch('bark', 'sound', e.target.value)}><option value="bell">轻铃 · bell</option><option value="default">默认</option><option value="minuet">小步舞曲</option><option value="alarm">闹钟</option><option value="silence">静音</option></select></Field></div><div className="push-test-row"><button className="button secondary" disabled={Boolean(busy)} onClick={() => work('test', async () => { await save(); await api('/api/admin/bark/test', { method: 'POST', headers }); setMessage('测试消息已由 Bark 确认接收，请查看手机'); })}><Bell size={16} />保存并发送测试</button><span>只发送连接测试，不触发课程提醒。</span></div>{detail.status.lastPushError && <div className="notice error-notice">{detail.status.lastPushError}</div>}<div className="settings-note"><ShieldCheck size={18} /><span>自动推送需门户课表及教务自修核验均成功。服务需持续运行；缓存失效或登录过期时暂停推送。</span></div>{detail.notificationLog.length > 0 && <div className="push-log"><h3>最近的提醒</h3>{detail.notificationLog.map((event, i) => <p key={i}><span><CheckCheck size={14} />{event.name} · {event.location}</span><small>{new Date(event.at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}</small></p>)}</div>}</section>}
    {tab === 'times' && <section className="settings-card"><div className="settings-card-title"><Clock3 size={23} /><div><h2>每一节，都准时</h2><p>初始时间来自你提供的教务抓包，同步时可自动更新。</p></div></div><Toggle checked={draft.timetable.autoPeriods} onChange={(value) => patch('timetable', 'autoPeriods', value)} label="跟随教务作息" hint="关闭后使用下方自定义作息；修改后点击保存配置。" /><div className="periods-editor">{draft.timetable.periods.map((period, index) => <div key={period.number}><span>第 {period.number} 节</span><input type="time" aria-label={`第${period.number}节开始时间`} disabled={draft.timetable.autoPeriods} value={period.start} onChange={(e) => patch('timetable', 'periods', draft.timetable.periods.map((item, i) => i === index ? { ...item, start: e.target.value } : item))} /><span>—</span><input type="time" aria-label={`第${period.number}节结束时间`} disabled={draft.timetable.autoPeriods} value={period.end} onChange={(e) => patch('timetable', 'periods', draft.timetable.periods.map((item, i) => i === index ? { ...item, end: e.target.value } : item))} /></div>)}</div></section>}
    <footer className="admin-footer"><ShieldCheck size={14} />账号密码和 Bark Key 加密保存 · 后台仅限管理员访问<a href="/?demo=1">查看抓包示例<ExternalLink size={13} /></a></footer>
  </main>}{qr && <Modal label="微信扫码登录" onClose={closeQr}><span className="eyebrow">CONNECT WITH WECHAT</span><h2>微信扫码，连接校园。</h2><p className="modal-description">使用学校已绑定的微信扫一扫，确认账号为 {detail?.username}。成功后自动保存登录会话并同步课表。</p><div className={cx('qr-image', qr.status !== 'waiting' && 'qr-inactive')}><img src={qr.image} alt="学校微信登录二维码" />{qr.status !== 'waiting' && <div className="qr-overlay">{qr.status === 'authenticated' ? <><CheckCheck size={32} /><strong>登录成功</strong><span>会话已加密保存</span></> : <><RefreshCw size={28} /><strong>{qr.status === 'expired' ? '二维码已过期' : '扫码未完成'}</strong></>}</div>}</div><p className="qr-status" role="status">{qr.status === 'waiting' ? `等待微信扫码 · ${Math.max(0, Math.ceil((Date.parse(qr.expiresAt) - qrNow.getTime()) / 1000))} 秒后过期` : qr.status === 'authenticated' ? (detail?.runtime?.syncing ? '正在自动同步课表，可关闭此窗口' : detail?.status?.error || '登录会话已保存，可关闭此窗口') : qr.error || '请刷新二维码重新扫码'}</p><div className="qr-actions"><button className="button secondary" disabled={Boolean(busy)} onClick={() => work('qr', startQr)}><RefreshCw size={16} />刷新二维码</button><button className="button primary" onClick={closeQr}>{qr.status === 'authenticated' ? '完成' : '关闭'}</button></div></Modal>}{challenge && <Modal label="学校验证码" onClose={() => setChallenge(null)}><span className="eyebrow">ONE MORE LITTLE STEP</span><h2>完成校园认证</h2><p className="modal-description">自动识别未完成时，可输入下方学校验证码继续同步。</p><form onSubmit={(e) => { e.preventDefault(); work('captcha', () => sync({ id: challenge.id, code })); }}><div className="captcha-row"><img src={challenge.image} alt="学校登录验证码" /><button type="button" className="text-button" disabled={Boolean(busy)} onClick={() => work('challenge', async () => { const result = await api('/api/admin/challenge', { method: 'POST', headers }); setChallenge(result.challenge); setCode(''); })}>换一张<RefreshCw size={14} /></button></div><Field label="验证码"><input autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} required maxLength={16} /></Field>{error && <div className="form-error" role="alert">{error}</div>}<button className="button primary full-width" disabled={Boolean(busy)}>{busy ? <LoaderCircle size={17} className="spin" /> : '登录并同步课表'}</button></form></Modal>}</div>;
}

createRoot(document.getElementById('root')).render(<React.StrictMode>{window.location.pathname.startsWith('/admin') ? <AdminPage /> : <PublicPage />}</React.StrictMode>);
