// plugins/leagues.js
// ⚽ الدوريات والمباريات — SUKUNA BOT
//
//  .دوريات              ← قائمة الدوريات المتاحة (اختار دوري)
//  .دوري_مباريات <دوري>   ← مباشر الآن + آخر 10 مباريات + أقرب 10 قادمة
//  .ماتش_تفاصيل <دوري> <ايدي>  ← تفاصيل المباراة (بتتنادى من القائمة)
//
//  المصدر: ESPN (API عام مفيهوش مفتاح)

import axios from 'axios'
import * as BL from '../lib/buttons.js'

/* ═══════════════ الإعدادات ═══════════════ */
const TZ = 'Africa/Cairo'
const FOOTER = '⛩️ SUKUNA BOT ⛩️'
const HOSTS = [
  'https://site.api.espn.com/apis/site/v2/sports/soccer',
  'https://site.web.api.espn.com/apis/site/v2/sports/soccer'
]
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

const DEBUG = true          // بيكتب سبب الخطأ في رسالة الواتساب (خليه false بعد ما تتأكد إن كله شغال)
const PAST_DAYS = 70        // وضع النطاق: كام يوم لورا
const FUTURE_DAYS = 70      // وضع النطاق: كام يوم لقدام
const CHUNK_DAYS = 14       // وضع النطاق: حجم كل طلب
const DAILY_BATCH = 10      // وضع يوم بيوم: كام يوم في الدفعة الواحدة
const DAILY_MAX_DAYS = 90   // وضع يوم بيوم: أقصى عدد أيام نبص فيها في كل اتجاه
const LIST_LIMIT = 10       // عدد المباريات المنتهية + عدد القادمة
const LIST_TTL = 60_000     // كاش قايمة المباريات (دقيقة)
const SUMMARY_TTL = 15_000  // كاش تفاصيل المباراة (15 ثانية)
const IMAGE_TTL = 6 * 60 * 60_000   // كاش صورة المباراة (6 ساعات)
const ALLOW_UNVERIFIED = false      // true = لو مفيش صورة متأكد منها يبعت أحسن صورة متاحة (ممكن تكون غلط)

// لإضافة دوري جديد: ضيف سطر بـ slug بتاع ESPN (و en = الاسم بالإنجليزي للبحث عن الصور)
const LEAGUES = {
  eng: { slug: 'eng.1',          name: 'الدوري الإنجليزي الممتاز', en: 'Premier League',          flag: '🇬🇧' },
  esp: { slug: 'esp.1',          name: 'الدوري الإسباني',          en: 'LaLiga',                  flag: '🇪🇸' },
  ita: { slug: 'ita.1',          name: 'الدوري الإيطالي',          en: 'Serie A',                 flag: '🇮🇹' },
  ger: { slug: 'ger.1',          name: 'الدوري الألماني',          en: 'Bundesliga',              flag: '🇩🇪' },
  fra: { slug: 'fra.1',          name: 'الدوري الفرنسي',           en: 'Ligue 1',                 flag: '🇫🇷' },
  ucl: { slug: 'uefa.champions', name: 'دوري أبطال أوروبا',        en: 'Champions League',        flag: '🏆' },
  egy: { slug: 'egy.1',          name: 'الدوري المصري',            en: 'Egyptian Premier League', flag: '🇪🇬' },
  ksa: { slug: 'ksa.1',          name: 'الدوري السعودي',           en: 'Saudi Pro League',        flag: '🇸🇦' }
}
const KEYS = Object.keys(LEAGUES)

if (!global.leagueCache) global.leagueCache = new Map()     // key → { time, data }
if (!global.leagueLists) global.leagueLists = new Map()     // chat → [{ key, id }]

/* ═══════════════ أدوات مساعدة ═══════════════ */
const ymd = d => d.toISOString().slice(0, 10).replace(/-/g, '')
const cairoKey = d => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d)

const fmtDay = iso => new Date(iso).toLocaleDateString('ar-EG', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' })
const fmtShortDate = iso => new Date(iso).toLocaleDateString('ar-EG', { timeZone: TZ, day: 'numeric', month: 'numeric' })
const fmtTime = iso => new Date(iso).toLocaleTimeString('ar-EG', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true })

