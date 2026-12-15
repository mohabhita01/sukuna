// plugins/menu.js
// ⛩️ SUKUNA BOT — القائمة التفاعلية (نفس شكل قائمة ORVA)
// الأقسام بتتولد تلقائي من البلجنز (handler.tags) وأي أمر جديد بيظهر لوحده.

import fs from 'fs'
import path from 'path'
import axios from 'axios'
import { performance } from 'node:perf_hooks'
import * as _baileys from '@whiskeysockets/baileys'

const B = _baileys.generateWAMessageFromContent ? _baileys : (_baileys.default || _baileys)
const { generateWAMessageFromContent } = B

/* ═══════════════ الإعدادات ═══════════════ */
const EMOJI = '⛩️'
const BOT_NAME = '𝑺𝑼𝑲𝑼𝑵𝑨 𝑩𝑶𝑻'
const FOOTER = '⛩️ SUKUNA BOT ⛩️'
const CHANNEL_URL = 'https://whatsapp.com/channel/0029VbBilcVAO7RNV5OlOI0j'
const TZ = 'Africa/Cairo'

// رابط صورة البانر اللي بتظهر فوق القائمة (jpg/png). لو سبته فاضي هيدوّر على media/menu.jpg،
// ولو مفيش القائمة بتظهر من غير صورة. (الفيديو mp4 مينفعش هنا)
const MENU_IMAGE = ''
const LOCAL_IMAGE = path.join(process.cwd(), 'media', 'menu.jpg')

const USE_QUOTE_HEADER = true   // الشريط الصغير فوق الصورة (رسالة مقتبسة باسم البوت)

// أوامر داخلية ومش لازم تظهر في القائمة
const HIDDEN = new Set([
  'menu', 'اوامر', 'القائمة', 'منيو', 'الاوامر', 'menu_category', 'menu_all',
  'قناة_المطور', 'قائمة_الاقسام',
  'لقب_تاكيد', 'لقب_حذف', 'لقب_تغيير', 'دوري_مباريات', 'ماتش_تفاصيل', 'تحميل_خلفية'
])

// الأقسام: [إيموجي, الاسم]
const CATEGORIES = {
  main: ['🏠', 'الرئيسية'],
  owner: ['👑', 'المطور'],
  admin: ['👮‍♂️', 'المشرفين'],
  group: ['👥', 'الجروبات'],
  groups: ['👥', 'الجروبات'],
  ai: ['🤖', 'الذكاء الاصطناعي'],
  downloader: ['📥', 'التحميل'],
  download: ['📥', 'التحميل'],
  tools: ['🧰', 'الأدوات'],
  tool: ['🧰', 'الأدوات'],
  sports: ['⚽', 'الرياضة'],
  anime: ['🎌', 'الأنمي'],
  fun: ['😈', 'التسلية'],
  game: ['🎮', 'الألعاب'],
  games: ['🎮', 'الألعاب'],
  economy: ['💰', 'الاقتصاد'],
  islam: ['🕌', 'الدين'],
  religion: ['🕌', 'الدين'],
  sticker: ['🎨', 'الملصقات'],
  image: ['🖼️', 'الصور'],
  images: ['🖼️', 'الصور'],
  search: ['🔎', 'البحث'],
  security: ['🛡️', 'الحماية'],
  protection: ['🛡️', 'الحماية'],
  info: ['📚', 'المعلومات'],
  convert: ['🔄', 'التحويل'],
  music: ['🎵', 'الموسيقى'],
  other: ['✨', 'متنوع']
}
// ترتيب ظهور الأقسام (اللي مش هنا بيتحط بعدهم أبجدياً)
const ORDER = ['main', 'ai', 'downloader', 'download', 'sports', 'game', 'games', 'fun', 'anime', 'group', 'admin', 'tools', 'owner']

const catIcon = c => CATEGORIES[c]?.[0] || '✦'
const catName = c => CATEGORIES[c]?.[1] || c
const catLabel = c => `${catIcon(c)} ${catName(c)}`

/* ═══════════════ أدوات ═══════════════ */
const clean = v => String(v || '').replace(/\s{2,}/g, ' ').trim()
const cutText = (v, max) => Array.from(String(v || '')).slice(0, max).join('')
const rid = (p = 'btn') => `${p}_${Math.random().toString(36).slice(2, 9)}`

