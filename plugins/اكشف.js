/**
 * plugins/اكشف.js
 * يحفظ الرسايل اللي اتمسحت ويعرضها بالأمر .اكشف
 * .اكشف                 → آخر الرسايل المحذوفة في الشات (كل رسالة باسم صاحبها)
 * .اكشف @شخص            → المحذوف بتاع الشخص المنشن بس (ينفع أكتر من واحد)
 * .اكشف (رد على رسالته)  → المحذوف بتاع اللي رديت عليه بس
 * بيدعم: نص، صور، فيديو، ستيكرات، ستيكرات بصوت 🔊، رسايل صوتية، (والباقي بيظهر كتسمية)
 */

import * as _baileys from '@whiskeysockets/baileys'

const B = _baileys.downloadMediaMessage ? _baileys : (_baileys.default || _baileys)
const proto = B.proto
const { downloadContentFromMessage, prepareWAMessageMedia } = B

if (!global._deletedMsgs) global._deletedMsgs = {}
if (!global._msgCache)    global._msgCache    = {}
if (!global._rawSound)    global._rawSound    = []   // ستيكرات الصوت الواصلة (البايتات الخام) مستنية تتربط برسالتها

const MAX = 100                      // أقصى محذوفات محفوظة لكل شات
const LIMIT = 40                     // كام رسالة تتعرض في الأمر
const CACHE_MAX = 2000               // أقصى رسايل في الكاش (النصوص خفيفة)
const MAX_MEDIA_BYTES = 20 * 1024 * 1024    // مش بنخزّن ميديا واحدة أكبر من كده
const MEDIA_BUDGET = 200 * 1024 * 1024      // إجمالي الميديا في الذاكرة، والأقدم بيتشال لما نعدّي الحد
const CHUNK_CHARS = 3500             // أقصى طول للرسالة النصية الواحدة
const RAW_TTL = 15_000               // الستيكر الخام لازم يتربط برسالته في خلال 15 ثانية

/* ═══════════════ ستيكر الصوت (audioSticker) ═══════════════
 * واتساب بيبعت ستيكر الصوت في حقل رقم 134 المكتبة مش بتعرفه، فبتمسحه وقت فك الرسالة
 * (والبوت بيشوف رسالة فاضية). عشان كده بنمسك البايتات الخام قبل الفك، ونحتفظ بالحقل 134،
 * ولما الرسالة تتمسح بنبعته تاني بنفس الطريقة اللي بيبعت بيها أمر ستيكر_صوت.
 */
function rv(b, i) {
  let r = 0, s = 0
  while (i < b.length) {
    const c = b[i++]
    r += (c & 0x7f) * 2 ** s; s += 7
    if (c < 0x80) return [r, i]
    if (s > 63) break
  }
  return [0, -1]
}

// بيرجّع محتوى حقل معيّن من أعلى مستوى في الرسالة (أو null)
function findTopField(buf, want) {
  let i = 0
  while (i < buf.length) {
    let tag; [tag, i] = rv(buf, i); if (i < 0) return null
    const f = Math.floor(tag / 8), w = tag % 8
    if (w === 0) { [, i] = rv(buf, i); if (i < 0) return null }
    else if (w === 2) {
      let l; [l, i] = rv(buf, i); if (i < 0 || i + l > buf.length) return null
      if (f === want) return buf.subarray(i, i + l)
      i += l
    }
    else if (w === 1) i += 8
    else if (w === 5) i += 4
    else return null
  }
  return null
}

// نفس الباتش بتاع ستيكر_صوت / ملصق (محمي بعلامة عشان ما يتكررش)
if (proto && !proto.Message.__audioPatched) {
  const _enc = proto.Message.encode
  proto.Message.encode = function (msg, w) {
    const writer = _enc.call(this, msg, w)
    if (msg && msg.__rawAudioSticker) writer.uint32((134 << 3) | 2).bytes(msg.__rawAudioSticker)
    return writer
  }
  proto.Message.__audioPatched = true
}