function dayLabel(iso) {
  const d = new Date(iso)
  const k = cairoKey(d)
  if (k === cairoKey(new Date())) return `النهارده (${fmtDay(iso)})`
  if (k === cairoKey(new Date(Date.now() + 864e5))) return `بكرة (${fmtDay(iso)})`
  return fmtDay(iso)
}

const cut = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s))

// سبب الخطأ بشكل مختصر (مع نص رد السيرفر لو موجود)
function errReason(e) {
  const status = e?.response?.status
  if (status) {
    const d = e.response.data
    const body = (typeof d === 'string' ? d : JSON.stringify(d || '')).replace(/\s+/g, ' ').slice(0, 120)
    return `HTTP ${status}${body ? ' ' + body : ''}`
  }
  return e?.code || e?.message || 'خطأ غير معروف'
}

// بيجرب كل عنوان من HOSTS بالترتيب
async function espn(path, params) {
  let lastErr
  for (const host of HOSTS) {
    try {
      const r = await axios.get(`${host}${path}`, {
        params,
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        timeout: 25000
      })
      return r.data
    } catch (e) {
      lastErr = e
      console.error(`[دوريات] ${host}${path} ${JSON.stringify(params)} فشل:`, errReason(e))
    }
  }
  throw lastErr
}

function cached(key, ttl) {
  const c = global.leagueCache.get(key)
  return c && Date.now() - c.time < ttl ? c.data : null
}
const store = (key, data) => { global.leagueCache.set(key, { time: Date.now(), data }); return data }

/* ═══════════════ تطبيع بيانات المباراة ═══════════════ */
function teamInfo(c) {
  const sc = c.score
  const score = sc && typeof sc === 'object' ? (sc.displayValue ?? sc.value ?? '0') : (sc ?? '0')
  return {
    id: String(c.team?.id ?? c.id ?? ''),
    name: c.team?.displayName || c.team?.name || '?',
    short: c.team?.shortDisplayName || c.team?.displayName || c.team?.name || '?',
    score: String(score),
    shootout: c.shootoutScore ?? null
  }
}

function normEvent(ev) {
  const comp = ev?.competitions?.[0]
  if (!comp) return null
  const cs = comp.competitors || []
  const h = cs.find(c => c.homeAway === 'home') || cs[0]
  const a = cs.find(c => c.homeAway === 'away') || cs[1]
  if (!h || !a) return null
  const st = ev.status || comp.status || {}
  return {
    id: String(ev.id),
    date: ev.date || comp.date,
    state: st.type?.state || 'pre',          // pre | in | post
    name: st.type?.name || '',
    clock: st.displayClock || '',
    detail: st.type?.detail || st.type?.shortDetail || '',
    home: teamInfo(h),
    away: teamInfo(a)
  }
}

const isDead = e => /POSTPONED|CANCEL|ABANDON|SUSPEND|FORFEIT/i.test(e.name)

/* ═══════════════ جلب مباريات الدوري ═══════════════ */

// ── الطريقة 1: نطاقات تواريخ (شرايح صغيرة بالتوازي) ──
function dateChunks() {
  const now = Date.now()
  const start = now - PAST_DAYS * 864e5
  const end = now + FUTURE_DAYS * 864e5
  const chunks = []
  for (let t = start; t < end; t += CHUNK_DAYS * 864e5) {
    chunks.push([new Date(t), new Date(Math.min(t + (CHUNK_DAYS - 1) * 864e5, end))])
  }
  return chunks
}

async function viaRange(slug) {
  const settled = await Promise.allSettled(dateChunks().map(async ([from, to]) => {
    const dates = `${ymd(from)}-${ymd(to)}`
    let data
    try {
      data = await espn(`/${slug}/scoreboard`, { dates, limit: 100 })
    } catch {
      data = await espn(`/${slug}/scoreboard`, { dates })   // نجرب من غير limit
    }
    return (data?.events || []).map(normEvent).filter(Boolean)
  }))

  const failed = settled.filter(s => s.status === 'rejected')
  if (failed.length === settled.length) throw failed[0].reason
  if (failed.length) console.log(`[دوريات] ${slug}: ${failed.length}/${settled.length} طلب فشل`)

  return settled.filter(s => s.status === 'fulfilled').flatMap(s => s.value)
}