/* ═══════════════ قراءة الأوامر من global.plugins ═══════════════ */
function fromRegex(re) {
  let s = re.source.replace(/^\^/, '').replace(/\$$/, '')
  s = s.replace(/^\((?:\?:)?/, '').replace(/\)$/, '')
  return s.split('|')
    .map(x => x.replace(/\\(.)/g, '$1').trim())
    .filter(x => x && /^[^\s()\[\]*+?{}\\^$|]+$/.test(x))
}

function commandNames(p) {
  const c = p?.command
  if (typeof c === 'string') return [c]
  if (Array.isArray(c)) return c.filter(x => typeof x === 'string')
  if (c instanceof RegExp) return fromRegex(c)
  return []
}

function describe(p, primary) {
  if (p.description) return clean(p.description)
  const help = [].concat(p.help || []).map(String).map(clean).find(Boolean)
  return help && help !== primary ? help : ''
}

function getCategories() {
  const cats = {}
  const seen = new Set()

  for (const [file, p] of Object.entries(global.plugins || {})) {
    if (!p || p.hidden || p.disabled) continue

    const names = commandNames(p).filter(n => !HIDDEN.has(n.toLowerCase()) && !n.startsWith('_'))
    if (!names.length) continue

    const primary = names[0]
    const k = primary.toLowerCase()
    if (seen.has(k)) continue
    seen.add(k)

    const tag = String((Array.isArray(p.tags) ? p.tags[0] : p.tags) || 'other').toLowerCase()
    ;(cats[tag] ||= []).push({
      command: primary,
      aliases: names.slice(1, 3),
      description: describe(p, primary),
      file
    })
  }

  for (const c of Object.keys(cats)) cats[c].sort((a, b) => a.command.localeCompare(b.command))
  return cats
}

function sortedNames(cats) {
  return Object.keys(cats).sort((a, b) => {
    const ia = ORDER.indexOf(a), ib = ORDER.indexOf(b)
    if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib)
    return a.localeCompare(b)
  })
}

/* ═══════════════ الصورة ═══════════════ */
let sharpLib = null
async function getSharp() {
  if (!sharpLib) sharpLib = (await import('sharp')).default
  return sharpLib
}

let cachedThumb = null
async function getThumb() {
  if (cachedThumb) return cachedThumb
  try {
    let raw = null
    if (MENU_IMAGE) {
      const r = await axios.get(MENU_IMAGE, { responseType: 'arraybuffer', timeout: 15000, headers: { 'User-Agent': 'Mozilla/5.0' } })
      raw = Buffer.from(r.data)
    } else if (fs.existsSync(LOCAL_IMAGE)) {
      raw = fs.readFileSync(LOCAL_IMAGE)
    }
    if (!raw?.length) return null

    try {
      const sharp = await getSharp()
      cachedThumb = await sharp(raw).rotate().resize(600, 300, { fit: 'cover', position: 'center' }).jpeg({ quality: 80 }).toBuffer()
    } catch (e) {
      console.log('[menu] sharp:', e?.message)
      cachedThumb = raw
    }
    return cachedThumb
  } catch (e) {
    console.error('[menu] الصورة فشلت:', e?.message)
    return null
  }
}

/* ═══════════════ إرسال الرسالة بالأزرار ═══════════════ */
function toLegacyButton(b) {
  if (b.type === 'list') {
    return {
      buttonId: rid('list'),
      buttonText: { displayText: b.text },
      type: 1,
      nativeFlowInfo: { name: 'single_select', paramsJson: b.paramsJson }
    }
  }
  return { buttonId: String(b.id), buttonText: { displayText: b.text }, type: 1 }
}

function fakeQuote(conn) {
  return {
    key: { participant: '0@s.whatsapp.net', fromMe: false, id: 'SUKUNA_MENU' },
    message: { locationMessage: { name: `${BOT_NAME} ${EMOJI}`, address: BOT_NAME } },
    participant: '0@s.whatsapp.net'
  }
}

