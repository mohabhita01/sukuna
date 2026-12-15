// plugins/شازام.js
// 🎵 التعرف على اسم الأغنية — SUKUNA BOT / MOHAB
// المصدر 1: node-shazam (مجاني، من غير مفتاح)   المصدر 2: AudD (احتياطي)
// الاستخدام: رد على صوت/فيديو بـ  .شازام   أو ابعت الملف وفي الكابشن .شازام
import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const tmpDir = path.join(__dirname, '../tmp')
if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true })

// توكنات AudD بالترتيب (احتياطي). 'test' = توكن تجريبي (10 طلبات في اليوم)
const AUDD_TOKENS = [...new Set([
  process.env.AUDD_TOKEN,
  'a0f77dfd3ae873c835b682a603157476',
  'test'
].filter(Boolean))]

const FFMPEG = fs.existsSync('/root/.nix-profile/bin/ffmpeg') ? '/root/.nix-profile/bin/ffmpeg' : 'ffmpeg'
const SHAZAM_SECONDS = 15   // مقطع Shazam (WAV)
const AUDD_SECONDS = 12     // AudD بيحلل أول 12 ثانية بس
const SHAZAM_TIMEOUT = 45_000
const FOOTER = '⛩️ SUKUNA BOT ⛩️'

const withTimeout = (p, ms) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))])

/* ───────────── ffmpeg ───────────── */
function ffmpeg(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, args)
    let err = ''
    p.stderr.on('data', d => (err += d))
    p.on('error', reject)
    p.on('close', c => (c === 0 ? resolve() : reject(new Error('ffmpeg: ' + err.slice(-200)))))
  })
}

// WAV مونو 16kHz لـ Shazam
const toWav = (inP, outP) =>
  ffmpeg(['-y', '-i', inP, '-vn', '-t', String(SHAZAM_SECONDS), '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', outP])

// MP3 صغير لـ AudD
const toMp3 = (inP, outP) =>
  ffmpeg(['-y', '-i', inP, '-vn', '-t', String(AUDD_SECONDS), '-ac', '1', '-ar', '22050', '-b:a', '64k', outP])

/* ───────────── المصدر 1: node-shazam ───────────── */
let shazamInstance = null

async function getShazam() {
  if (shazamInstance) return shazamInstance
  const mod = await import('node-shazam')
  const Shazam = mod.Shazam ?? mod.default?.Shazam ?? mod.default
  if (typeof Shazam !== 'function') throw new Error('node-shazam: شكل الباكدج مختلف')
  shazamInstance = new Shazam()
  return shazamInstance
}

function fromShazam(r) {
  const t = r?.track
  if (!t?.title) return null

  const meta = (t.sections || []).flatMap(s => s.metadata || [])
  const get = name => meta.find(x => String(x.title || '').toLowerCase() === name)?.text

  return {
    source: 'Shazam',
    title: t.title,
    artist: t.subtitle,
    album: get('album'),
    release: get('released'),
    links: t.url ? [`🔗 ${t.url}`] : []
  }
}

async function recognizeShazam(wavPath) {
  const shazam = await getShazam()
  const r = await withTimeout(shazam.recognise(wavPath, 'en-US'), SHAZAM_TIMEOUT)
  return fromShazam(r)
}

/* ───────────── المصدر 2: AudD ───────────── */
async function auddWith(token, file) {
  const form = new FormData()
  form.append('api_token', token)
  form.append('return', 'apple_music,spotify')
  form.append('file', new Blob([fs.readFileSync(file)], { type: 'audio/mpeg' }), 'clip.mp3')
  const res = await fetch('https://api.audd.io/', { method: 'POST', body: form, signal: AbortSignal.timeout(45_000) })
  return await res.json()
}

function fromAudd(s) {
  if (!s) return null
  const links = []
  if (s.song_link) links.push(`🔗 ${s.song_link}`)
  if (s.spotify?.external_urls?.spotify) links.push(`🟢 Spotify: ${s.spotify.external_urls.spotify}`)
  if (s.apple_music?.url) links.push(`🍎 Apple Music: ${s.apple_music.url}`)
  return {
    source: 'AudD',
    title: s.title,
    artist: s.artist,
    album: s.album,
    release: s.release_date,
    timecode: s.timecode,
    links
  }
}