// ── الطريقة 2 (احتياطي): يوم بيوم لحد ما نلاقي كفاية ──
async function fetchDay(slug, d) {
  const data = await espn(`/${slug}/scoreboard`, { dates: ymd(d) })
  return (data?.events || []).map(normEvent).filter(Boolean)
}

async function viaDaily(slug) {
  const map = new Map()
  const add = list => list.forEach(e => map.set(e.id, e))
  const today = new Date()
  const dayAt = off => new Date(today.getTime() + off * 864e5)

  add(await fetchDay(slug, today))   // لو حتى النهارده فشل، الخطأ بيتعرض

  for (const dir of [-1, 1]) {
    const want = dir < 0 ? 'post' : 'pre'
    const have = () => [...map.values()].filter(e => e.state === want && !isDead(e)).length

    for (let start = 1; start <= DAILY_MAX_DAYS && have() < LIST_LIMIT; start += DAILY_BATCH) {
      const offs = Array.from({ length: DAILY_BATCH }, (_, i) => dir * (start + i))
      const res = await Promise.allSettled(offs.map(o => fetchDay(slug, dayAt(o))))
      res.forEach(r => { if (r.status === 'fulfilled') add(r.value) })
    }
  }
  return [...map.values()]
}

async function getFixtures(key) {
  const hit = cached('fx:' + key, LIST_TTL)
  if (hit) return hit

  const slug = LEAGUES[key].slug

  let all
  try {
    all = await viaRange(slug)
  } catch (e) {
    console.log(`[دوريات] ${key}: النطاق فشل (${errReason(e)}) → بجرب يوم بيوم`)
    all = await viaDaily(slug)
  }

  // لو النطاق رجع من غير ولا ماتش، نجرب يوم بيوم برضو
  if (!all.length) {
    console.log(`[دوريات] ${key}: النطاق رجع فاضي → بجرب يوم بيوم`)
    all = await viaDaily(slug)
  }

  const map = new Map(all.map(e => [e.id, e]))
  const list = [...map.values()]
  const byDate = (a, b) => new Date(a.date) - new Date(b.date)

  const live = list.filter(e => e.state === 'in').sort(byDate)
  const done = list.filter(e => e.state === 'post' && !isDead(e)).sort((a, b) => byDate(b, a)).slice(0, LIST_LIMIT)
  const next = list.filter(e => e.state === 'pre' && !isDead(e)).sort(byDate).slice(0, LIST_LIMIT)

  console.log(`[دوريات] ${key}: ${list.length} ماتش → مباشر ${live.length} | منتهي ${done.length} | قادم ${next.length}`)
  return store('fx:' + key, { live, done, next })
}

/* ═══════════════ الإرسال (قوايم / أزرار) ═══════════════ */
async function sendList(conn, m, { text, title, sections }) {
  const send = BL.sendButtons || BL.default
  const list = BL.btn?.list
  if (typeof send !== 'function' || typeof list !== 'function') return false
  try {
    await send(conn, m.chat, { text, buttons: [list(title, sections)] }, m)
    return true
  } catch (e) {
    console.error('[دوريات] القائمة فشلت:', e?.message || e)
    return false
  }
}

async function sendWithRefresh(conn, m, text, refreshId) {
  const send = BL.sendButtons || BL.default
  const reply = BL.btn?.reply
  if (typeof send === 'function' && typeof reply === 'function') {
    try {
      await send(conn, m.chat, { text, buttons: [reply('🔄 تحديث', refreshId)] }, m)
      return
    } catch (e) {
      console.error('[دوريات] زرار التحديث فشل:', e?.message || e)
    }
  }
  await conn.sendMessage(m.chat, { text }, { quoted: m })
}

/* ═══════════════ تفاصيل المباراة ═══════════════ */
async function getSummary(slug, id) {
  const hit = cached(`sm:${slug}:${id}`, SUMMARY_TTL)
  if (hit) return hit
  const data = await espn(`/${slug}/summary`, { event: id })
  return store(`sm:${slug}:${id}`, data)
}

