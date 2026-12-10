// plugins/ai.js  —  مساعد ذكي بيفهم كل أوامر البوت ويشغّلها لوحده (بيستخدم GPTFree)
//
// ai فتح  → يشغّل الـ AI في الشات ده      |  ai قفل → يقفله
// .ذكاء كله → يرد على أي رسالة            |  .ذكاء منشن → يرد بس لو اتنادى (اسم البوت / ai / بوت / ريبلاي عليه)
// .ذكاء → الحالة وعدد الأوامر اللي فاهمها

import fs from 'fs'
import crypto from 'crypto'
import axios from 'axios'
import { proto } from '@whiskeysockets/baileys'

const BOT_NAME = process.env.AI_BOT_NAME || 'سوكونا'
const PREFIX = process.env.AI_PREFIX || '.'
const DB_FILE = './data/ai-chat.json'
const FAKE = 'AIX_'

// ───────── GPTFree ─────────
const API_KEY = 'AIzaSyBdU-Np8RSh1tPSsPOWg3qIm6PnVK5PQb4'
const BASE_URL = 'https://us-central1-gptfree-2.cloudfunctions.net/agent_stream'
let cachedToken = null
let cachedTokenExpiry = 0

async function getFirebaseToken(force = false) {
  if (!force && cachedToken && Date.now() < cachedTokenExpiry) return cachedToken
  try {
    const res = await axios.post(
      `https://www.googleapis.com/identitytoolkit/v3/relyingparty/signupNewUser?key=${API_KEY}`,
      { returnSecureToken: true },
      {
        timeout: 30000, validateStatus: () => true,
        headers: { 'Content-Type': 'application/json', 'Origin': 'https://gptfree.com', 'Referer': 'https://gptfree.com/' }
      }
    )
    if (res.data?.idToken) {
      cachedToken = res.data.idToken
      cachedTokenExpiry = Date.now() + 3000000
      return cachedToken
    }
  } catch {}
  return ''
}

function parseSSE(rawBody) {
  let answer = '', event = ''
  for (const line of rawBody.split(/\r?\n/)) {
    const clean = line.trim()
    if (clean.startsWith('event:')) { event = clean.replace('event:', '').trim(); continue }
    if (!clean.startsWith('data:')) continue
    const raw = clean.replace(/^data:\s*/, '').trim()
    if (!raw || raw === '[DONE]' || raw === '{}') continue
    try {
      const json = JSON.parse(raw)
      if (event === 'result' && json.response) answer = json.response
    } catch {}
  }
  return answer.trim()
}

async function askOnce(prompt, token) {
  const res = await axios.post(BASE_URL, { message: prompt }, {
    timeout: 90000, responseType: 'stream', validateStatus: () => true,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Mobile Safari/537.36',
      'Content-Type': 'application/json', 'Accept': 'text/event-stream',
      'Authorization': `Bearer ${token}`, 'Origin': 'https://gptfree.com', 'Referer': 'https://gptfree.com/'
    }
  })
  let rawBody = ''
  res.data.setEncoding('utf8')
  res.data.on('data', c => { rawBody += c })
  return await new Promise(resolve => {
    res.data.on('end', () => resolve(parseSSE(rawBody)))
    res.data.on('error', () => resolve(''))
  })
}

async function askGPTFree(prompt) {
  for (let i = 0; i < 2; i++) {
    const token = await getFirebaseToken(i > 0)
    if (!token) continue
    try {
      const ans = await askOnce(prompt, token)
      if (ans) return ans
    } catch {}
  }
  throw new Error('GPTFree مردش')
}

// ───────── إعدادات الأوامر ─────────
// أوامر مش عايزها تتنفذ من الـ AI أبدًا
const BLOCK = new Set(['$', '>', '=>', 'بانشات', 'جلسة', 'eval', 'exec', 'restart', 'ريستارت', 'ai', 'جبتي', 'شات', 'ذكاء', 'aistatus'])