// أرقام الحقول في أعلى مستوى (للتشخيص بس)
function topFields(buf) {
  const out = []
  let i = 0
  while (i < buf.length) {
    let tag; [tag, i] = rv(buf, i); if (i < 0) break
    const f = Math.floor(tag / 8), w = tag % 8
    out.push(f)
    if (w === 0) { [, i] = rv(buf, i); if (i < 0) break }
    else if (w === 2) { let l; [l, i] = rv(buf, i); if (i < 0) break; i += l }
    else if (w === 1) i += 8
    else if (w === 5) i += 4
    else break
  }
  return out
}

// الـ hook اللي بيمسك البايتات الخام قبل ما المكتبة تمسح الحقل 134
// بيتعامل مع الشكلين: ستيكر الصوت جوه الحقل 134، أو ستيكر عادي جواه الصوت (حقل 26)
// الربط برسالتها بيتم بـ: (1) نفس الـ object، (2) messageSecret بتاع الرسالة، (3) التوقيت كاحتياطي أخير
if (proto && !proto.Message.__soundCaptureV3) {
  const _dec = proto.Message.decode
  proto.Message.decode = function (buf, ...args) {
    const out = _dec.call(this, buf, ...args)
    try {
      if (buf instanceof Uint8Array) {   // الاستدعاء الخارجي بس (الفك الداخلي بيستخدم Reader)
        const b = Buffer.from(buf.buffer, buf.byteOffset, buf.length)
        if (b.includes(Buffer.from('image/webp'))) {
          const payload = findTopField(b, 134)
          let stk = null
          if (payload) { const mb = findTopField(payload, 1); stk = mb && findTopField(mb, 26) }
          else stk = findTopField(b, 26)
          const hasAudio = !!(stk && findTopField(stk, 26))
          if (hasAudio) {
            const ctx = findTopField(b, 35)
            const sec = ctx && findTopField(ctx, 3)
            const entry = {
              t: Date.now(),
              raw: payload ? Buffer.from(payload) : null,
              stk: Buffer.from(stk),
              key: sec ? Buffer.from(sec).toString('hex') : null
            }
            global._rawSound.push(entry)
            if (global._rawSound.length > 50) global._rawSound.shift()
            try { Object.defineProperty(out, '__rawSound', { value: entry, enumerable: false, configurable: true }) } catch {}
            console.log(`[اكشف:صوت] وصل ستيكر بصوت (${payload ? 'حقل 134' : 'ستيكر عادي فيه صوت'}) ${stk.length}B${entry.key ? ' بمفتاح' : ''}`)
          } else if (global.__kDebug !== false) {
            console.log(`[اكشف:dbg] ستيكر عادي وصل | حقول أعلى مستوى: ${topFields(b).join(',')}`)
          }
        }
      }
    } catch {}
    return out
  }
  proto.Message.__soundCaptureV3 = true
}

// تنزيل ستيكر الصوت والصوت بتاعه فورًا (قبل ما صاحبه يمسحه — واتساب بيشيل الميديا من سيرفراته بعد المسح،
// وده سبب إن الستيكر كان بيرجع من غير صوت)
const streamToBuf = async stream => { const c = []; for await (const x of stream) c.push(x); return Buffer.concat(c) }

async function grabSoundSticker(entry) {
  try {
    const stk = entry?.stk
    const aud = stk && findTopField(stk, 26)
    if (!aud) return null
    const sm = proto.Message.StickerMessage.decode(stk)
    const am = proto.Message.AudioMessage.decode(aud)
    const sticker = await streamToBuf(await downloadContentFromMessage(sm, 'sticker'))
    const audio = await streamToBuf(await downloadContentFromMessage(am, 'audio'))
    if (sticker.length < 100 || audio.length < 100) return null
    console.log(`[اكشف:صوت] اتحفظ ستيكر صوت: ستيكر ${sticker.length}B + صوت ${audio.length}B`)
    return { sticker, audio }
  } catch (e) {
    console.error('[اكشف:صوت] فشل تنزيل الستيكر/الصوت:', e.message)
    return null
  }
}

// نفس طريقة بناء الرسالة في أمر ستيكر_صوت
const varint = n => { const b = []; while (n > 127) { b.push((n & 127) | 128); n >>>= 7 } b.push(n); return Buffer.from(b) }
const field = (num, buf) => Buffer.concat([varint((num << 3) | 2), varint(buf.length), buf])