function parseEvents(list, teamById) {
  const out = { goals: [], yellows: [], reds: [], subs: [] }
  const seen = new Set()

  for (const k of list || []) {
    const t = String(k.type?.text || k.type?.type || '').toLowerCase()
    const minute = k.clock?.displayValue || k.time?.displayValue || ''
    const team = teamById[String(k.team?.id ?? '')] || k.team?.displayName || ''
    const names = (
      k.participants?.map(p => p.athlete?.displayName) ||
      k.athletesInvolved?.map(a => a.displayName) ||
      []
    ).filter(Boolean)
    const txt = String(k.shortText || k.text || '').replace(/\s+/g, ' ').trim()

    const sig = `${t}|${minute}|${names.join(',')}`
    if (seen.has(sig)) continue
    seen.add(sig)

    const isGoal = k.scoringPlay === true ||
      (/goal/.test(t) && !/kick|no goal|disallow|cancel/.test(t)) ||
      /penalty - scored/.test(t)

    if (isGoal) {
      out.goals.push({
        minute, team,
        player: names[0] || txt || '—',
        own: k.ownGoal === true || /own/.test(t),
        pen: k.penaltyKick === true || /penalty/.test(t)
      })
    } else if (k.redCard === true || /red/.test(t)) {
      out.reds.push({ minute, team, player: names[0] || txt || '—' })
    } else if (k.yellowCard === true || /yellow/.test(t)) {
      out.yellows.push({ minute, team, player: names[0] || txt || '—' })
    } else if (/substitution/.test(t)) {
      out.subs.push({ minute, team, text: txt || names.join(' ↔ ') })
    }
  }
  return out
}

function buildInfo(data) {
  const comp = data?.header?.competitions?.[0]
  if (!comp) throw new Error('بيانات المباراة مش متاحة')

  const cs = comp.competitors || []
  const h = cs.find(c => c.homeAway === 'home') || cs[0]
  const a = cs.find(c => c.homeAway === 'away') || cs[1]
  if (!h || !a) throw new Error('مقدرتش أحدد الفريقين')

  const home = teamInfo(h)
  const away = teamInfo(a)
  const teamById = { [home.id]: home.name, [away.id]: away.name }

  const st = comp.status || {}
  const info = {
    home, away,
    date: comp.date || data.header?.competitions?.[0]?.date,
    state: st.type?.state || 'pre',
    name: st.type?.name || '',
    clock: st.displayClock || '',
    detail: st.type?.detail || st.type?.shortDetail || '',
    venue: data.gameInfo?.venue?.fullName || comp.venue?.fullName || '',
    events: { goals: [], yellows: [], reds: [], subs: [] }
  }

  const list = data.keyEvents?.length ? data.keyEvents : (comp.details || [])
  info.events = parseEvents(list, teamById)
  info.hasEvents = list.length > 0
  return info
}

/* ═══════════════ تنسيق الرسائل ═══════════════ */
const scoreLine = i => {
  let s = `${i.home.name}  *${i.home.score} - ${i.away.score}*  ${i.away.name}`
  if (i.home.shootout !== null && i.away.shootout !== null) {
    s += `\n🎯 ركلات الترجيح: ${i.home.shootout} - ${i.away.shootout}`
  }
  return s
}

const evLine = (emoji, e, extra = '') =>
  `${emoji} ${e.minute ? e.minute + ' ' : ''}*${e.player}*${extra}${e.team ? ` — ${e.team}` : ''}`

function eventsText(i, { withSubs }) {
  const ev = i.events
  const parts = []

  if (ev.goals.length) {
    parts.push('⚽ *الأهداف:*\n' + ev.goals.map(g =>
      evLine('⚽', g, (g.own ? ' (عكسي)' : '') + (g.pen ? ' (ركلة جزاء)' : ''))
    ).join('\n'))
  }
  if (ev.yellows.length) parts.push('🟨 *الإنذارات:*\n' + ev.yellows.map(y => evLine('🟨', y)).join('\n'))
  if (ev.reds.length) parts.push('🟥 *الطرد:*\n' + ev.reds.map(r => evLine('🟥', r)).join('\n'))
  if (withSubs && ev.subs.length) {
    parts.push('🔁 *التبديلات:*\n' + ev.subs.map(s => `🔁 ${s.minute ? s.minute + ' ' : ''}${s.text}${s.team ? ` — ${s.team}` : ''}`).join('\n'))
  }

  if (!parts.length) {
    return i.hasEvents ? 'مفيش أهداف أو إنذارات لسه.' : 'تفاصيل الأحداث مش متاحة حالياً.'
  }
  return parts.join('\n\n')
}

