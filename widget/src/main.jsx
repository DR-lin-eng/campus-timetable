import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './widget.css';
import {
  DEFAULT_SETTINGS, sanitizeSettings, courseState, countdownText, remainingText,
  todayList, upcomingFrom, nextDayPreview, periodLabel, fmtDate, shanghaiDate, palette
} from './logic.mjs';

const cx = (...classes) => classes.filter(Boolean).join(' ');
const CN_DAYS = ['一', '二', '三', '四', '五', '六', '日'];
const timeText = (date, kind) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false, ...(kind === 's' ? { second: '2-digit' } : {}) }).format(date);
const dateTimeText = (iso) => iso ? new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso)) : '';

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' };
const IconX = (p) => <svg viewBox="0 0 24 24" width="13" height="13" {...stroke} {...p}><path d="M18 6 6 18M6 6l12 12" /></svg>;
const IconSliders = (p) => <svg viewBox="0 0 24 24" width="13" height="13" {...stroke} {...p}><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" /></svg>;
const IconRefresh = (p) => <svg viewBox="0 0 24 24" width="13" height="13" {...stroke} {...p}><path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6" /></svg>;
const IconList = (p) => <svg viewBox="0 0 24 24" width="13" height="13" {...stroke} {...p}><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>;
const IconGrid = (p) => <svg viewBox="0 0 24 24" width="13" height="13" {...stroke} {...p}><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></svg>;

const params = new URLSearchParams(window.location.search);
// 测试与调试用的 URL 覆盖参数：demo / week / theme / server / today / clock。
const paramTheme = ['auto', 'light', 'dark'].includes(params.get('theme')) ? params.get('theme') : null;
const paramDemo = params.get('demo') === '1';
const paramWeek = /^\d{1,2}$/.test(params.get('week') || '') ? Number(params.get('week')) : null;
const paramServer = params.get('server');
const paramToday = /^\d{4}-\d{2}-\d{2}$/.test(params.get('today') || '') ? params.get('today') : null;
const paramClock = Date.parse(params.get('clock') || '') > 0 ? params.get('clock') : null;

