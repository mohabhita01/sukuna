import { prepareWAMessageMedia, proto } from '@whiskeysockets/baileys'
import { addExif } from '../lib/sticker.js'

const varint = (n) => {
  const b = []
  while (n > 127) { b.push((n & 127) | 128); n >>>= 7 }
  b.push(n)
  return Buffer.from(b)
}
const field = (num, buf) => Buffer.concat([varint((num << 3) | 2), varint(buf.length), buf])

if (!proto.Message.__audioPatched) {
  const _enc = proto.Message.encode
  proto.Message.encode = function (msg, w) {
    const writer = _enc.call(this, msg, w)
    if (msg && msg.__rawAudioSticker) writer.uint32((134 << 3) | 2).bytes(msg.__rawAudioSticker)
    return writer
  }
  proto.Message.__audioPatched = true
}

function buildAudioStickerPayload(stickerMsg, audioMsg) {
  const native = proto.Message.fromObject({ audioStickerMessage: {} }).audioStickerMessage
  if (native) {
    return { audioStickerMessage: { message: { stickerMessage: { ...stickerMsg, audioMessage: audioMsg } } } }
  }
  const stickerBytes = proto.Message.StickerMessage.encode(stickerMsg).finish()
  const audioBytes = proto.Message.AudioMessage.encode(audioMsg).finish()
  const stickerWithAudio = Buffer.concat([stickerBytes, field(26, audioBytes)])
  const inner = field(26, stickerWithAudio)
  const future = field(1, inner)
  return { __rawAudioSticker: future }
}

function unwrapMessage(msg) {
  let x = msg || {}
  for (let i = 0; i < 5; i++) {
    const inner =
      x.ephemeralMessage?.message ||
      x.viewOnceMessage?.message ||
      x.viewOnceMessageV2?.message ||
      x.viewOnceMessageV2Extension?.message ||
      x.documentWithCaptionMessage?.message
    if (!inner) break
    x = inner
  }
  return x
}

function extractAudioStickerParts(q) {
  const raw = unwrapMessage(q?.message || q?.msg || {})
  const audioSticker = raw?.audioStickerMessage?.message?.stickerMessage
  if (audioSticker?.audioMessage) {
    return { stickerMsg: audioSticker, audioMsg: audioSticker.audioMessage }
  }
  const directSticker = raw?.stickerMessage || q?.msg?.stickerMessage
  if (directSticker?.audioMessage) {
    return { stickerMsg: directSticker, audioMsg: directSticker.audioMessage }
  }
  return null
}

async function downloadAudioBuffer(conn, audioMsg) {
  const mediaObj = { audioMessage: audioMsg }
  if (typeof conn?.downloadMediaMessage === 'function') {
    const buf = await conn.downloadMediaMessage(mediaObj, 'buffer')
    if (Buffer.isBuffer(buf) && buf.length) return buf
  }
  if (typeof conn?.downloadContentFromMessage === 'function') {
    const stream = await conn.downloadContentFromMessage(audioMsg, 'audio')
    const chunks = []
    for await (const chunk of stream) chunks.push(chunk)
    const buf = Buffer.concat(chunks)
    if (buf.length) return buf
  }
  return null
}

let handler = async (m, { conn, text }) => {
  if (!m.quoted) throw '👀┇لازم ترد على الاستيكر اللي عايز تضيف عليه اسم الباكدج يامعلم!┇😎'

  let [packname, ...author] = String(text || '').split('|')
  author = (author || []).join('|')
  packname = (packname || '').trim()
  author = (author || '').trim()

  const audioParts = extractAudioStickerParts(m.quoted)
  const mime = m.quoted.mimetype || m.quoted.msg?.mimetype || ''
  const hasSticker =
    Boolean(audioParts) ||
    m.quoted.mtype === 'stickerMessage' ||
    Boolean(m.quoted.msg?.stickerMessage) ||
    Boolean(unwrapMessage(m.quoted.message)?.stickerMessage) ||
    /webp/.test(mime)

  if (!hasSticker) throw '👀┇يا نجم، لازم ترد على استيكر عشان نضيف الاسم!┇😅'

  let img = await m.quoted.download()
  if (!img || !Buffer.isBuffer(img)) throw '📥┇فيه حاجة مش مزبوطة.. حاول تنزل الاستيكر تاني!┇🚨'

  let stiker = await addExif(img, packname, author)
  if (!stiker || !Buffer.isBuffer(stiker)) {
    throw '😔┇حصلت غلطة! تأكد انك رديت على استيكر وضفت اسم الباكدج ياعم!┇🚨'
  }

  if (audioParts?.audioMsg) {
    const rawAudio = await downloadAudioBuffer(conn, audioParts.audioMsg)
    if (!rawAudio) {
      throw '📥┇تعذر تحميل الصوت المدمج مع الاستيكر!┇🚨'
    }

    const stickerMedia = await prepareWAMessageMedia(
      { sticker: stiker },
      { upload: conn.waUploadToServer }
    )
    const audioMedia = await prepareWAMessageMedia(
      {
        audio: rawAudio,
        mimetype: audioParts.audioMsg.mimetype || 'audio/ogg; codecs=opus',
        ptt: Boolean(audioParts.audioMsg.ptt)
      },
      { upload: conn.waUploadToServer }
    )

    const sm = { ...stickerMedia.stickerMessage }
    const am = {
      ...audioMedia.audioMessage,
      seconds: audioParts.audioMsg.seconds || audioMedia.audioMessage.seconds || 10
    }
    const payload = buildAudioStickerPayload(sm, am)
    await conn.relayMessage(m.chat, payload, { quoted: m })
    return
  }

  await conn.sendFile(m.chat, stiker, 'wm.webp', '', m, false, { asSticker: true })
}

handler.help = ['wm <packname>|<author>']
handler.tags = ['sticker']
handler.command = /^حقوق|سرقة$/i
export default handler