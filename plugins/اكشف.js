/**
 * plugins/اكشف.js
 * يحفظ الرسايل اللي اتمسحت ويعرضها بالأمر .اكشف
 * .اكشف                 → آخر الرسايل المحذوفة في الشات (كل رسالة باسم صاحبها)
 * .اكشف @شخص            → المحذوف بتاع الشخص المنشن بس (ينفع أكتر من واحد)
 * .اكشف (رد على رسالته)  → المحذوف بتاع اللي رديت عليه بس
 * بيدعم: نص، صور، فيديو، ستيكرات، رسايل صوتية، (والباقي بيظهر كتسمية)
 */

import * as _baileys from '@whiskeysockets/baileys'

const B = _baileys.downloadMediaMessage ? _baileys : (_baileys.default || _baileys)

if (!global._deletedMsgs) global._deletedMsgs = {}
if (!global._msgCache)    global._msgCache    = {}

const MAX = 50                       // أقصى محذوفات محفوظة لكل شات
const LIMIT = 10                     // كام رسالة تتعرض في الأمر
const CACHE_MAX = 300                // أقصى رسايل في الكاش
const MAX_MEDIA_BYTES = 20 * 1024 * 1024  // مش بنخزّن ميديا أكبر من كده

// رقم بدون @ ولا :device، عشان نقارن بثبات
function num(jid) {
  if (!jid) return ''
  return String(jid).replace(/^.*?(\d+)(?::\d+)?@.*$/, '$1')
}

// واتساب بقى بيدّي نفس الشخص رقمين مختلفين: رقم الهاتف العادي ورقم الخصوصية @lid،
// ودول مش نفس الأرقام فمينفعش نستنتج واحد من التاني رياضيًا.
// فبنبني خريطة ربط بين الاتنين من أي رسالة فيها الشكلين مع بعض، ومن بيانات الجروب،
// وبعدين أي مقارنة بتوسّع كل رقم لكل مرادفاته المعروفة.
if (!global._lidMap) global._lidMap = new Map() // num -> Set(نفس الشخص)

function linkIdentities(jids) {
  const nums = [...new Set(jids.filter(Boolean).map(num).filter(Boolean))]
  if (nums.length < 2) return
  const group = new Set(nums)
  for (const n of nums) {
    const known = global._lidMap.get(n)
    if (known) for (const k of known) group.add(k)
  }
  for (const n of group) global._lidMap.set(n, group)
}

// وسّع مجموعة أرقام بكل المرادفات المعروفة
function expand(nums) {
  const out = new Set(nums.filter(Boolean))
  for (const n of [...out]) {
    const known = global._lidMap.get(n)
    if (known) for (const k of known) out.add(k)
  }
  return out
}

function allNums(...jids) {
  return expand([...new Set(jids.filter(Boolean).map(num).filter(Boolean))])
}

// بيربط رقم الهاتف برقم الـ lid لكل أعضاء الجروب (أدق حل لمشكلة الرقمين)
async function linkFromGroup(conn, chatId) {
  if (!chatId || !chatId.endsWith('@g.us')) return
  if (!global._grpLinked) global._grpLinked = {}
  if (global._grpLinked[chatId] && Date.now() - global._grpLinked[chatId] < 60_000) return
  try {
    const meta = conn.chats?.[chatId]?.metadata || await conn.groupMetadata(chatId)
    for (const p of meta?.participants || []) {
      linkIdentities([p.id, p.lid, p.phoneNumber, p.jid, p.pn])
    }
    global._grpLinked[chatId] = Date.now()
  } catch (e) {
    console.error('[اكشف] groupMetadata:', e.message)
  }
}

