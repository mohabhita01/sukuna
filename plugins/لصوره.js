// plugins/ستيكر-تحويل.js
//   .لصوره   → ستيكر (عادي أو بصوت) → صورة عادية
//   .لفيديو  → ستيكر متحرك → فيديو | ستيكر بصوت → فيديو بصوت (نسخة سريعة)

import { createHash } from 'crypto'
import { writeFileSync, readFileSync, unlinkSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import sharp from 'sharp'
import { proto, downloadContentFromMessage } from '@whiskeysockets/baileys'

const execFileAsync = promisify(execFile)
const FFMPEG = existsSync('/root/.nix-profile/bin/ffmpeg') ? '/root/.nix-profile/bin/ffmpeg' : 'ffmpeg'
const ff = (args) => execFileAsync(FFMPEG, ['-y', '-threads', '0', ...args], { maxBuffer: 16 * 1024 * 1024, timeout: 60000 })
const EVEN = 'scale=trunc(iw/2)*2:trunc(ih/2)*2'
const MAX_AUDIO_SEC = Number(process.env.STICKER_TO_VIDEO_MAX_SEC) || 25

/* ---------- كاش ستيكرات الصوت (حقل 134) ---------- */
const TAG_134 = Buffer.from([0xb2, 0x08])
if (!global.__audioStickerCache) global.__audioStickerCache = new Map()
const ASC = global.__audioStickerCache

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

/* ---------- ستيكر بصوت (audioStickerMessage) ---------- */
function rawQuoted(m) {
  return m.msg?.contextInfo?.quotedMessage || m.quoted?.fakeObj?.message || m.quoted?.message || null
}

function deepFind(obj, key, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 6) return null
  if (Buffer.isBuffer(obj) || ArrayBuffer.isView(obj)) return null
  if (obj[key]) return obj[key]
  for (const v of Object.values(obj)) {
    const r = deepFind(v, key, depth + 1)
    if (r) return r
  }
  return null
}

function findCachedAudio(q, stickerBuf = null) {
  const direct = q?.msg?.__audioMsg || q?.__audioMsg || q?.fakeObj?.message?.__audioMsg
  if (direct) return direct

  const m = q?.msg || q || {}
  for (const k of [m.fileSha256, q?.fileSha256, m.fileEncSha256, q?.fileEncSha256]) {
    const a = ASC.get(shaKey(k))
    if (a) return a
  }

  if (Buffer.isBuffer(stickerBuf) && stickerBuf.length) {
    const hashHex = createHash('sha256').update(stickerBuf).digest('hex')
    const a = ASC.get(hashHex)
    if (a) return a
  }

  return null
}

function getAudioSticker(m, stickerBuf = null) {
  const q = m.quoted
  const cands = [rawQuoted(m), q?.fakeObj?.message, q?.message, q?.msg].filter(Boolean)
  for (const c of cands) {
    const wrapper = deepFind(c, 'audioStickerMessage')
    const root = wrapper || c
    const sticker = deepFind(root, 'stickerMessage') || (root.audioMessage ? root : null)
    const audio = sticker?.audioMessage || deepFind(root, 'audioMessage')
    if (audio && (audio.mediaKey || audio.directPath || audio.url)) {
      return { sticker: sticker || null, audio }
    }
  }

  const cachedAudio = findCachedAudio(q, stickerBuf)
  if (cachedAudio) {
    return { sticker: null, audio: cachedAudio }
  }

  return null
}

const fixMedia = (msg) => {
  const o = { ...msg }
  for (const k of ['mediaKey', 'fileSha256', 'fileEncSha256']) {
    if (typeof o[k] === 'string') o[k] = Buffer.from(o[k], 'base64')
  }
  return o
}

async function dl(msg, type) {
  const stream = await downloadContentFromMessage(fixMedia(msg), type)
  const chunks = []
  for await (const c of stream) chunks.push(c)
  return Buffer.concat(chunks)
}

/* ---------- استخراج سريع لفريمات الستيكر المتحرك ---------- */
async function extractFrames(buffer, ts, tmpFiles) {
  const metadata = await sharp(buffer, { animated: true }).metadata()
  const pages = metadata.pages || 1
  if (pages <= 1) return null

  const delays = Array.isArray(metadata.delay) ? metadata.delay.filter(Boolean) : []
  const avg = delays.length ? delays.reduce((a, b) => a + b, 0) / delays.length : 100
  const fps = Math.max(5, Math.min(24, Math.round(1000 / avg)))

  await Promise.all(
    Array.from({ length: pages }, (_, i) => {
      const framePath = join(tmpdir(), `frame_${ts}_${String(i).padStart(4, '0')}.png`)
      tmpFiles.push(framePath)
      return sharp(buffer, { page: i }).png({ compressionLevel: 1 }).toFile(framePath)
    })
  )

  return { fps, pattern: join(tmpdir(), `frame_${ts}_%04d.png`) }
}