const DIV = '━━━━━━━━━━━━━━'

function textFinished(league, i) {
  return `${league.flag} *${league.name}*\n${DIV}\n✅ *انتهت المباراة*\n\n${scoreLine(i)}\n\n📅 ${fmtDay(i.date)}\n${DIV}\n\n${eventsText(i, { withSubs: false })}\n\n> ${FOOTER}`
}

function textLive(league, i) {
  const minute = /HALFTIME/i.test(i.name)
    ? '⏸ استراحة بين الشوطين'
    : `⏱ الدقيقة ${i.clock || i.detail || '—'}`
  return `${league.flag} *${league.name}*\n${DIV}\n🔴 *مباشر الآن* — ${minute}\n\n${scoreLine(i)}\n${DIV}\n\n${eventsText(i, { withSubs: true })}\n\n> ${FOOTER}`
}

function textUpcoming(league, i) {
  return `${league.flag} *${league.name}*\n${DIV}\n⏳ *المباراة لسه هتتلعب*\n\n${i.home.name}  ⚔️  ${i.away.name}\n\n📅 ${dayLabel(i.date)}\n🕘 الساعة ${fmtTime(i.date)} (بتوقيت القاهرة)${i.venue ? `\n🏟 ${i.venue}` : ''}\n\n> ${FOOTER}`
}

function textDead(league, i) {
  return `${league.flag} *${league.name}*\n${DIV}\n⛔ *المباراة ${/CANCEL/i.test(i.name) ? 'ملغية' : 'مؤجلة'}*\n\n${i.home.name}  ⚔️  ${i.away.name}\n\n> ${FOOTER}`
}

/* ═══════════════ صورة نتيجة المباراة (بينترست + بينج + تحقق من العنوان) ═══════════════ */
// كل مصدر بيرجّع [{ url, text }] — text هو عنوان/وصف الصورة اللي بنتحقق منه

async function pinterestCandidates(query) {
  const data = { options: { query, scope: 'pins', page_size: 40, no_fetch_context_on_resource: false }, context: {} }
  const res = await axios.get('https://www.pinterest.com/resource/BaseSearchResource/get/', {
    params: { source_url: `/search/pins/?q=${query}`, data: JSON.stringify(data), _: Date.now() },
    headers: {
      'User-Agent': UA,
      Accept: 'application/json, text/javascript, */*, q=0.01',
      'Accept-Language': 'en-US,en;q=0.9',
      'X-Requested-With': 'XMLHttpRequest',
      'X-Pinterest-AppState': 'active',
      'X-Pinterest-PWS-Handler': 'www/search/[scope].js'
    },
    timeout: 20000
  })
  const results = res?.data?.resource_response?.data?.results || []
  return results
    .map(p => ({
      url: p?.images?.orig?.url || p?.images?.['736x']?.url,
      text: [p?.title, p?.grid_title, p?.description, p?.seo_alt_text, p?.auto_alt_text, p?.rich_summary?.display_name].filter(Boolean).join(' ')
    }))
    .filter(c => typeof c.url === 'string' && /^https?:\/\//i.test(c.url))
}

async function bingCandidates(query) {
  const res = await axios.get('https://www.bing.com/images/search', {
    params: { q: query, form: 'HDRSC2', first: 1 },
    headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
    timeout: 20000
  })
  const html = String(res.data || '')
  const out = []

  // كل نتيجة فيها attribute اسمه m فيه JSON (murl = رابط الصورة، t = العنوان، desc = الوصف)
  const re = /\sm="(\{[^"]*\})"/g
  let mt
  while ((mt = re.exec(html)) && out.length < 40) {
    try {
      const j = JSON.parse(mt[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'))
      if (j?.murl && /^https?:\/\//i.test(j.murl)) {
        out.push({ url: j.murl, text: [j.t, j.desc, j.purl].filter(Boolean).join(' ') })
      }
    } catch {}
  }

  // احتياطي لو شكل الصفحة اتغير: روابط من غير عناوين
  if (!out.length) {
    const re2 = /murl&quot;:&quot;(.*?)&quot;/g
    while ((mt = re2.exec(html)) && out.length < 15) {
      const u = mt[1].replace(/&amp;/g, '&')
      if (/^https?:\/\//i.test(u)) out.push({ url: u, text: '' })
    }
  }
  return out
}

/* ── التحقق إن الصورة للمباراة دي ── */
const normText = s => String(s || '')
  .toLowerCase()
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9\u0600-\u06FF]+/g, ' ')
  .trim()