// وصف يدوي للأوامر (اختياري، بيحسّن الفهم جدًا) — اسم الأمر : وصفه
const DESCS = {
  'يوتيوب': 'تحميل/تشغيل أغنية أو فيديو من يوتيوب بالاسم (الباراميتر: اسم الأغنية أو الفيديو)',
  'apk': 'تحميل تطبيقات وألعاب APK مثل efootball (الباراميتر: اسم التطبيق)',
  'اذان': 'مواعيد الصلاة (الظهر، العصر، المغرب، العشاء، الفجر)',
  // 'اسم_الامر': 'وصفه',
}

// ───────── تخزين ─────────
let DB = { chats: {} }
try { DB = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) } catch {}
const save = () => { try { fs.mkdirSync('./data', { recursive: true }); fs.writeFileSync(DB_FILE, JSON.stringify(DB)) } catch {} }

const history = new Map()   // chat -> [{role, content}]
const queues = new Map()    // chat -> {p, n}
const lastUse = new Map()   // user -> ts

// ───────── كتالوج الأوامر (بيتبني تلقائي من البلجنز) ─────────
function cmdNames(p) {
  let c = p.command
  if (typeof c === 'string') return [c]
  if (Array.isArray(c)) return c.filter(x => typeof x === 'string')
  if (c instanceof RegExp) {
    const mt = c.source.match(/^\^?\(?(?:\?:)?([\w؀-ۿ|_-]+)\)?\$?$/)
    if (mt) return mt[1].split('|').filter(Boolean)
  }
  return []
}

const catCache = {}
function buildCatalog(isOwner) {
  const key = isOwner ? 'o' : 'u'
  const c = catCache[key]
  if (c && Date.now() - c.t < 60000) return c
  const lines = [], map = new Map()
  for (const [file, p] of Object.entries(global.plugins || {})) {
    if (!p || p.disabled) continue
    if (!isOwner && (p.rowner || p.owner || p.mods || p.premium)) continue
    const names = cmdNames(p)
    if (!names.length || names.some(n => BLOCK.has(n.toLowerCase()))) continue
    const help = [].concat(p.help || []).filter(x => typeof x === 'string').join(' | ')
    const tags = [].concat(p.tags || []).filter(x => typeof x === 'string').join(',')
    const base = file.replace(/\.js$/i, '').split('/').pop()
    const desc = (names.map(n => DESCS[n]).find(Boolean) || help || '').replace(/\s+/g, ' ').slice(0, 110)
    const extra = []
    if (tags) extra.push(`[${tags}]`)
    if (!names.includes(base)) extra.push(`(ملف: ${base})`)
    lines.push(`- ${names[0]}${names.length > 1 ? ` | ${names.slice(1, 4).join(' | ')}` : ''}${desc ? ' : ' + desc : ''} ${extra.join(' ')}`.trim())
    for (const n of names) map.set(n.toLowerCase(), names[0])
    if (lines.length >= 400) break
  }
  return (catCache[key] = { t: Date.now(), text: lines.join('\n'), map })
}

// ───────── البرومبت ─────────
function buildPrompt(catalog, h, userText) {
  const hist = h.map(x => `${x.role === 'user' ? 'المستخدم' : BOT_NAME}: ${x.content}`).join('\n')
  return `أنت «${BOT_NAME}»، بوت واتساب مصري خفيف الدم بتتكلم بالعامية المصرية وردودك قصيرة (جملتين تلاتة بالكتير).
عندك أوامر جاهزة في البوت (القائمة تحت). مهمتك تفهم المعنى مش الكلمة بس، وتختار أنسب أمر:
- لو المستخدم طلب حاجة أمر بينفذها (أغنية، صوت، فيديو، تحميل، تطبيق أو لعبة، مواعيد صلاة، ستيكر، صورة، لعبة، معلومات...) اختار الأمر المناسب من القائمة بحسب وصفه واستخرج الباراميتر فقط (زي اسم الأغنية أو التطبيق) من غير كلمات الطلب زي "هاتلي" و"نزلي" و"عايز".
- اسم الأمر لازم يكون منسوخ بالظبط من القائمة (الاسم الأول أو أي اسم بديل).
- لو الأمر محتاج باراميتر والمستخدم مقالوش، اسأله عليه بـ chat.
- لو سأل "بتعمل إيه" أو "إيه أوامرك" لخّص له أهم الحاجات اللي بتعملها من القائمة في سطرين بـ chat.
- لو مفيش أمر مناسب أو الكلام دردشة عادية، رد بنفسك بـ chat. متخترعش أوامر مش في القائمة.

شكل الرد: JSON فقط بدون أي نص بره منه وبدون \`\`\`، بأحد الشكلين:
{"action":"chat","reply":"ردك هنا"}
{"action":"command","command":"اسم الأمر","args":"الباراميتر أو فاضي","reply":"جملة قصيرة اختيارية قبل التنفيذ"}

الأوامر المتاحة:
${catalog}

${hist ? `المحادثة السابقة:\n${hist}\n\n` : ''}رسالة المستخدم الجديدة:
${userText}

رد بـ JSON فقط:`
}

