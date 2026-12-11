// plugins/adhan.js
import axios from 'axios'
import fs from 'fs'

/* ═══════════════════════════════════════
   𝑺𝑼𝑲𝑼𝑵𝑨 ADHAN
   تنبيه مواعيد الصلاة بتوقيت القاهرة
   .اذان تفعيل | .اذان ايقاف | .اذان تجربة
═══════════════════════════════════════ */

const TZ = 'Africa/Cairo'
const METHOD = 5 // الهيئة المصرية العامة للمساحة

// جروبات ثابتة بتفضل بعد أي Redeploy (شكلها 120363xxxxxxxxxx@g.us)
const DEFAULT_GROUPS = []

// فعّل/اقفل أي صلاة
const PRAYERS = {
  Fajr:    { on: true, name: 'الفجر',  emoji: '🌅' },
  Dhuhr:   { on: true, name: 'الظهر',  emoji: '☀️' },
  Asr:     { on: true, name: 'العصر',  emoji: '🌤' },
  Maghrib: { on: true, name: 'المغرب', emoji: '🌇' },
  Isha:    { on: true, name: 'العشاء', emoji: '🌙' }
}

const FILE = './adhan-groups.json'

/* ───── تخزين الجروبات ───── */
function loadGroups() {
  try {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'))
    return [...new Set([...DEFAULT_GROUPS, ...saved])]
  } catch {
    return [...DEFAULT_GROUPS]
  }
}
function saveGroups(list) {
  try { fs.writeFileSync(FILE, JSON.stringify(list)) } catch (e) {
    console.error('[ADHAN] فشل الحفظ:', e.message)
  }
}

/* ───── وقت القاهرة ───── */
function cairoNow() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(new Date())
  const get = t => parts.find(p => p.type === t).value
  const hh = get('hour') === '24' ? '00' : get('hour')
  return {
    date: `${get('day')}-${get('month')}-${get('year')}`,
    time: `${hh}:${get('minute')}`
  }
}

/* ───── مواقيت اليوم (بتتجاب مرة في اليوم) ───── */
let cache = { date: null, timings: null }

async function getTimings(date) {
  if (cache.date === date && cache.timings) return cache.timings
  const { data } = await axios.get(
    `https://api.aladhan.com/v1/timingsByCity/${date}`,
    { params: { city: 'Cairo', country: 'Egypt', method: METHOD }, timeout: 15000 }
  )
  const raw = data?.data?.timings
  if (!raw) throw new Error('رد المواقيت فاضي')

  const timings = {}
  for (const key of Object.keys(PRAYERS)) {
    const mt = String(raw[key] || '').match(/(\d{1,2}):(\d{2})/)
    if (mt) timings[key] = `${mt[1].padStart(2, '0')}:${mt[2]}`
  }
  cache = { date, timings }
  console.log('[ADHAN] مواقيت', date, JSON.stringify(timings))
  return timings
}

/* ───── الرسالة ───── */
function buildMessage(key) {
  const p = PRAYERS[key]
  return `🕌 ━━━━━━━ ✦ ━━━━━━━ 🕌

${p.emoji} *حَانَ الآنَ مَوْعِدُ صَلَاةِ ${p.name}* ${p.emoji}

❝ إِنَّ الصَّلَاةَ كَانَتْ عَلَى الْمُؤْمِنِينَ كِتَابًا مَّوْقُوتًا ❞

✨ قُومُوا إِلَى صَلَاتِكُمْ يَرْحَمْكُمُ اللَّهُ
🤲 تَقَبَّلَ اللَّهُ طَاعَاتِكُمْ

🕌 ━━━━━━━ ✦ ━━━━━━━ 🕌
> ⛩️ SUKUNA BOT ⛩️`
}

async function sendAdhan(conn, jid, key) {
  try {
    const meta = await conn.groupMetadata(jid)
    const mentions = (meta?.participants || []).map(p => p.id || p.jid).filter(Boolean)
    await conn.sendMessage(jid, { text: buildMessage(key), mentions })
  } catch (e) {
    console.error('[ADHAN] فشل الإرسال لـ', jid, e.message)
  }
}

/* ───── الجدولة ───── */
const sentToday = new Set() // مثال: "11-12-2026:Isha"
let busy = false

async function tick() {
  if (busy) return
  busy = true
  try {
    const conn = globalThis.__adhanConn || globalThis.conn
    if (!conn) return

    const groups = loadGroups()
    if (!groups.length) return

    const { date, time } = cairoNow()
    const timings = await getTimings(date)

    for (const [key, p] of Object.entries(PRAYERS)) {
      if (!p.on || timings[key] !== time) continue
      const id = `${date}:${key}`
      if (sentToday.has(id)) continue
      sentToday.add(id)
      console.log('[ADHAN] حان موعد', p.name, time)

      for (const jid of groups) {
        await sendAdhan(conn, jid, key)
        await new Promise(r => setTimeout(r, 1500)) // فاصل بسيط بين الجروبات
      }
    }

    // تنضيف الأيام القديمة
    for (const id of sentToday) if (!id.startsWith(date)) sentToday.delete(id)
  } catch (e) {
    console.error('[ADHAN TICK ERROR]', e.message)
  } finally {
    busy = false
  }
}

// نلغي التايمر القديم لو البلجن اتعمله reload
if (globalThis.__adhanTimer) clearInterval(globalThis.__adhanTimer)
globalThis.__adhanTimer = setInterval(tick, 20 * 1000)

/* ───── الأمر ───── */
const CMD = '.تذكير-صلاه'

const handler = async (m, { conn, args, isAdmin, isOwner }) => {
  const allowed = m.fromMe || isOwner || isAdmin
  if (!m.isGroup) return conn.sendMessage(m.chat, { text: '📍 الأمر ده بيتكتب جوه الجروب.' }, { quoted: m })
  if (!allowed) return conn.sendMessage(m.chat, { text: '🚫 للمشرفين بس.' }, { quoted: m })

  const action = (args?.[0] || '').trim()
  const groups = loadGroups()
  const on = groups.includes(m.chat)

  if (/^(تفعيل|شغل|on)$/i.test(action)) {
    if (!on) saveGroups([...new Set([...groups, m.chat])])
    return conn.sendMessage(m.chat, { text: '✅ تم تفعيل تذكير مواعيد الصلاة (بتوقيت القاهرة) في الجروب ده.' }, { quoted: m })
  }

  if (/^(ايقاف|إيقاف|وقف|off)$/i.test(action)) {
    saveGroups(groups.filter(g => g !== m.chat))
    return conn.sendMessage(m.chat, { text: '🔕 تم إيقاف تذكير الصلاة في الجروب ده.' }, { quoted: m })
  }

  if (/^(تجربة|تجربه|test)$/i.test(action)) {
    return sendAdhan(conn, m.chat, 'Isha')
  }

  return conn.sendMessage(m.chat, {
    text: `🕌 *تذكير الصلاة* — الحالة: ${on ? '✅ شغال' : '🔕 واقف'}\n\n⟢ ${CMD} تفعيل\n⟢ ${CMD} ايقاف\n⟢ ${CMD} تجربة`
  }, { quoted: m })
}

// بنخزّن الـ conn عشان التايمر يعرف يبعت
handler.before = async function (m, { conn }) {
  if (conn) globalThis.__adhanConn = conn
  return false
}

handler.command = /^(تذكير-صلاه|تذكير-صلاة)$/i
handler.tags = ['group']
handler.help = ['تذكير-صلاه']

export default handler