// الأشخاص المطلوبين: كل منشن = شخص، والرد على رسالة = شخص (وكل شخص له كذا صيغة JID)
function getTargetPeople(m) {
  const ctx = m.msg?.contextInfo || m.message?.extendedTextMessage?.contextInfo || {}
  const people = []

  const mentioned = [...new Set([...(m.mentionedJid || []), ...(ctx.mentionedJid || [])])]
  for (const j of mentioned) people.push([j])

  const q = m.quoted
  const qJids = [
    q?.sender, q?.participant, q?.key?.participant, q?.key?.participantAlt, q?.key?.participantPn, q?.participantAlt,
    ctx.participant, ctx.participantAlt
  ].filter(Boolean)
  if (qJids.length) people.push(qJids)

  return people
}

function matchesAny(msg, people) {
  const stored = expand(msg.senderNums?.length ? msg.senderNums : [num(msg.sender)])
  return people.some(p => {
    const target = allNums(...p)
    for (const n of stored) if (target.has(n)) return true
    return false
  })
}

const fmtTime = t => new Date(t).toLocaleString('ar-EG', { timeStyle: 'short', dateStyle: 'short', timeZone: 'Africa/Cairo' })
const TYPE_LABEL = { image: '🖼️ صورة', video: '🎬 فيديو', audio: '🎤 رسالة صوتية', sticker: '🎭 ستيكر' }

const handler = async (m, { conn, isROwner }) => {
  if (!isROwner) return m.reply('❌ هذا الأمر للمالك فقط')

  const chatId = m.chat
  await linkFromGroup(conn, chatId)

  const people = getTargetPeople(m)
  const all = global._deletedMsgs[chatId] || []
  const msgs = people.length ? all.filter(msg => matchesAny(msg, people)) : all

  const tagOf = jid => (jid ? `@${num(jid)}` : 'غير معروف')
  const targetJids = people.map(p => p[0])
  const targetTags = targetJids.map(tagOf).join(' ')

  if (!msgs.length) {
    if (people.length) {
      console.log('[اكشف] مفيش تطابق. المطلوب:', people.map(p => [...allNums(...p)]), '| المخزّن:', all.map(x => x.senderNums))
    }
    const text = people.length
      ? `📭 مفيش رسايل محذوفة لـ ${targetTags} دلوقتي.${all.length ? `\n(في الشات ${all.length} رسالة محذوفة لناس تانيين)` : ''}\n\nℹ️ لازم الرسالة تكون وصلت للبوت قبل ما تتمسح.`
      : '📭 مفيش رسايل محذوفة في الشات ده دلوقتي.'
    return conn.sendMessage(chatId, { text, mentions: targetJids }, { quoted: m })
  }

  const recent = msgs.slice(0, LIMIT).reverse() // الأقدم الأول
  const showWho = !people.length               // لو الفلتر على شخص واحد مفيش داعي نكرر اسمه
  const allSenders = [...new Set(recent.map(x => x.sender).filter(Boolean))]

  let title = people.length
    ? `🔍 *المحذوف لـ ${targetTags}* (${recent.length})`
    : `🔍 *آخر ${recent.length} رسالة محذوفة*`
  let titleMentions = people.length ? targetJids : allSenders

  let buf = []        // نصوص مستنية الإرسال
  let bufMentions = new Set()

  const sendText = (text, mentions) => conn.sendMessage(chatId, { text, mentions: [...mentions] }, { quoted: m })

  const flush = async () => {
    if (!buf.length) return
    const head = title ? `${title}\n\n` : ''
    const mentions = new Set([...bufMentions, ...(title ? titleMentions : [])])
    title = ''
    await sendText(head + buf.join('\n\n━━━━━━━━\n\n'), mentions)
    buf = []
    bufMentions = new Set()
  }

  for (let i = 0; i < recent.length; i++) {
    const msg = recent[i]
    const who = tagOf(msg.sender)
    const time = fmtTime(msg.time)
    const n = i + 1
    const mentionList = msg.sender ? [msg.sender] : []

    // نص عادي
    if (msg.type === 'text') {
      const content = msg.text || msg.caption || ''
      if (!content) continue
      buf.push(`*${n}.* ${showWho ? `👤 ${who}\n` : ''}🕐 ${time}\n📝 ${content}`)
      if (msg.sender) bufMentions.add(msg.sender)
      continue
    }

    // نوع ما قدرناش نحفظ الميديا بتاعته (أو نوع مش مدعوم): نكتب تسمية بدل ما نسكت
    if (!msg.media) {
      const label = msg.label || TYPE_LABEL[msg.type] || '📎 رسالة'
      buf.push(`*${n}.* ${showWho ? `👤 ${who}\n` : ''}🕐 ${time}\n${label}${msg.caption ? `\n📝 ${msg.caption}` : ''}\n⚠️ مقدرتش أحفظ المحتوى نفسه`)
      if (msg.sender) bufMentions.add(msg.sender)
      continue
    }

    // ميديا: ابعت النصوص اللي قبلها الأول عشان الترتيب يفضل سليم
    await flush()
    if (title) {                       // أول حاجة ميديا: ابعت العنوان
      await sendText(title, titleMentions)
      title = ''
    }

    const label = TYPE_LABEL[msg.type] || '📎 ميديا'
    const header = `*${n}.* ${label} محذوفة\n${showWho ? `👤 ${who}\n` : ''}🕐 ${time}`
    try {
      if (msg.type === 'image') {
        await conn.sendMessage(chatId, { image: msg.media, caption: `${header}${msg.caption ? '\n📝 ' + msg.caption : ''}`, mentions: mentionList }, { quoted: m })
      } else if (msg.type === 'video') {
        await conn.sendMessage(chatId, { video: msg.media, caption: `${header}${msg.caption ? '\n📝 ' + msg.caption : ''}`, mentions: mentionList }, { quoted: m })
      } else if (msg.type === 'sticker') {
        await sendText(header, mentionList)
        await conn.sendMessage(chatId, { sticker: msg.media }, { quoted: m })
      } else if (msg.type === 'audio') {
        await sendText(header, mentionList)
        await conn.sendMessage(chatId, msg.ptt === false
          ? { audio: msg.media, mimetype: msg.mime || 'audio/mpeg' }
          : { audio: msg.media, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: m })
      }
      await new Promise(r => setTimeout(r, 500))
    } catch (e) {
      console.error('[اكشف send]', msg.type, e.message)
      await sendText(`${header}\n⚠️ حصل خطأ وأنا ببعته (${String(e.message).slice(0, 80)})`, mentionList).catch(() => {})
    }
  }

  await flush()
}

