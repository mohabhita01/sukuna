import { createHash } from 'crypto'
import { downloadContentFromMessage, prepareWAMessageMedia, proto } from '@whiskeysockets/baileys'
import { addExif } from '../lib/sticker.js'

const TAG_134 = Buffer.from([0xb2, 0x08])
if (!global.__audioStickerCache) global.__audioStickerCache = new Map()
const ASC = global.__audioStickerCache

const varint = (n) => {
  const b = []
  while (n > 127) { b.push((n & 127) | 128); n >>>= 7 }
  b.push(n)
  return Buffer.from(b)
}
const field = (num, buf) => Buffer.concat([varint((num << 3) | 2), varint(buf.length), buf])

function readVarint(buf, pos) {
  let result = 0, shift = 0
  while (pos < buf.length) {
    const b = buf[pos++]
    result += (b & 0x7f) * 2 ** shift
    if (!(b & 0x80)) return [result, pos]
    shift += 7
    if (shift > 49) break
  }
  throw new Error('varint')
}

function scanFields(buf) {
  const out = []
  let pos = 0
  while (pos < buf.length) {
    const start = pos
    let tag; [tag, pos] = readVarint(buf, pos)
    const num = Math.floor(tag / 8), wt = tag & 7
    let data = null
    if (wt === 0) { [, pos] = readVarint(buf, pos) }
    else if (wt === 1) pos += 8
    else if (wt === 5) pos += 4
    else if (wt === 2) { let len; [len, pos] = readVarint(buf, pos); data = buf.subarray(pos, pos + len); pos += len }
    else throw new Error('wiretype')
    if (pos > buf.length) throw new Error('overflow')
    out.push({ num, wt, start, end: pos, data })
  }
  return out
}

function splitAudioSticker(raw134) {
  const future = scanFields(raw134).find(f => f.num === 1 && f.data)
  const inner = future && scanFields(future.data).find(f => f.num === 26 && f.data)
  if (!inner) return null
  let audio = null
  const parts = []
  for (const f of scanFields(inner.data)) {
    if (f.num === 26 && f.wt === 2) { audio = f.data; continue }
    parts.push(inner.data.subarray(f.start, f.end))
  }
  return { sticker: Buffer.concat(parts), audio }
}

function shaKey(v) {
  if (!v) return null
  if (typeof v === 'string') {
    if (/^[0-9a-f]{64}$/i.test(v)) return v.toLowerCase()
    try { return Buffer.from(v, 'base64').toString('hex') } catch { return v }
  }
  try { return Buffer.from(v).toString('hex') } catch { return null }
}

function cachePut(key, audioMsg) {
  if (!key || !audioMsg) return
  ASC.set(key, audioMsg)
  if (ASC.size > 300) ASC.delete(ASC.keys().next().value)
}

if (!proto.Message.__audioCapturePatched) {
  const _dec = proto.Message.decode
  proto.Message.decode = function (reader, length) {
    const msg = _dec.call(this, reader, length)
    try {
      let raw
      if (reader && reader.buf) {
        const end = length === undefined ? reader.len : reader.pos
        const start = length === undefined ? 0 : Math.max(0, end - length)
        raw = reader.buf.subarray(start, end)
      } else if (reader instanceof Uint8Array) raw = reader
      if (raw && Buffer.from(raw.buffer, raw.byteOffset, raw.length).includes(TAG_134)) {
        const f = scanFields(Buffer.from(raw)).find(x => x.num === 134 && x.data)
        const parts = f && splitAudioSticker(f.data)
        if (parts?.audio) {
          const audioMsg = proto.Message.AudioMessage.decode(parts.audio)
          const st = proto.Message.StickerMessage.decode(parts.sticker)
          cachePut(shaKey(st.fileSha256) || shaKey(st.fileEncSha256), audioMsg)
          Object.defineProperty(msg, '__audioMsg', { value: audioMsg, enumerable: false, configurable: true })
        }
      }
    } catch {}
    return msg
  }
  proto.Message.__audioCapturePatched = true
}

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

function findStickerAudio(q, imgBuf = null) {
  const direct = q?.msg?.__audioMsg || q?.__audioMsg
  if (direct) return direct

  const m = q?.msg || q || {}
  for (const k of [m.fileSha256, q?.fileSha256, m.fileEncSha256, q?.fileEncSha256]) {
    const a = ASC.get(shaKey(k))
    if (a) return a
  }

  if (Buffer.isBuffer(imgBuf) && imgBuf.length) {
    const hashHex = createHash('sha256').update(imgBuf).digest('hex')
    const a = ASC.get(hashHex)
    if (a) return a
  }

  return null
}

async function downloadAudioMsg(audioMsg) {
  const stream = await downloadContentFromMessage(audioMsg, 'audio')
  const chunks = []
  for await (const c of stream) chunks.push(c)
  return Buffer.concat(chunks)
}

let handler = async (m, { conn, text }) => {
  if (!m.quoted) throw '👀┇لازم ترد على الاستيكر اللي عايز تضيف عليه اسم الباكدج يامعلم!┇😎'

  let [packname, ...author] = String(text || '').split('|')
  author = (author || []).join('|')
  packname = (packname || '').trim()
  author = (author || '').trim()

  const mime = m.quoted.mimetype || m.quoted.msg?.mimetype || ''
  if (!/webp/.test(mime) && m.quoted.mtype !== 'stickerMessage') {
    throw '👀┇يا نجم، لازم ترد على استيكر عشان نضيف الاسم!┇😅'
  }

  const img = await m.quoted.download()
  if (!img || !Buffer.isBuffer(img)) {
    throw '📥┇فيه حاجة مش مزبوطة.. حاول تنزل الاستيكر تاني!┇🚨'
  }

  const stickerAudio = findStickerAudio(m.quoted, img)
  const stiker = await addExif(img, packname, author)
  if (!stiker || !Buffer.isBuffer(stiker)) {
    throw '😔┇حصلت غلطة! تأكد انك رديت على استيكر وضفت اسم الباكدج ياعم!┇🚨'
  }

  if (stickerAudio) {
    const rawAudio = await downloadAudioMsg(stickerAudio)
    if (!rawAudio || !rawAudio.length) {
      throw '📥┇تعذر تحميل الصوت المدمج مع الاستيكر!┇🚨'
    }

    const stickerMedia = await prepareWAMessageMedia(
      { sticker: stiker },
      { upload: conn.waUploadToServer }
    )
    const audioMedia = await prepareWAMessageMedia(
      {
        audio: rawAudio,
        mimetype: stickerAudio.mimetype || 'audio/ogg; codecs=opus',
        ptt: Boolean(stickerAudio.ptt)
      },
      { upload: conn.waUploadToServer }
    )

    const sm = { ...stickerMedia.stickerMessage }
    const am = {
      ...audioMedia.audioMessage,
      seconds: stickerAudio.seconds || audioMedia.audioMessage.seconds || 10
    }

    const newHash = shaKey(sm.fileSha256) || shaKey(sm.fileEncSha256) || createHash('sha256').update(stiker).digest('hex')
    cachePut(newHash, am)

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