async function sendMenuButtons(conn, jid, { text, footer, buttons, title }, m) {
  const thumb = await getThumb()

  const content = {
    buttonsMessage: {
      contentText: text,
      footerText: footer,
      viewOnce: true,
      contextInfo: {},
      buttons: buttons.map(toLegacyButton),
      ...(thumb
        ? {
            headerType: 6,
            locationMessage: {
              degreesLatitude: 0,
              degreesLongitude: 0,
              name: title || BOT_NAME,
              address: BOT_NAME,
              jpegThumbnail: thumb
            }
          }
        : { headerType: 1 })
    }
  }

  const biz = {
    tag: 'biz', attrs: {},
    content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }]
  }

  const build = opts => generateWAMessageFromContent(jid, content, { userJid: conn.user?.id || conn.user?.jid, ...opts })
  const relay = async msg => {
    await conn.relayMessage(msg.key.remoteJid || jid, msg.message, { messageId: msg.key.id, additionalNodes: [biz] })
    return msg
  }

  if (USE_QUOTE_HEADER) {
    try { return await relay(build({ quoted: fakeQuote(conn) })) }
    catch (e) { console.error('[menu] الإرسال بالشريط فشل:', e?.message || e) }
  }
  try { return await relay(build({ quoted: m })) }
  catch (e) {
    console.error('[menu] الإرسال مع quoted فشل:', e?.message || e)
    return await relay(build({}))
  }
}

/* ═══════════════ القوايم ═══════════════ */
function buildSections(rows, title) {
  const sections = []
  for (let i = 0; i < rows.length; i += 25) {
    const page = i / 25 + 1
    sections.push({ title: cutText(page === 1 ? title : `${title} ${page}`, 24), rows: rows.slice(i, i + 25) })
  }
  return sections
}

const makeRow = (id, title, description = '') => ({
  title: cutText(clean(title), 24),
  description: cutText(clean(description), 72),
  id: String(id)
})

function pickName(conn, m) {
  try {
    return clean(m.pushName || m.name || conn.getName?.(m.sender) || 'ضيف') || 'ضيف'
  } catch {
    return 'ضيف'
  }
}