// ══════════════════════════════════════════════════
// تحليل نوع الرسالة
// ══════════════════════════════════════════════════
const SKIP_KEYS = new Set(['messageContextInfo', 'senderKeyDistributionMessage'])
const innerKey = obj => Object.keys(obj || {}).find(k => !SKIP_KEYS.has(k)) || ''

function classify(actualType, mtype) {
  const t = `${actualType} ${mtype}`.toLowerCase()
  if (t.includes('sticker')) return 'sticker'
  if (t.includes('image')) return 'image'
  if (t.includes('video') || t.includes('ptv')) return 'video'
  if (t.includes('audio')) return 'audio'
  if (/document|contact|location|poll|product|list/.test(t)) return 'other'
  return 'text'
}

function labelOf(actualType) {
  const t = String(actualType).toLowerCase()
  if (t.includes('document')) return '📄 ملف'
  if (t.includes('contact')) return '👤 جهة اتصال'
  if (t.includes('location')) return '📍 موقع'
  if (t.includes('poll')) return '📊 استطلاع'
  return '📎 رسالة'
}

async function grabMedia(m, conn) {
  try {
    const b = await m.download()
    if (b?.length) return b
  } catch {}
  try {
    const wam = m.fakeObj || { key: m.key, message: m.message }
    const b = await B.downloadMediaMessage(wam, 'buffer', {}, { logger: console, reuploadRequest: conn?.updateMediaMessage })
    if (b?.length) return b
  } catch (e) {
    console.error('[اكشف] فشل تحميل الميديا:', e.message)
  }
  return null
}

