import { downloadMediaMessage } from '@whiskeysockets/baileys'

const CACHE = (global._voCache ||= new Map())
const MEDIA = ['imageMessage', 'videoMessage', 'ptvMessage', 'audioMessage']
const MAX_ITEMS = 50
const TTL = 2 * 60 * 60 * 1000
const MAX_BYTES = 30 * 1024 * 1024   // مش بنحفظ حاجة أكبر من كده (الريكوردات الطويلة مثلاً)

function extract(message) {
  let m = message, wrapped = false
  for (let i = 0; i < 5 && m; i++) {
    const vo = m.viewOnceMessage || m.viewOnceMessageV2 || m.viewOnceMessageV2Extension
    if (vo) { wrapped = true; m = vo.message }
    else if (m.ephemeralMessage) m = m.ephemeralMessage.message
    else if (m.documentWithCaptionMessage) m = m.documentWithCaptionMessage.message
    else break
  }
  return { inner: m, wrapped }
}

function prune() {
  const now = Date.now()
  for (const [k, v] of CACHE) if (now - v.t > TTL) CACHE.delete(k)
  while (CACHE.size > MAX_ITEMS) CACHE.delete(CACHE.keys().next().value)
}

// نوع الصوت من محتوى الملف نفسه (الريكورد غالباً ogg/opus)
function sniffAudio(buf, fallback) {
  const s4 = buf.subarray(0, 4).toString('latin1')
  if (s4 === 'OggS') return 'audio/ogg; codecs=opus'
  if (buf.subarray(4, 8).toString('latin1') === 'ftyp') return 'audio/mp4'
  if (s4 === 'RIFF') return 'audio/wav'
  if (s4.startsWith('ID3') || (buf[0] === 0xFF && (buf[1] & 0xE0) === 0xE0)) return 'audio/mpeg'
  return fallback || 'audio/ogg; codecs=opus'
}

const toBuf = w => (!w ? null : typeof w === 'string' ? Buffer.from(w, 'base64') : Buffer.from(w))

// 1) يلتقط (أ) أي رسالة "عرض لمرة واحدة" و (ب) أي ريكورد (رسالة صوتية) لحظة وصولها
export async function before(m, { conn }) {
  try {
    if (!m.message || !m.key?.id) return false
    const { inner, wrapped } = extract(m.message)
    const type = MEDIA.find(t => inner?.[t])
    if (!type) return false

    const media = inner[type]
    const isViewOnce = wrapped || media.viewOnce === true
    const isRecord = type === 'audioMessage' && media.ptt === true      // ريكورد / فويس
    if (!isViewOnce && !isRecord) return false
    if (CACHE.has(m.key.id)) return false
    if (Number(media.fileLength) > MAX_BYTES) return false

    const buffer = await downloadMediaMessage(
      { key: m.key, message: inner },
      'buffer', {},
      { logger: console, reuploadRequest: conn.updateMediaMessage }
    )
    if (!buffer?.length) return false

    CACHE.set(m.key.id, {
      type, buffer, t: Date.now(),
      kind: isViewOnce ? 'viewonce' : 'record',
      caption: media.caption || '',
      ptt: !!media.ptt,
      mime: media.mimetype,
      seconds: media.seconds,
      waveform: type === 'audioMessage' ? toBuf(media.waveform) : null
    })
    prune()
    console.log('[VO] captured', isViewOnce ? 'view-once' : 'record', type, m.key.id)
  } catch (e) {
    console.error('[VO] capture failed:', e.message)
  }
  return false
}

// 2) الأمر
let handler = async (m, { conn }) => {
  const ctx = Object.values(m.message || {}).find(v => v?.contextInfo)?.contextInfo
  const qid = ctx?.stanzaId || m.quoted?.id
  if (!qid) return m.reply('⚠️ رد على رسالة عرض لمرة واحدة أو على ريكورد بكتابة .ع')

  let item = CACHE.get(qid)

  // لو مش متسجلة: نجرّب ننزّلها من الرسالة المردود عليها مباشرة (بيشتغل مع الريكوردات والميديا العادية)
  if (!item && m.quoted) {
    try {
      const q = m.quoted
      const mime = String(q.mimetype || q.msg?.mimetype || '')
      const buffer = await q.download()
      if (buffer?.length) {
        const type = mime.startsWith('video/') ? 'videoMessage' : mime.startsWith('audio/') ? 'audioMessage' : mime.startsWith('image/') ? 'imageMessage' : null
        if (type) item = { type, buffer, caption: q.msg?.caption || '', ptt: !!q.msg?.ptt, mime, seconds: q.msg?.seconds, waveform: toBuf(q.msg?.waveform) }
      }
    } catch {}
  }
  if (!item) return m.reply('❌ الرسالة دي ما اتسجلتش (وصلت قبل ما البوت يشتغل أو بعد ريستارت)')

  const caption = item.caption || (item.kind === 'record' ? '🎙️ *ريكورد*' : '👁️ *تم الكشف*')
  if (item.type === 'imageMessage')
    await conn.sendMessage(m.chat, { image: item.buffer, caption }, { quoted: m })
  else if (item.type === 'videoMessage' || item.type === 'ptvMessage')
    await conn.sendMessage(m.chat, { video: item.buffer, caption }, { quoted: m })
  else {
    const content = { audio: item.buffer, mimetype: sniffAudio(item.buffer, item.mime), ptt: item.ptt }
    if (item.seconds) content.seconds = item.seconds
    if (item.waveform?.length) content.waveform = item.waveform
    await conn.sendMessage(m.chat, content, { quoted: m })
  }
}

handler.before = before   // عشان يشتغل سواء البوت بيقرأ before من الـ export أو من handler
handler.help = ['ع', 'عرض']
handler.tags = ['ادوات']
handler.command = /^(ع|عرض|view)$/i
export default handler