const NOISE = new Set(['fc', 'cf', 'ac', 'as', 'sc', 'club', 'de', 'the', 'al'])

function teamInText(nt, team) {
  const full = normText(team.name)
  const short = normText(team.short)
  if (full && nt.includes(full)) return true
  if (short && nt.includes(short)) return true
  // كل كلمات الاسم (غير التافهة) موجودة في النص
  const tokens = full.split(' ').filter(w => w.length >= 3 && !NOISE.has(w))
  return tokens.length > 0 && tokens.every(w => nt.includes(w))
}

function judgeCandidate(c, i, league) {
  const nt = normText(c.text)
  if (!nt) return { ok: false, score: 0 }

  const homeIn = teamInText(nt, i.home)
  const awayIn = teamInText(nt, i.away)
  const scoreRe = new RegExp(`(^|\\s)${i.home.score}\\s*[-–:]?\\s*${i.away.score}(\\s|$)`)
  const rawScore = new RegExp(`${i.home.score}\\s*[-–:]\\s*${i.away.score}`).test(c.text)
  const scoreIn = rawScore || scoreRe.test(nt)

  let score = 0
  if (homeIn) score += 2
  if (awayIn) score += 2
  if (scoreIn) score += 3
  if (/full time|\bft\b|result|final|match day|matchday/.test(nt)) score += 1
  if (nt.includes(normText(league.en))) score += 1

  // نقبل: الفريقين مع بعض، أو فريق واحد مع النتيجة نفسها
  const ok = (homeIn && awayIn) || ((homeIn || awayIn) && scoreIn)
  return { ok, score }
}

async function downloadImage(url) {
  const r = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 25000,
    maxContentLength: 15 * 1024 * 1024,
    headers: { 'User-Agent': UA, Referer: 'https://www.pinterest.com/' }
  })
  const buf = Buffer.from(r.data)
  if (buf.length < 8000) throw new Error('صورة صغيرة')
  return buf
}

async function findMatchImage(i, league) {
  const cacheKey = `img:${i.home.id}:${i.away.id}:${i.date}`
  const hit = cached(cacheKey, IMAGE_TTL)
  if (hit) return hit.buf || null

  const year = new Date(i.date).getUTCFullYear()
  const sc = `${i.home.score}-${i.away.score}`

  const queries = [
    `${i.home.name} ${sc} ${i.away.name} ${league.en} full time`,
    `${i.home.name} vs ${i.away.name} ${sc} ${league.en} ${year}`,
    `${i.home.name} ${i.away.name} ${sc} final score`
  ]

  for (const q of queries) {
    const [pin, bing] = await Promise.all([
      pinterestCandidates(q).catch(e => { console.log('[دوريات] pinterest:', errReason(e)); return [] }),
      bingCandidates(q).catch(e => { console.log('[دوريات] bing:', errReason(e)); return [] })
    ])

    const seen = new Set()
    const all = [...pin, ...bing].filter(c => !seen.has(c.url) && seen.add(c.url))

    const judged = all.map(c => ({ c, ...judgeCandidate(c, i, league) }))
    const good = judged.filter(x => x.ok).sort((a, b) => b.score - a.score)

    console.log(`[دوريات] صورة "${q}" ← ${all.length} نتيجة، ${good.length} مطابقة`)

    const pool = good.length
      ? good
      : (ALLOW_UNVERIFIED ? judged.sort((a, b) => b.score - a.score) : [])

    for (const x of pool.slice(0, 6)) {
      try {
        const buf = await downloadImage(x.c.url)
        console.log(`[دوريات] صورة مختارة (نقاط ${x.score}): ${x.c.text.slice(0, 80)}`)
        store(cacheKey, { buf })
        return buf
      } catch (e) {
        console.log('[دوريات] تحميل صورة فشل:', e?.message)
      }
    }
  }

  store(cacheKey, { buf: null })
  return null
}

