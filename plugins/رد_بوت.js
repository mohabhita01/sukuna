// plugins/بوت.js — لما حد يكتب "بوت" / "يا بوت" يرد بصوت
import fetch from 'node-fetch'
import { execFile } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import os from 'os'
import path from 'path'

const run = promisify(execFile)

// 🔧 حط هنا رابط الصوت الجديد (mp3 / opus / ogg / m4a) — أو في متغير BOT_AUDIO_URL
// الأحسن ترفعه بـ .catbox وتحط الرابط (files.catbox.moe/xxxx.mp3)
const AUDIO_URL = process.env.BOT_AUDIO_URL || ''
// صورة الكارت (اختياري، لو فشلت الصورة الرد بيتبعت عادي)
const THUMB_URL = process.env.BOT_THUMB_URL || ''

async function get(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } })
  if (!r.ok) throw new Error(`${r.status} ${r.statusText}`)
  return Buffer.from(await r.arrayBuffer())
}

// أي صوت → ogg/opus عشان يتبعت كـ ptt
async function toOpus(buf) {
  const id = Date.now() + '_' + Math.random().toString(36).slice(2, 6)
  const i = path.join(os.tmpdir(), `bot_${id}.in`)
  const o = path.join(os.tmpdir(), `bot_${id}.ogg`)
  fs.writeFileSync(i, buf)
  try {
    await run('ffmpeg', ['-y', '-i', i, '-vn', '-c:a', 'libopus', '-b:a', '64k', '-f', 'ogg', o])
    return fs.readFileSync(o)
  } finally {
    for (const f of [i, o]) try { fs.unlinkSync(f) } catch {}
  }
}

let handler = async (m, { conn }) => {
  if (!AUDIO_URL) return m.reply('🤖 أيوه يا معلم، أنا هنا!')

  try {
    let audio = await get(AUDIO_URL)
    let ptt = true, mimetype = 'audio/ogg; codecs=opus'

    if (audio.slice(0, 4).toString() !== 'OggS') {
      try { audio = await toOpus(audio) }
      catch (e) { ptt = false; mimetype = 'audio/mpeg'; console.error('[بوت] ffmpeg:', e.message) }
    }

    let thumbnail
    if (THUMB_URL) { try { thumbnail = await get(THUMB_URL) } catch {} }

    await conn.sendMessage(m.chat, {
      audio, mimetype, ptt,
      fileName: 'bot.' + (ptt ? 'opus' : 'mp3'),
      contextInfo: {
        externalAdReply: {
          title: '🚫┇≡ ◡̈⃝⚰️•⪼ 𝑅𝐴𝐷𝐼𝛩 𝐷𝐸𝑀𝛩𝑁',
          body: '🎤┇≡ ◡̈⃝🎼•⪼ 𝙵𝙾𝚁𝙸𝙽𝙰 𝙱𝙾𝚃',
          ...(thumbnail ? { thumbnail, renderLargerThumbnail: true } : {}),
          mediaType: 1,
          mediaUrl: 'https://wa.me/201500564191',
          sourceUrl: 'https://wa.me/201500564191'
        }
      }
    }, { quoted: m })
  } catch (err) {
    console.error('[بوت]', err.message)
    m.reply('🤖 أيوه يا معلم، أنا هنا! (الصوت مش شغال: ' + err.message + ')')
  }
}

handler.customPrefix = /^(بوت|يا بوت)$/i
handler.command = new RegExp()
export default handler