function buildAudioStickerPayload(stickerMsg, audioMsg) {
  const native = proto.Message.fromObject({ audioStickerMessage: {} }).audioStickerMessage
  if (native) return { audioStickerMessage: { message: { stickerMessage: { ...stickerMsg, audioMessage: audioMsg } } } }
  const stickerBytes = proto.Message.StickerMessage.encode(stickerMsg).finish()
  const audioBytes = proto.Message.AudioMessage.encode(audioMsg).finish()
  const stickerWithAudio = Buffer.concat([stickerBytes, field(26, audioBytes)])
  return { __rawAudioSticker: field(1, field(26, stickerWithAudio)) }
}

// بيرجّع ستيكر الصوت: يعيد رفع الستيكر والصوت (زي ستيكر_صوت بالظبط)، ولو مفيش ميديا محفوظة يبعت البايتات الخام
async function sendSoundSticker(conn, chatId, msg, quoted) {
  if (msg.ss) {
    const stickerMedia = await prepareWAMessageMedia({ sticker: msg.ss.sticker }, { upload: conn.waUploadToServer })
    const audioMedia = await prepareWAMessageMedia(
      { audio: msg.ss.audio, mimetype: 'audio/ogg; codecs=opus', ptt: false },
      { upload: conn.waUploadToServer }
    )
    const sm = { ...stickerMedia.stickerMessage }
    const am = { ...audioMedia.audioMessage, seconds: audioMedia.audioMessage.seconds || 10 }
    return conn.relayMessage(chatId, buildAudioStickerPayload(sm, am), { quoted })
  }
  if (!msg.raw) throw new Error('الميديا مش محفوظة')
  console.log('[اكشف:صوت] مفيش ميديا محفوظة، هبعت البايتات الخام')
  return conn.relayMessage(chatId, { __rawAudioSticker: msg.raw }, { quoted })
}

function findRawSound(m, isShell) {
  const now = Date.now()
  global._rawSound = global._rawSound.filter(x => x.stk && now - x.t < RAW_TTL)   // (x.stk: يتجاهل أي مدخلات من نسخ قديمة)
  let entry = m.message?.__rawSound || m.msg?.__rawSound || null
  let how = 'object'
  if (!entry) {
    let key = null
    try {
      const sec = m.message?.messageContextInfo?.messageSecret || m.msg?.messageSecret
      if (sec && typeof sec !== 'string') key = Buffer.from(sec).toString('hex')
    } catch {}
    if (key) entry = global._rawSound.find(x => x.key === key) || null
    how = 'secret'
    if (!entry && isShell) { entry = global._rawSound[0] || null; how = 'timing' }
  }
  if (!entry) {
    if (isShell) console.log('[اكشف:صوت] رسالة فاضية من غير ستيكر صوت مرتبط')
    return null
  }
  global._rawSound = global._rawSound.filter(x => x !== entry)
  console.log(`[اكشف:صوت] اتربط ستيكر الصوت برسالته (${how})`)
  return entry
}

// رقم بدون @ ولا :device، عشان نقارن بثبات
function num(jid) {
  if (!jid) return ''
  return String(jid).replace(/^.*?(\d+)(?::\d+)?@.*$/, '$1')
}

// واتساب بقى بيدّي نفس الشخص رقمين مختلفين: رقم الهاتف العادي ورقم الخصوصية @lid،
// ودول مش نفس الأرقام فمينفعش نستنتج واحد من التاني رياضيًا.
// فبنبني خريطة ربط بين الاتنين من أي رسالة فيها الشكلين مع بعض، ومن بيانات الجروب،
// وبعدين أي مقارنة بتوسّع كل رقم لكل مرادفاته المعروفة.
// (النسخة الأقدم كانت بتربط رقم الجروب برقم كل شخص، فبنصفّر أي ربط قديم)
if (global._lidMapV !== 2) { global._lidMap = new Map(); global._lidMapV = 2 } // num -> Set(نفس الشخص)

// بس JIDs الأشخاص: ممنوع نخلط رقم الجروب (@g.us) أو البث مع أرقام الأشخاص
const isUserJid = j => /@(s\.whatsapp\.net|lid|c\.us)$/.test(String(j || ''))