// ══════════════════════════════════════════════════
// مستمع يلتقط الرسايل ويخزنها
// ══════════════════════════════════════════════════
handler.before = async function (m, { conn } = {}) {
  try {
    if (!m) return false

    const chatId = m.chat

    // لو حدث حذف
    const isRevoke =
      m.type === 'protocolMessage' ||
      m.msg?.type === 'revoke' ||
      m.mtype === 'protocolMessage'

    if (isRevoke) {
      const key = m.msg?.key || m.message?.protocolMessage?.key
      if (!key) return false

      const msgId  = key.id
      const cached = global._msgCache?.[msgId]
      if (!cached) return false

      if (!global._deletedMsgs[chatId]) global._deletedMsgs[chatId] = []
      const list = global._deletedMsgs[chatId]
      if (!list.some(x => x.id === cached.id)) list.unshift(cached)
      if (list.length > MAX) global._deletedMsgs[chatId] = list.slice(0, MAX)

      return false
    }

    // خزّن الرسالة في الكاش
    const msgId = m.id || m.key?.id
    if (!msgId) return false

    const mtype = m.mtype || m.type || ''
    const text  = m.text || m.body || ''
    let caption = m.msg?.caption || ''

    // كشف view once
    const isViewOnce = mtype === 'viewOnceMessageV2' ||
                       mtype === 'viewOnceMessage' ||
                       mtype === 'viewOnceMessageV2Extension' ||
                       !!m.message?.viewOnceMessageV2 ||
                       !!m.message?.viewOnceMessage

    let actualMsg = m.message
    if (isViewOnce) {
      actualMsg = m.message?.viewOnceMessageV2?.message ||
                  m.message?.viewOnceMessage?.message ||
                  m.message?.viewOnceMessageV2Extension?.message ||
                  m.msg?.message || {}
    }

    const actualType = innerKey(actualMsg) || mtype
    const type = classify(actualType, mtype)
    const inner = actualMsg?.[actualType] || {}

    // رسايل فاضية (ريأكشن وغيره) مالهاش لازمة
    if (type === 'text' && !String(text).trim()) return false

    let media = null
    if (['image', 'sticker', 'video', 'audio'].includes(type)) {
      media = await grabMedia(m, conn)
      if (media && media.length > MAX_MEDIA_BYTES) media = null
    }

    if (isViewOnce && media) caption = (inner.caption || '') + ' 👁️ [view once]'

    const senderCandidates = [
      m.sender, m.key?.participant, m.key?.participantAlt, m.key?.participantPn, m.key?.remoteJid
    ].filter(Boolean)
    linkIdentities(senderCandidates) // سجّل أي ربط جديد بين رقم الهاتف ورقم الليد لنفس الشخص

    global._msgCache[msgId] = {
      id:      msgId,
      sender:  m.sender || m.key?.participant || m.key?.remoteJid,
      senderNums: [...allNums(...senderCandidates)],
      text:    String(text).slice(0, 500),
      caption: String(caption).slice(0, 300),
      type,
      label:   type === 'other' ? labelOf(actualType) : undefined,
      media,
      mime:    inner.mimetype,
      ptt:     type === 'audio' ? !!inner.ptt : undefined,
      time:    Date.now()
    }

    // نظف الكاش لو كبر
    const keys = Object.keys(global._msgCache)
    if (keys.length > CACHE_MAX) {
      keys.slice(0, keys.length - CACHE_MAX).forEach(k => delete global._msgCache[k])
    }

  } catch (e) {
    console.error('[اكشف]', e.message)
  }
  return false
}

handler.help    = ['اكشف', 'اكشف @شخص']
handler.tags    = ['tools']
handler.command = /^(اكشف|reveal)$/i

export default handler