/* ═══════════════ الأوامر ═══════════════ */
const resolveLeague = arg => {
  const a = String(arg || '').trim().toLowerCase()
  if (!a) return null
  if (LEAGUES[a]) return a
  if (/^\d+$/.test(a) && KEYS[Number(a) - 1]) return KEYS[Number(a) - 1]
  return null
}

async function cmdLeagues(conn, m, prefix) {
  const rows = KEYS.map(k => ({
    header: `${LEAGUES[k].flag} ${k.toUpperCase()}`,
    title: LEAGUES[k].name,
    id: `${prefix}دوري_مباريات ${k}`
  }))

  const text = `⚽ *الدوريات المتاحة*\n\nاختار الدوري وهجيبلك آخر 10 مباريات وأقرب 10 مباريات جاية، ولو فيه ماتش شغال دلوقتي هيظهر كمان.\n\n> ${FOOTER}`

  const ok = await sendList(conn, m, { text, title: '⚽ اختار الدوري', sections: [{ title: '🏆 الدوريات', rows }] })
  if (ok) return

  const lines = KEYS.map((k, n) => `${n + 1}. ${LEAGUES[k].flag} ${LEAGUES[k].name} ⟶ ${prefix}دوري_مباريات ${k}`)
  await conn.sendMessage(m.chat, { text: `${text}\n\n${lines.join('\n')}` }, { quoted: m })
}

async function cmdMatches(conn, m, prefix, arg) {
  const key = resolveLeague(arg)
  if (!key) return cmdLeagues(conn, m, prefix)
  const league = LEAGUES[key]

  await conn.sendMessage(m.chat, { react: { text: '⏳', key: m.key } }).catch(() => {})

  const fx = await getFixtures(key)
  const total = fx.live.length + fx.done.length + fx.next.length
  if (!total) {
    await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } }).catch(() => {})
    return conn.sendMessage(m.chat, { text: `❌ مفيش مباريات متاحة حالياً لـ ${league.name}.\n\n> ${FOOTER}` }, { quoted: m })
  }

  const ref = []   // للقائمة النصية الاحتياطية
  const row = (e, header) => {
    ref.push({ key, id: e.id })
    return {
      header,
      title: cut(`${e.home.short} - ${e.away.short}`, 40),
      id: `${prefix}ماتش_تفاصيل ${key} ${e.id}`
    }
  }

  const sections = []
  if (fx.live.length) sections.push({ title: '🔴 مباشر الآن', rows: fx.live.map(e => row(e, `🔴 ${e.clock || 'LIVE'} | ${e.home.score}-${e.away.score}`)) })
  if (fx.done.length) sections.push({ title: '✅ آخر المباريات', rows: fx.done.map(e => row(e, `✅ ${e.home.score}-${e.away.score} | ${fmtShortDate(e.date)}`)) })
  if (fx.next.length) sections.push({ title: '⏳ المباريات القادمة', rows: fx.next.map(e => row(e, `⏳ ${fmtShortDate(e.date)} | ${fmtTime(e.date)}`)) })

  global.leagueLists.set(m.chat, ref)

  const text = `${league.flag} *${league.name}*\n\n🔴 مباشر: ${fx.live.length}\n✅ منتهية: ${fx.done.length}\n⏳ قادمة: ${fx.next.length}\n\n👇 اختار مباراة لتفاصيلها\n\n> ${FOOTER}`

  const ok = await sendList(conn, m, { text, title: '📋 اختار مباراة', sections })
  if (!ok) {
    let n = 0
    const lines = []
    for (const [label, arr, f] of [
      ['🔴 مباشر الآن', fx.live, e => `${e.clock || 'LIVE'} | ${e.home.score}-${e.away.score}`],
      ['✅ آخر المباريات', fx.done, e => `${e.home.score}-${e.away.score} | ${fmtShortDate(e.date)}`],
      ['⏳ القادمة', fx.next, e => `${fmtShortDate(e.date)} | ${fmtTime(e.date)}`]
    ]) {
      if (!arr.length) continue
      lines.push(`\n*${label}*`)
      for (const e of arr) lines.push(`${++n}. ${e.home.short} - ${e.away.short} (${f(e)})`)
    }
    await conn.sendMessage(m.chat, {
      text: `${text}\n${lines.join('\n')}\n\nللتفاصيل اكتب: ${prefix}ماتش_تفاصيل <الرقم>`
    }, { quoted: m })
  }

  await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } }).catch(() => {})
}