function linkIdentities(jids) {
  const nums = [...new Set(jids.filter(isUserJid).map(num).filter(Boolean))]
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
  return expand([...new Set(jids.filter(isUserJid).map(num).filter(Boolean))])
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
  const stored = allNums(...(msg.jids?.length ? msg.jids : [msg.sender]))
  return people.some(p => {
    const target = allNums(...p)
    for (const n of stored) if (target.has(n)) return true
    return false
  })
}

const fmtTime = t => new Date(t).toLocaleString('ar-EG', { timeStyle: 'short', dateStyle: 'short', timeZone: 'Africa/Cairo' })
const TYPE_LABEL = { image: '🖼️ صورة', video: '🎬 فيديو', audio: '🎤 رسالة صوتية', sticker: '🎭 ستيكر', soundsticker: '🔊 ستيكر بصوت' }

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
      console.log('[اكشف] مفيش تطابق. المطلوب:', people.map(p => [...allNums(...p)]), '| المخزّن:', all.map(x => [...allNums(...(x.jids?.length ? x.jids : [x.sender]))]))
    }
    const text = people.length
      ? `📭 مفيش رسايل محذوفة لـ ${targetTags} دلوقتي.${all.length ? `\n(في الشات ${all.length} رسالة محذوفة لناس تانيين)` : ''}\n\nℹ️ لازم الرسالة تكون وصلت للبوت قبل ما تتمسح.`
      : '📭 مفيش رسايل محذوفة في الشات ده دلوقتي.'
    return conn.sendMessage(chatId, { text, mentions: targetJids }, { quoted: m })
  }

  const recent = msgs.slice(0, LIMIT).reverse() // الأقدم الأول
  const showWho = !people.length               // لو الفلتر على شخص واحد مفيش داعي نكرر اسمه
  const allSenders = [...new Set(recent.map(x => x.sender).filter(Boolean))]

  const more = msgs.length > recent.length ? ` من ${msgs.length}` : ''
  let title = people.length
    ? `🔍 *المحذوف لـ ${targetTags}* (${recent.length}${more})`
    : `🔍 *آخر ${recent.length}${more} رسالة محذوفة*`
  let titleMentions = people.length ? targetJids : allSenders

  let buf = []        // نصوص مستنية الإرسال
  let bufMentions = new Set()

  const sendText = (text, mentions) => conn.sendMessage(chatId, { text, mentions: [...mentions] }, { quoted: m })

  const SEP = '\n\n━━━━━━━━\n\n'
  const flush = async () => {
    if (!buf.length) return
    const chunks = []
    let cur = ''
    for (const part of buf) {
      if (cur && (cur.length + SEP.length + part.length) > CHUNK_CHARS) { chunks.push(cur); cur = part }
      else cur = cur ? cur + SEP + part : part
    }
    if (cur) chunks.push(cur)
    for (let i = 0; i < chunks.length; i++) {
      const head = i === 0 && title ? `${title}\n\n` : ''
      const mentions = new Set([...bufMentions, ...(i === 0 && title ? titleMentions : [])])
      await sendText(head + chunks[i], mentions)
    }
    title = ''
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

    // 🔊 ستيكر بصوت: نبعته تاني بنفس طريقة أمر ستيكر_صوت (نفس الميديا والصوت)
    if (msg.type === 'soundsticker') {
      await flush()
      if (title) { await sendText(title, titleMentions); title = '' }
      const header = `*${n}.* 🔊 ستيكر بصوت محذوف\n${showWho ? `👤 ${who}\n` : ''}🕐 ${time}`
      try {
        await sendText(header, mentionList)
        await sendSoundSticker(conn, chatId, msg, m)
        await new Promise(r => setTimeout(r, 700))
      } catch (e) {
        console.error('[اكشف send soundsticker]', e.message)
        await sendText(`${header}\n⚠️ حصل خطأ وأنا ببعته (${String(e.message).slice(0, 80)})`, mentionList).catch(() => {})
      }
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
        await conn.sendMessage(chatId, { sticker: msg.media, isAnimated: !!msg.animated }, { quoted: m })
      } else if (msg.type === 'audio') {
        await sendText(header, mentionList)
        // النوع بنحدده من محتوى الملف نفسه (مش بنفترض ogg) عشان الصوت يشتغل صح
        const content = { audio: msg.media, mimetype: sniffAudio(msg.media, msg.mime), ptt: msg.ptt !== false }
        if (msg.seconds) content.seconds = msg.seconds
        if (msg.waveform?.length) content.waveform = msg.waveform
        await conn.sendMessage(chatId, content, { quoted: m })
      }
      await new Promise(r => setTimeout(r, 700))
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

function sniffAudio(buf, fallback) {
  const s4 = buf.subarray(0, 4).toString('latin1')
  if (s4 === 'OggS') return 'audio/ogg; codecs=opus'
  if (buf.subarray(4, 8).toString('latin1') === 'ftyp') return 'audio/mp4'
  if (s4 === 'RIFF') return 'audio/wav'
  if (s4.startsWith('ID3') || (buf[0] === 0xFF && (buf[1] & 0xE0) === 0xE0)) return 'audio/mpeg'
  return fallback || 'audio/ogg; codecs=opus'
}

const toBuf = w => (!w ? null : typeof w === 'string' ? Buffer.from(w, 'base64') : Buffer.from(w))

// لو الميديا في الذاكرة عدّت الحد، بنشيل ميديا أقدم الرسايل (اللي لسه ما اتمسحتش)
function enforceMediaBudget() {
  const entries = Object.values(global._msgCache)
  let total = entries.reduce((a, e) => a + (e.media?.length || 0) + (e.ss ? e.ss.sticker.length + e.ss.audio.length : 0), 0)
  if (total <= MEDIA_BUDGET) return
  for (const e of entries) {            // الأقدم الأول
    if (total <= MEDIA_BUDGET) break
    if (e.media && !e.deleted) { total -= e.media.length; e.media = null }
    if (e.ss && !e.deleted) { total -= e.ss.sticker.length + e.ss.audio.length; e.ss = null }
  }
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
      cached.deleted = true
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
    let type = classify(actualType, mtype)
    const inner = actualMsg?.[actualType] || {}

    // 🔊 ستيكر بصوت: المكتبة بتشوفه رسالة فاضية (أو ستيكر عادي من غير صوت)، فنربطه بالبايتات الخام اللي مسكناها قبل الفك
    let rawSound = null
    let ss = null
    if (!m.fromMe) {
      const entry = findRawSound(m, !innerKey(actualMsg))
      if (entry) { rawSound = entry; type = 'soundsticker'; ss = await grabSoundSticker(entry) }
    }

    // رسايل فاضية (ريأكشن وغيره) مالهاش لازم
    if (type === 'text' && !String(text).trim()) return false

    let media = null
    if (['image', 'sticker', 'video', 'audio'].includes(type)) {
      media = await grabMedia(m, conn)
      if (media && media.length > MAX_MEDIA_BYTES) media = null
    }

    if (isViewOnce && media) caption = (inner.caption || '') + ' 👁️ [view once]'

    // JIDs الأشخاص بس. (remoteJid في الجروبات هو رقم الجروب نفسه، وده كان بيلخبط كل الأعضاء)
    const senderCandidates = [
      m.sender, m.key?.participant, m.key?.participantAlt, m.key?.participantPn,
      chatId?.endsWith('@g.us') ? null : m.key?.remoteJid
    ].filter(isUserJid)
    linkIdentities(senderCandidates) // سجّل أي ربط جديد بين رقم الهاتف ورقم الليد لنفس الشخص

    global._msgCache[msgId] = {
      id:      msgId,
      chat:    chatId,
      sender:  m.sender || m.key?.participant || m.key?.remoteJid,
      jids:    [...new Set(senderCandidates)],
      text:    String(text).slice(0, 500),
      caption: String(caption).slice(0, 300),
      type,
      raw:     rawSound?.raw || undefined,
      ss:      ss || undefined,
      label:   type === 'other' ? labelOf(actualType) : undefined,
      media,
      mime:    inner.mimetype,
      ptt:     type === 'audio' ? !!inner.ptt : undefined,
      seconds: type === 'audio' ? inner.seconds : undefined,
      waveform: type === 'audio' ? toBuf(inner.waveform) : undefined,
      animated: type === 'sticker' ? !!inner.isAnimated : undefined,
      time:    Date.now()
    }
    if (media) enforceMediaBudget()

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