let handler = async (m, { conn, command }) => {
  const quoted = m.quoted
  if (!quoted) return m.reply('⚠️ ريبلاي على ستيكر!')

  const cmd = String(command || '').toLowerCase()
  const initialAudioSticker = getAudioSticker(m)

  const mime = quoted.mimetype || ''
  const isSticker = initialAudioSticker || mime === 'image/webp' || quoted.mediaType === 'sticker' || quoted.mtype === 'stickerMessage'
  if (!isSticker) return m.reply('⚠️ ريبلاي على ستيكر فقط!')

  await m.react('⏳')

  const ts = Date.now()
  const tmpFiles = []
  const tmp = (name, ext) => { const p = join(tmpdir(), `${name}_${ts}.${ext}`); tmpFiles.push(p); return p }

  try {
    const buffer = initialAudioSticker?.sticker
      ? await dl(initialAudioSticker.sticker, 'sticker')
      : await quoted.download()
    if (!buffer || buffer.length < 100) throw new Error('تعذر تحميل الستيكر')

    const audioSticker = initialAudioSticker?.audio ? initialAudioSticker : getAudioSticker(m, buffer)

    /* ===== لصوره ===== */
    if (cmd === 'لصوره') {
      const img = await sharp(buffer).png({ compressionLevel: 2 }).toBuffer()
      await conn.sendMessage(m.chat, { image: img, caption: '🖼️ تم تحويل الستيكر لصورة!' }, { quoted: m })
    /* ===== لفيديو ===== */
    } else if (cmd === 'لفيديو') {
      const tmpOut = tmp('out', 'mp4')

      if (audioSticker?.audio) {
        const audioBuf = await dl(audioSticker.audio, 'audio')
        const tmpAudio = tmp('audio', 'ogg')
        writeFileSync(tmpAudio, audioBuf)

        const anim = await extractFrames(buffer, ts, tmpFiles)
        if (anim) {
          const silent = tmp('silent', 'mp4')
          await ff([
            '-framerate', String(anim.fps), '-i', anim.pattern,
            '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '27',
            '-pix_fmt', 'yuv420p', '-vf', EVEN, silent
          ])
          await ff([
            '-stream_loop', '-1', '-i', silent, '-i', tmpAudio,
            '-t', String(MAX_AUDIO_SEC),
            '-map', '0:v', '-map', '1:a',
            '-c:v', 'copy', '-c:a', 'aac', '-b:a', '96k', '-ar', '44100',
            '-shortest', '-movflags', '+faststart', tmpOut
          ])
        } else {
          const tmpImg = tmp('still', 'png')
          await sharp(buffer)
            .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 1 } })
            .flatten({ background: '#000000' })
            .png({ compressionLevel: 1 }).toFile(tmpImg)
          await ff([
            '-loop', '1', '-framerate', '15', '-i', tmpImg, '-i', tmpAudio,
            '-t', String(MAX_AUDIO_SEC),
            '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'stillimage', '-crf', '27',
            '-pix_fmt', 'yuv420p', '-vf', EVEN,
            '-c:a', 'aac', '-b:a', '96k', '-ar', '44100',
            '-shortest', '-movflags', '+faststart', tmpOut
          ])
        }

        await conn.sendMessage(m.chat, {
          video: readFileSync(tmpOut), mimetype: 'video/mp4',
          caption: '🎥 تم تحويل الستيكر لفيديو بصوت!'
        }, { quoted: m })

      } else {
        const anim = await extractFrames(buffer, ts, tmpFiles)
        if (!anim) return m.reply('⚠️ الستيكر ده مش متحرك!')

        await ff([
          '-framerate', String(anim.fps), '-i', anim.pattern,
          '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '27',
          '-pix_fmt', 'yuv420p', '-vf', EVEN, '-movflags', '+faststart', tmpOut
        ])
        await conn.sendMessage(m.chat, {
          video: readFileSync(tmpOut), mimetype: 'video/mp4',
          caption: '🎥 تم تحويل الستيكر لفيديو!'
        }, { quoted: m })
      }
    }

    await m.react('✅')

  } catch (e) {
    console.error('[StickerConverter]', e.message)
    await m.react('❌')
    m.reply(`❌ خطأ: ${String(e.message).split('\n').pop().slice(0, 200)}`)
  } finally {
    for (const f of tmpFiles) { try { unlinkSync(f) } catch {} }
  }
}

handler.help = ['لصوره', 'لفيديو']
handler.tags = ['tools']
handler.command = /^(لصوره|لفيديو)$/i

export default handler