function parseAI(raw) {
  const s = String(raw)
  const mt = s.match(/\{[\s\S]*\}/)
  if (mt) { try { return JSON.parse(mt[0]) } catch {} }
  const rp = s.match(/"reply"\s*:\s*"([\s\S]*?)"\s*[,}]/)
  if (rp) return { action: 'chat', reply: rp[1] }
  return { action: 'chat', reply: s.replace(/```(json)?/g, '').trim() }
}

function resolveCommand(cat, name) {
  const n = String(name || '').replace(/^[.!#/]/, '').trim().toLowerCase()
  return cat.map.get(n) || cat.map.get(n.split(/\s+/)[0])
}

// ───────── تنفيذ أمر ─────────
function fire(conn, m, text) {
  const key = {
    remoteJid: m.chat, fromMe: false,
    id: FAKE + crypto.randomBytes(8).toString('hex').toUpperCase(),
    ...(m.isGroup ? { participant: m.key?.participant || m.sender } : {})
  }
  const qm = m.quoted?.fakeObj?.message
  const message = qm
    ? { extendedTextMessage: { text, contextInfo: { stanzaId: m.quoted.id || m.quoted.key?.id, participant: m.quoted.sender, quotedMessage: qm } } }
    : { conversation: text }
  const web = proto.WebMessageInfo.fromObject({
    key, message, pushName: m.pushName || m.name || '', messageTimestamp: Math.floor(Date.now() / 1000)
  })
  const upsert = { messages: [web], type: 'notify' }
  try { conn.ev.emit('messages.upsert', upsert) }
  catch { conn.handler?.call(conn, upsert) }
}

// ───────── صلاحيات ─────────
async function canToggle(m, conn, isOwner) {
  if (isOwner) return true
  if (!m.isGroup) return true
  try {
    const md = await conn.groupMetadata(m.chat)
    const me = [m.sender, m.key?.participant].filter(Boolean)
    const p = md.participants.find(x => [x.id, x.jid, x.lid, x.phoneNumber].some(v => v && me.includes(v)))
    return !!p?.admin
  } catch { return false }
}

function checkOwner(m) {
  if (m.fromMe) return true
  const num = (m.sender || '').split('@')[0]
  return (global.owner || []).some(o => String(Array.isArray(o) ? o[0] : o).replace(/\D/g, '') === num)
}

// ───────── المعالجة ─────────
async function process_(conn, m, isOwner) {
  const chat = m.chat
  const cat = buildCatalog(isOwner)
  const h = history.get(chat) || []
  let userText = `${m.pushName || m.name || 'مستخدم'}: ${m.text}`
  if (m.quoted?.text) userText += `\n(رد على رسالة: ${String(m.quoted.text).slice(0, 200)})`

  try { await conn.sendPresenceUpdate('composing', chat) } catch {}
  const raw = await askGPTFree(buildPrompt(cat.text, h, userText))
  const out = parseAI(raw)

  let remember = ''
  if (out.action === 'command' && out.command) {
    const canon = resolveCommand(cat, out.command)
    if (canon) {
      if (out.reply) await conn.sendMessage(chat, { text: String(out.reply) }, { quoted: m })
      const args = String(out.args || '').trim()
      fire(conn, m, `${PREFIX}${canon}${args ? ' ' + args : ''}`)
      remember = `${out.reply ? out.reply + ' ' : ''}[نفّذت ${PREFIX}${canon}${args ? ' ' + args : ''}]`
    } else {
      remember = out.reply || 'مقدرتش أنفذ الطلب ده.'
      await conn.sendMessage(chat, { text: String(remember) }, { quoted: m })
    }
  } else {
    remember = out.reply || '...'
    await conn.sendMessage(chat, { text: String(remember) }, { quoted: m })
  }

  h.push({ role: 'user', content: userText }, { role: 'assistant', content: String(remember) })
  while (h.length > 10) h.shift()
  history.set(chat, h)
}

function enqueue(chat, fn) {
  const q = queues.get(chat) || { p: Promise.resolve(), n: 0 }
  if (q.n >= 3) return
  q.n++
  q.p = q.p.then(fn).catch(e => console.error('[AI]', e?.message || e)).finally(() => { q.n-- })
  queues.set(chat, q)
}

// ───────── before: كل رسالة ─────────
export async function before(m, { conn }) {
  try {
    if (!m.text || m.fromMe || m.isBaileys) return
    if (String(m.id || '').startsWith(FAKE)) return
    if (global.isBannedChat?.(m.chat)) return

    const isOwner = checkOwner(m)

    const t = m.text.trim().match(/^ai\s+(فتح|قفل|on|off)$/i)
    if (t) {
      if (!(await canToggle(m, conn, isOwner))) return conn.sendMessage(m.chat, { text: '❌ للأدمن بس.' }, { quoted: m })
      const on = /فتح|on/i.test(t[1])
      DB.chats[m.chat] = { ...(DB.chats[m.chat] || { mode: 'all' }), on }
      save()
      if (!on) history.delete(m.chat)
      return conn.sendMessage(m.chat, { text: on ? '✅ الـ AI اتفتح هنا 🤖' : '🔒 الـ AI اتقفل.' }, { quoted: m })
    }

    const cfg = DB.chats[m.chat]
    if (!cfg?.on) return
    if (/^[.!#\/$>=]/.test(m.text.trim())) return
    if (m.text.trim().length < 2) return

    if (cfg.mode === 'mention') {
      const meJ = conn.user?.jid || conn.user?.id || ''
      const meNum = meJ.split(':')[0].split('@')[0]
      const called = new RegExp(`(^|\\s)(ai|بوت|${BOT_NAME})(\\s|$|[،,!؟?])`, 'i').test(m.text)
      const mentioned = (m.mentionedJid || []).some(j => j.split('@')[0] === meNum)
      const replied = m.quoted && (m.quoted.sender || '').split('@')[0] === meNum
      if (!called && !mentioned && !replied) return
    }

    const now = Date.now()
    if (now - (lastUse.get(m.sender) || 0) < 2500) return
    lastUse.set(m.sender, now)

    enqueue(m.chat, () => process_(conn, m, isOwner))
  } catch (e) { console.error('[AI] before:', e?.message || e) }
}

// ───────── .ذكاء (حالة / وضع) ─────────
const handler = async (m, { conn, args }) => {
  const cfg = DB.chats[m.chat] || { on: false, mode: 'all' }
  const a = (args[0] || '').toLowerCase()
  if (['كله', 'all', 'منشن', 'mention'].includes(a)) {
    if (!(await canToggle(m, conn, checkOwner(m)))) return m.reply('❌ للأدمن بس.')
    cfg.mode = ['كله', 'all'].includes(a) ? 'all' : 'mention'
    DB.chats[m.chat] = cfg; save()
    return m.reply(cfg.mode === 'all' ? '✅ هرد على كل الرسايل.' : '✅ هرد بس لو اتنادى عليا.')
  }
  const cat = buildCatalog(checkOwner(m))
  m.reply(`🤖 *AI* ${cfg.on ? 'شغال ✅' : 'مقفول 🔒'}\nالوضع: ${cfg.mode === 'mention' ? 'منشن' : 'كله'}\nأوامر فاهمها: ${cat.map.size}\n\n• ai فتح / ai قفل\n• ${PREFIX}ذكاء كله / ${PREFIX}ذكاء منشن`)
}
handler.help = ['ذكاء']
handler.tags = ['main']
handler.command = /^(ذكاء|aistatus)$/i
export default handler