async function mainMenu(conn, m, prefix) {
  const started = performance.now()

  const cats = getCategories()
  const names = sortedNames(cats)
  const total = names.reduce((n, c) => n + cats[c].length, 0)

  if (!total) return conn.sendMessage(m.chat, { text: '⚠️ مفيش أوامر متحملة.' }, { quoted: m })

  const now = new Date()
  const date = now.toLocaleDateString('ar-EG', { timeZone: TZ, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
  const time = now.toLocaleTimeString('ar-EG', { timeZone: TZ })
  const up = Math.floor(process.uptime())
  const uptime = [Math.floor(up / 3600), Math.floor((up % 3600) / 60), up % 60].map(n => String(n).padStart(2, '0')).join(':')
  const speed = (performance.now() - started).toFixed(0)

  const body =
    `${EMOJI} *SUKUNA BOT*\n\n` +
    `👤 *المستخدم:* ${pickName(conn, m)}\n` +
    `📅 *التاريخ:* ${date}\n` +
    `⌛ *الوقت:* ${time}\n\n` +
    `⏳ *التشغيل:* ${uptime}\n` +
    `📚 *الأوامر:* ${total}\n` +
    `📂 *الأقسام:* ${names.length}\n` +
    `⚡ *الاستجابة:* ${speed}ms\n\n` +
    `👇 اختر القسم من الزر بالأسفل.`

  const rows = names.map(c => makeRow(`${prefix}menu_category ${c}`, catLabel(c), `${cats[c].length} أمر`))
  rows.push(makeRow(`${prefix}menu_all`, '📋 كل الأوامر', `${total} أمر`))
  rows.push(makeRow(`${prefix}ق22`, '🤖 البوتات الفرعية', 'تنصيب بوت فرعي'))

  await sendMenuButtons(conn, m.chat, {
    title: `${EMOJI} SUKUNA BOT`,
    text: body,
    footer: `⚡ ${BOT_NAME}`,
    buttons: [
      { type: 'list', text: '🗂️ الأقسام', paramsJson: JSON.stringify({ title: 'اختر القسم', sections: buildSections(rows, '🗂️ الأقسام') }) },
      { type: 'reply', text: '👨‍💻 المطور', id: `${prefix}تواصل` },
      { type: 'reply', text: '📢 القناة', id: `${prefix}قناة_المطور` }
    ]
  }, m)
}

/* ═══════════════ نص الأقسام وكل الأوامر ═══════════════ */
function splitBlocks(blocks, limit = 3000) {
  const chunks = []
  let cur = ''
  for (const b of blocks) {
    if (cur && cur.length + b.length > limit) { chunks.push(cur); cur = '' }
    cur += b
  }
  if (cur) chunks.push(cur)
  return chunks
}

const cmdBlock = (i, prefix) =>
  `• *${prefix}${i.command}*${i.aliases.length ? ` (${i.aliases.map(a => prefix + a).join('، ')})` : ''}` +
  `${i.description ? `\n   ↳ ${cutText(i.description, 80)}` : ''}\n\n`

async function categoryMenu(conn, m, prefix, category) {
  const cats = getCategories()
  const real = Object.keys(cats).find(k => k.toLowerCase() === String(category || '').toLowerCase())

  if (!real) return conn.sendMessage(m.chat, { text: `❌ القسم ده مش موجود. اكتب ${prefix}menu` }, { quoted: m })

  const list = cats[real]
  const header = `${EMOJI} *${catLabel(real)}*\n\n📚 *الأوامر:* ${list.length}\n\n`
  const footer = `🏠 اكتب ${prefix}menu للرجوع للقائمة الرئيسية\n\n> ${FOOTER}`
  const chunks = splitBlocks(list.map(i => cmdBlock(i, prefix)))

  for (let i = 0; i < chunks.length; i++) {
    const text = (i === 0 ? header : '') + chunks[i] + (i === chunks.length - 1 ? footer : '')
    await conn.sendMessage(m.chat, { text: text.trimEnd() }, { quoted: m })
  }
}

async function allCommands(conn, m, prefix) {
  const cats = getCategories()
  const names = sortedNames(cats)
  const total = names.reduce((n, c) => n + cats[c].length, 0)

  const blocks = [`${EMOJI} *كل الأوامر*\n\n📚 *الإجمالي:* ${total}\n\n`]
  for (const c of names) {
    blocks.push(`*${catLabel(c)}* (${cats[c].length})\n`)
    blocks.push(cats[c].map(i => `${prefix}${i.command}`).join(' • ') + '\n\n')
  }
  blocks.push(`🏠 اكتب ${prefix}menu للرجوع للقائمة الرئيسية\n\n> ${FOOTER}`)

  for (const chunk of splitBlocks(blocks)) {
    await conn.sendMessage(m.chat, { text: chunk.trimEnd() }, { quoted: m })
  }
}

async function channelInfo(conn, m) {
  await conn.sendMessage(m.chat, {
    text: `${EMOJI} *${BOT_NAME}*\n\n📢 *القناة الرسمية:*\n${CHANNEL_URL}\n\n> ${FOOTER}`
  }, { quoted: m })
}

/* ═══════════════ HANDLER ═══════════════ */
const handler = async (m, { conn, args = [], usedPrefix = '.', command }) => {
  const cmd = String(command || '').replace(/^[.!#/]/, '').toLowerCase()

  try {
    if (cmd === 'menu_category') return await categoryMenu(conn, m, usedPrefix, args[0])
    if (cmd === 'menu_all') return await allCommands(conn, m, usedPrefix)
    if (cmd === 'قناة_المطور') return await channelInfo(conn, m)

    // القائمة الرئيسية (menu / اوامر / القائمة / منيو / الاوامر)
    await conn.sendMessage(m.chat, { react: { text: '⏳', key: m.key } }).catch(() => {})
    try {
      await mainMenu(conn, m, usedPrefix)
    } catch (e) {
      // احتياطي: قائمة نصية لو الأزرار فشلت
      console.error('[menu] الأزرار فشلت، هبعت نص:', e?.stack || e)
      const cats = getCategories()
      const lines = sortedNames(cats).map(c => `${catLabel(c)} ⟶ ${usedPrefix}menu_category ${c}`)
      await conn.sendMessage(m.chat, {
        text: `${EMOJI} *SUKUNA BOT*\n\n${lines.join('\n')}\n\n📋 ${usedPrefix}menu_all\n\n> ${FOOTER}`
      }, { quoted: m })
    }
    await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } }).catch(() => {})

  } catch (e) {
    console.error('[menu] خطأ:', e?.stack || e)
    await conn.sendMessage(m.chat, { text: `❌ خطأ في القائمة\n${String(e?.message || e)}` }, { quoted: m }).catch(() => {})
  }
}

handler.help = ['menu', 'اوامر']
handler.tags = ['main']
handler.command = /^(menu|اوامر|الاوامر|القائمة|منيو|menu_category|menu_all|قناة_المطور|قائمة_الاقسام)$/i

export default handler