// بيرجع { song, failed }:  failed = true لو كل التوكنات اترفضت (مش مفعّلة / وصلت للحد)
async function recognizeAudd(mp3Path) {
  let allRejected = true

  for (const token of AUDD_TOKENS) {
    const r = await auddWith(token, mp3Path)
    const code = r?.error?.error_code
    const msg = String(r?.error?.error_message || '')

    if (r?.status === 'error' && (code === 902 || /limit|authorization|activate|token/i.test(msg))) {
      console.log(`[شازام] AudD توكن ...${token.slice(-4)} مش شغال (${msg.slice(0, 80)})`)
      continue
    }

    allRejected = false
    if (r?.status === 'error') {
      console.error('[شازام] AudD error:', JSON.stringify(r.error))
      return { song: null, failed: false }
    }
    return { song: fromAudd(r?.result), failed: false }
  }

  return { song: null, failed: allRejected }
}

/* ───────────── HANDLER ───────────── */
const handler = async (m, { conn }) => {
  const reply = t => conn.sendMessage(m.chat, { text: t }, { quoted: m })
  const q = m.quoted || m
  const mime = (q.msg?.mimetype || q.mimetype || '').toLowerCase()
  if (!/audio|video/.test(mime))
    return reply('🎵 رد على *صوت* أو *فيديو* (أو ابعته ومعاه الأمر) بـ `.شازام` وأنا أعرفلك اسم الأغنية.')

  await conn.sendMessage(m.chat, { react: { text: '🎧', key: m.key } }).catch(() => {})

  const id = Date.now() + '_' + Math.random().toString(36).slice(2, 6)
  const inP = path.join(tmpDir, `shz_${id}.bin`)
  const wavP = path.join(tmpDir, `shz_${id}.wav`)
  const mp3P = path.join(tmpDir, `shz_${id}.mp3`)

  try {
    const buf = await q.download()
    if (!buf?.length) throw new Error('تعذّر تحميل الملف')
    fs.writeFileSync(inP, buf)

    let song = null
    let auddFailed = false

    /* 1) Shazam */
    try {
      await toWav(inP, wavP)
      song = await recognizeShazam(wavP)
      console.log('[شازام] Shazam:', song ? `${song.artist} - ${song.title}` : 'مفيش نتيجة')
    } catch (e) {
      console.log('[شازام] node-shazam فشل:', e?.message || e)
    }

    /* 2) AudD (احتياطي) */
    if (!song) {
      try {
        await toMp3(inP, mp3P)
        const res = await recognizeAudd(mp3P)
        song = res.song
        auddFailed = res.failed
        console.log('[شازام] AudD:', song ? `${song.artist} - ${song.title}` : 'مفيش نتيجة')
      } catch (e) {
        console.log('[شازام] AudD فشل:', e?.message || e)
      }
    }

    if (!song?.title) {
      await conn.sendMessage(m.chat, { react: { text: '🤷', key: m.key } }).catch(() => {})
      return reply(
        auddFailed
          ? `🤷 معرفتش أحدد الأغنية، وخدمة AudD الاحتياطية مش شغالة حالياً. جرّب مقطع أوضح فيه غنا ومن غير ضوضاء.\n\n${FOOTER}`
          : `🤷 مقدرتش أعرف الأغنية. جرّب مقطع أوضح فيه موسيقى/غنا أكتر وأقل ضوضاء (10 ثواني أو أكتر).\n\n${FOOTER}`
      )
    }

    const text =
      `*╮═≼『🎵┃تم التعرف┃🎵』≽═╭*\n\n` +
      `*🎤 الأغنية:* ${song.title || '—'}\n` +
      `*👤 الفنان:* ${song.artist || '—'}\n` +
      (song.album ? `*💿 الألبوم:* ${song.album}\n` : '') +
      (song.release ? `*📅 الإصدار:* ${song.release}\n` : '') +
      (song.timecode ? `*⏱️ مكان المقطع:* ${song.timecode}\n` : '') +
      (song.links?.length ? `\n${song.links.join('\n')}\n` : '') +
      `\n_لتحميلها: .شغل ${song.title} ${song.artist || ''}_\n\n${FOOTER}`

    await reply(text)
    await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } }).catch(() => {})
  } catch (e) {
    console.error('[شازام]', e)
    await reply('❌ حصل خطأ: ' + (e.message || e))
  } finally {
    for (const f of [inP, wavP, mp3P]) try { fs.unlinkSync(f) } catch {}
  }
}

handler.help = ['شازام']
handler.tags = ['tools']
handler.command = /^(شازام|shazam|اسم_الاغنية|اسم_الاغنيه|ايه_الاغنية|ايه_الاغنيه|songid)$/i

export default handler