async function cmdDetails(conn, m, prefix, args) {
  let key, id

  if (args.length >= 2 && LEAGUES[String(args[0]).toLowerCase()]) {
    key = String(args[0]).toLowerCase()
    id = String(args[1])
  } else if (args.length === 1 && /^\d+$/.test(args[0])) {
    const ref = global.leagueLists.get(m.chat)?.[Number(args[0]) - 1]
    if (!ref) return conn.sendMessage(m.chat, { text: `❌ الرقم مش موجود. اكتب ${prefix}دوريات من الأول.` }, { quoted: m })
    key = ref.key
    id = ref.id
  } else {
    return conn.sendMessage(m.chat, { text: `📍 اختار المباراة من القائمة: ${prefix}دوريات` }, { quoted: m })
  }

  const league = LEAGUES[key]
  await conn.sendMessage(m.chat, { react: { text: '⏳', key: m.key } }).catch(() => {})

  const info = buildInfo(await getSummary(league.slug, id))
  const refreshId = `${prefix}ماتش_تفاصيل ${key} ${id}`

  if (/POSTPONED|CANCEL|ABANDON|SUSPEND/i.test(info.name)) {
    await conn.sendMessage(m.chat, { text: textDead(league, info) }, { quoted: m })

  } else if (info.state === 'pre') {
    await conn.sendMessage(m.chat, { text: textUpcoming(league, info) }, { quoted: m })

  } else if (info.state === 'in') {
    // ماتش شغال: نص بس من غير صورة، ومعاه زرار تحديث
    await sendWithRefresh(conn, m, textLive(league, info), refreshId)

  } else {
    // ماتش خلص: صورة (لو لقينا صورة متأكدين إنها للماتش ده) + تفاصيل
    const headline = `${league.flag} *${league.name}*\n✅ انتهت المباراة\n\n${scoreLine(info)}`
    const image = await findMatchImage(info, league).catch(e => { console.log('[دوريات] الصورة فشلت:', e?.message); return null })

    if (image) {
      try {
        await conn.sendMessage(m.chat, { image, caption: headline }, { quoted: m })
      } catch (e) {
        console.error('[دوريات] إرسال الصورة فشل:', e?.message || e)
      }
    }
    await conn.sendMessage(m.chat, { text: textFinished(league, info) }, { quoted: m })
  }

  await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } }).catch(() => {})
}

/* ═══════════════ HANDLER ═══════════════ */
const handler = async (m, { conn, args = [], usedPrefix = '.', command }) => {
  const cmd = String(command || '').replace(/^[.!#/]/, '')
  try {
    if (cmd === 'دوريات') return await cmdLeagues(conn, m, usedPrefix)
    if (cmd === 'دوري_مباريات') return await cmdMatches(conn, m, usedPrefix, args[0])
    if (cmd === 'ماتش_تفاصيل') return await cmdDetails(conn, m, usedPrefix, args)
  } catch (e) {
    console.error('[دوريات] خطأ:', e?.stack || e?.message || e)
    await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } }).catch(() => {})
    const reason = DEBUG ? `\n🔧 السبب: ${errReason(e)}` : ''
    await conn.sendMessage(m.chat, {
      text: `❌ مقدرتش أجيب البيانات دلوقتي، جرّب بعد شوية.${reason}\n\n> ${FOOTER}`
    }, { quoted: m }).catch(() => {})
  }
}

handler.help = ['دوريات']
handler.tags = ['sports']
handler.command = /^(دوريات|دوري_مباريات|ماتش_تفاصيل)$/i

export default handler