function useClock(frozen) {
  const [now, setNow] = useState(() => (frozen ? new Date(frozen) : new Date()));
  useEffect(() => {
    if (frozen) return;
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, [frozen]);
  return now;
}

function Widget({ children }) {
  return <div className="widget-card">{children}</div>;
}

function CourseRow({ course, state, label, showTeacher }) {
  const tip = `${course.name} · ${periodLabel(course)} · ${course.startTime}–${course.endTime}${course.location ? ` · ${course.location}` : ''}${course.teacher ? ` · ${course.teacher}` : ''}`;
  return (
    <div className={cx('course-row', state, palette(course.name), course.selfStudy && 'self-study')} title={tip}>
      <div className="row-time"><strong>{course.startTime}</strong><small>{course.endTime}</small></div>
      <div className="row-main">
        <div className="row-name">{course.name}{course.selfStudy && <span className="self-badge">自修</span>}</div>
        <div className="row-meta">
          <span>{periodLabel(course)}</span>
          {course.location && <span>{course.location}</span>}
          {showTeacher && course.teacher && <span>{course.teacher}</span>}
        </div>
      </div>
      {label && <span className={cx('row-state', state)}>{label}</span>}
    </div>
  );
}

function TodayView({ data, list, now, showTeacher, onUseDemo }) {
  const ts = now.getTime();
  const upcoming = upcomingFrom(list, ts);
  if (!list.length) {
    const preview = nextDayPreview(data, paramToday || shanghaiDate(now));
    return <div className="day-empty">
      <p>今天没有课程安排</p>
      {preview ? <div className="preview-card" aria-label="下次课程预告">
        <span className="preview-label">{preview.label} · {fmtDate(preview.date)}</span>
        {preview.courses.map((course) => (
          <div className={cx('preview-row', course.selfStudy && 'self-study')} key={course.id}>
            <span>{course.startTime}</span><strong>{course.name}{course.selfStudy && <span className="self-badge">自修</span>}</strong><small>{course.location}</small>
          </div>
        ))}
      </div> : <p className="muted">本周内也没有后续课程</p>}
    </div>;
  }
  return <div className="course-list" role="list">
    {list.map((course) => {
      const state = courseState(course, ts);
      const label = state === 'active' ? '进行中' : state === 'past' ? '已结束' : course === upcoming ? countdownText(Date.parse(course.startsAt) - ts) : '';
      const sub = state === 'active' ? remainingText(Date.parse(course.endsAt) - ts) : '';
      return <div key={course.id} className="row-wrap" role="listitem" title={sub ? `进行中 · ${sub}` : undefined}>
        <CourseRow course={course} state={state} label={label} showTeacher={showTeacher} />
      </div>;
    })}
  </div>;
}

function WeekView({ data, today, now }) {
  const ts = now.getTime();
  const periods = data.periods || [];
  return <div className="week-grid-wrap">
    <div className="week-grid" style={{ '--days': data.days.length, '--periods': periods.length }} role="grid" aria-label={`第 ${data.week} 周课表`}>
      <div className="wg-corner" />
      {data.days.map((day) => <div key={day.weekday} className={cx('wg-day', day.date === today && 'is-today')}><span>周{CN_DAYS[day.weekday - 1]}</span><small>{fmtDate(day.date)}</small></div>)}
      {periods.map((period) => <div key={period.number} className="wg-period" style={{ gridRow: period.number + 1 }} title={`第 ${period.number} 节 ${period.start}–${period.end}`}><span>{period.number}</span></div>)}
      {data.courses.map((course) => {
        const state = courseState(course, ts);
        return <div key={course.id} className={cx('grid-course', state, palette(course.name), course.selfStudy && 'self-study')}
          style={{ gridColumn: course.weekday + 1, gridRow: `${course.startPeriod + 1} / span ${course.endPeriod - course.startPeriod + 1}` }}
          title={`${course.name} · ${periodLabel(course)} · ${course.startTime}–${course.endTime}${course.location ? ` · ${course.location}` : ''}`}>
          <span>{course.name}</span>
        </div>;
      })}
    </div>
  </div>;
}

function Toggle({ checked, onChange, label, hint, disabled }) {
  return <label className={cx('w-toggle', disabled && 'disabled')}>
    <span><strong>{label}</strong>{hint && <small>{hint}</small>}</span>
    <input type="checkbox" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><i className="switch" />
  </label>;
}

function SettingsPanel({ settings, patch, bridge, onClose }) {
  const set = (part) => patch(part);
  return <div className="settings-panel" role="dialog" aria-label="小组件设置">
    <div className="settings-head"><strong>设置</strong><button className="w-icon no-drag" aria-label="关闭设置" onClick={onClose}><IconX /></button></div>
    <label className="w-field"><span>服务地址</span>
      <input type="url" aria-label="服务地址" value={settings.server} disabled={!bridge} placeholder="http://192.168.1.10:3000" onChange={(e) => set({ server: e.target.value })} />
      <small>{bridge ? '课间网页服务的地址，例如 http://127.0.0.1:3000' : '浏览器预览使用当前站点，地址仅在小组件内可修改'}</small>
    </label>
    <div className="w-field"><span>主题</span>
      <div className="seg" role="group" aria-label="主题">
        {[['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']].map(([value, text]) => <button key={value} className={settings.theme === value ? 'on' : ''} onClick={() => set({ theme: value })}>{text}</button>)}
      </div>
    </div>
    <div className="w-field"><span>周次</span>
      <div className="seg" role="group" aria-label="周次模式">
        <button className={settings.weekMode === 'auto' ? 'on' : ''} onClick={() => set({ weekMode: 'auto' })}>跟随本周</button>
        <button className={settings.weekMode === 'manual' ? 'on' : ''} onClick={() => set({ weekMode: 'manual' })}>固定周</button>
      </div>
      {settings.weekMode === 'manual' && <input className="week-input" type="number" aria-label="固定周次" min={1} max={60} value={settings.week} onChange={(e) => set({ week: Number(e.target.value) })} />}
    </div>
    <label className="w-field"><span>不透明度 <em>{Math.round(settings.opacity * 100)}%</em></span>
      <input type="range" aria-label="不透明度" min={0.5} max={1} step={0.05} value={settings.opacity} onChange={(e) => set({ opacity: Number(e.target.value) })} />
    </label>
    <Toggle checked={settings.showTeacher} onChange={(v) => set({ showTeacher: v })} label="显示老师" />
    <Toggle checked={settings.demo} onChange={(v) => set({ demo: v })} label="示例数据" hint="使用抓包示例课表，不需要登录" />
    <Toggle checked={settings.alwaysOnTop} disabled={!bridge} onChange={(v) => set({ alwaysOnTop: v })} label="始终置顶" hint="悬浮在所有窗口之上" />
    <Toggle checked={settings.clickThrough} disabled={!bridge} onChange={(v) => set({ clickThrough: v })} label="鼠标穿透" hint="开启后从托盘菜单关闭穿透" />
  </div>;
}

function App() {
  const bridge = window.widget || null;
  const [settings, setSettings] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState('today');
  const [showSettings, setShowSettings] = useState(false);
  const loadRef = useRef(0);
  const now = useClock(paramClock);
  const today = paramToday || shanghaiDate(now);

  useEffect(() => {
    let ignore = false;
    (async () => {
      const base = { ...DEFAULT_SETTINGS, server: bridge ? DEFAULT_SETTINGS.server : '' };
      let stored = base;
      try {
        stored = bridge ? await bridge.getSettings() : { ...base, ...JSON.parse(localStorage.getItem('kejian-widget-settings') || '{}') };
      } catch { /* 首次启动或数据损坏时使用缺省值 */ }
      let next = sanitizeSettings(stored, base);
      const patch = {};
      if (paramDemo) patch.demo = true;
      if (paramWeek) { patch.week = paramWeek; patch.weekMode = 'manual'; }
      if (paramTheme) patch.theme = paramTheme;
      if (paramServer) patch.server = paramServer;
      if (!ignore) setSettings(sanitizeSettings(patch, next));
    })();
    return () => { ignore = true; };
  }, []);

  const patch = useCallback(async (part) => {
    setSettings((old) => {
      if (!old) return old;
      const next = sanitizeSettings(part, old);
      if (bridge) bridge.setSettings(part).catch(() => {});
      else { try { localStorage.setItem('kejian-widget-settings', JSON.stringify(next)); } catch { /* 隐私模式等场景忽略 */ } }
      return next;
    });
  }, [bridge]);

  const load = useCallback(async (quiet = false) => {
    if (!settings) return;
    const ticket = ++loadRef.current;
    if (!quiet) setLoading(true);
    const query = new URLSearchParams();
    if (settings.weekMode === 'manual') query.set('week', String(settings.week));
    if (settings.demo) query.set('demo', '1');
    let result;
    try {
      if (bridge) result = await bridge.loadSchedule(Object.fromEntries(query));
      else {
        const response = await fetch(`/api/public/schedule?${query}`, { headers: { accept: 'application/json' } });
        const body = await response.json().catch(() => null);
        result = response.ok ? { ok: true, data: body } : { ok: false, error: body?.error || `课表服务返回 ${response.status}` };
      }
    } catch { result = { ok: false, error: bridge ? '无法连接课表服务，请检查地址设置' : '服务暂时不可用，请稍后再试' }; }
    if (ticket !== loadRef.current) return;
    if (result.ok) { setData(result.data); setError(''); } else setError(result.error || '课表暂时不可用');
    setLoading(false);
  }, [settings, bridge]);

  useEffect(() => {
    load();
    const timer = setInterval(() => load(true), 60000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!settings) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => { document.documentElement.dataset.theme = settings.theme === 'auto' ? (media.matches ? 'dark' : 'light') : settings.theme; };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [settings?.theme, settings]);

  useEffect(() => { if (settings) document.documentElement.style.setProperty('--widget-opacity', String(settings.opacity)); }, [settings?.opacity, settings]);

  const list = useMemo(() => (data?.courses ? todayList(data, today) : []), [data, today]);
  const ready = Boolean(data?.courses);
  const weekText = ready ? `第 ${data.week} 周` : '课间';
  const todayDay = data?.days?.find((day) => day.date === today);
  const dateText = `${todayDay ? `周${CN_DAYS[todayDay.weekday - 1]} · ` : ''}${fmtDate(today)}`;

  return <div className="widget-card" style={{ opacity: settings ? settings.opacity : 1 }}>
    <header className="widget-header drag">
      <span className="brand-mark" aria-hidden="true" />
      <div className="widget-title">
        <strong className="widget-week">{weekText}</strong>
        <small>{dateText}{settings?.demo || data?.demo ? <span className="demo-tag">示例</span> : ''}</small>
      </div>
      <span className="header-clock">{timeText(now)}</span>
    </header>
    <nav className="widget-toolbar no-drag">
      <div className="seg">
        <button className={view === 'today' ? 'on' : ''} onClick={() => setView('today')}><IconList />今日</button>
        <button className={view === 'week' ? 'on' : ''} onClick={() => setView('week')}><IconGrid />本周</button>
      </div>
      <div className="toolbar-actions">
        <button className="w-icon" aria-label="刷新课表" title="刷新课表" onClick={() => load()}><IconRefresh className={loading ? 'spin' : ''} /></button>
        <button className="w-icon" aria-label="设置" title="设置" onClick={() => setShowSettings(!showSettings)}><IconSliders /></button>
        {bridge && <button className="w-icon" aria-label="隐藏小组件" title="隐藏到托盘" onClick={() => bridge.hideWindow()}><IconX /></button>}
      </div>
    </nav>
    <main className="widget-body">
      {loading && !ready && !error ? <div className="state"><span className="spin-dot" />正在整理课表…</div>
        : error && !ready ? <div className="state error" role="alert"><p>{error}</p><button onClick={() => load()}>重试</button></div>
        : !ready ? <div className="state"><p>{data?.reason || '课表服务还没有同步数据'}</p>{!settings?.demo && <button onClick={() => patch({ demo: true })}>查看示例课表</button>}</div>
        : <>
          {error && <div className="error-banner" role="alert">{error} · 保留上次课表</div>}
          {view === 'today'
            ? <TodayView data={data} list={list} now={now} showTeacher={settings.showTeacher} />
            : <WeekView data={data} today={today} now={now} />}
        </>}
    </main>
    <footer className="widget-footer">
      <span className={cx('status-dot', data?.stale && 'stale')} />
      <span>{ready ? `已同步 ${dateTimeText(data.updatedAt)}` : '未同步'}</span>
      {ready && data.stale && <span>缓存</span>}
    </footer>
    {showSettings && settings && <SettingsPanel settings={settings} patch={patch} bridge={bridge} onClose={() => setShowSettings(false)} />}
  </div>;
}

createRoot(document.getElementById('root')).render(<App />);
