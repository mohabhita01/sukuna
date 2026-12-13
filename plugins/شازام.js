// plugins/شازام.js
// 🎵 التعرف على اسم الأغنية (AudD) — SUKUNA BOT / MOHAB
// الاستخدام: رد على صوت/فيديو بـ  .شازام   أو ابعت الملف وفي الكابشن .شازام
import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const tmpDir = path.join(__dirname, '../tmp')
if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true })

const AUDD_TOKEN = process.env.AUDD_TOKEN || 'd5b4377da47bba1e31a9ef2d551daf01'
const FFMPEG = fs.existsSync('/root/.nix-profile/bin/ffmpeg') ? '/root/.nix-profile/bin/ffmpeg' : 'ffmpeg'
const CLIP_SECONDS = 20
const FOOTER = '⛩️ SUKUNA BOT ⛩️'

// قص أول 20 ثانية وتحويلها mp3 صغير (أسرع في الرفع)
function toClip(inPath, outPath) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-y', '-i', inPath, '-vn', '-t', String(CLIP_SECONDS), '-ac', '1', '-ar', '22050', '-b:a', '64k', outPath])
    let err = ''
    p.stderr.on('data', d => (err += d))
    p.on('error', reject)
    p.on('close', c => (c === 0 && fs.existsSync(outPath) ? resolve() : reject(new Error('ffmpeg: ' + err.slice(-200)))))
  })
}

async function recognize(file) {
  const form = new FormData()
  form.append('api_token', AUDD_TOKEN)
  form.append('return', 'apple_music,spotify')
  form.append('file', new Blob([fs.readFileSync(file)], { type: 'audio/mpeg' }), 'clip.mp3')
  const res = await fetch('https://api.audd.io/', { method: 'POST', body: form, signal: AbortSignal.timeout(45_000) })
  return await res.json()
}

const handler = async (m, { conn }) => {
  const reply = t => conn.sendMessage(m.chat, { text: t }, { quoted: m })
  const q = m.quoted || m
  const mime = (q.msg?.mimetype || q.mimetype || '').toLowerCase()
  if (!/audio|video/.test(mime))
    return reply('🎵 رد على *صوت* أو *فيديو* (أو ابعته ومعاه الأمر) بـ `.شازام` وأنا أعرفلك اسم الأغنية.')

  await conn.sendMessage(m.chat, { react: { text: '🎧', key: m.key } }).catch(() => {})
  const id = Date.now() + '_' + Math.random().toString(36).slice(2, 6)
  const inP = path.join(tmpDir, `shz_${id}.bin`)
  const outP = path.join(tmpDir, `shz_${id}.mp3`)
  try {
    const buf = await q.download()
    if (!buf?.length) throw new Error('تعذّر تحميل الملف')
    fs.writeFileSync(inP, buf)
    await toClip(inP, outP)

    const r = await recognize(outP)
    if (r?.status === 'error') {
      console.error('[شازام] AudD error:', JSON.stringify(r.error))
      return reply(`❌ خطأ من الخدمة: ${r.error?.error_message || 'غير معروف'}`)
    }
    const s = r?.result
    if (!s) return reply('🤷 مقدرتش أعرف الأغنية. جرّب مقطع أوضح فيه موسيقى/غنا أكتر وأقل ضوضاء (10 ثواني أو أكتر).')

    const links = []
    const spUrl = s.spotify?.external_urls?.spotify
    const amUrl = s.apple_music?.url
    if (s.song_link) links.push(`🔗 ${s.song_link}`)
    if (spUrl) links.push(`🟢 Spotify: ${spUrl}`)
    if (amUrl) links.push(`🍎 Apple Music: ${amUrl}`)

    const text =
      `*╮═≼『🎵┃تم التعرف┃🎵』≽═╭*\n\n` +
      `*🎤 الأغنية:* ${s.title || '—'}\n` +
      `*👤 الفنان:* ${s.artist || '—'}\n` +
      (s.album ? `*💿 الألبوم:* ${s.album}\n` : '') +
      (s.release_date ? `*📅 الإصدار:* ${s.release_date}\n` : '') +
      (s.timecode ? `*⏱️ مكان المقطع:* ${s.timecode}\n` : '') +
      (links.length ? `\n${links.join('\n')}\n` : '') +
      `\n_لتحميلها: .شغل ${s.title} ${s.artist}_\n\n${FOOTER}`
    await reply(text)
    await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } }).catch(() => {})
  } catch (e) {
    console.error('[شازام]', e)
    await reply('❌ حصل خطأ: ' + (e.message || e))
  } finally {
    for (const f of [inP, outP]) try { fs.unlinkSync(f) } catch {}
  }
}

handler.help = ['شازام']
handler.tags = ['tools']
handler.command = /^(شازام|shazam|اسم_الاغنية|اسم_الاغنيه|ايه_الاغنية|ايه_الاغنيه|songid)$/i

export default handler