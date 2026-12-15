// plugins/ابعاد.js
// 📐 أبعاد الصورة / تغيير المقاس — SUKUNA BOT
//
//  .ابعاد                ← بيقولك أبعاد الصورة (رد على صورة أو ابعتها والأمر في الكابشن)
//  .ابعاد 660x540        ← بيغيّر الصورة للمقاس ده بالظبط
//  .ابعاد 660x540 قص     ← نفس المقاس بس بالقص من النص (من غير تمطيط)
//  .ابعاد 800            ← عرض 800 والارتفاع بنسبة الصورة

const FOOTER = '⛩️ SUKUNA BOT ⛩️'
const MAX_SIDE = 8000            // أقصى عرض أو ارتفاع
const MAX_PIXELS = 36_000_000    // أقصى عدد بيكسلات (عرض × ارتفاع) عشان الذاكرة
const SEND_FILE_TOO = true       // يبعت الصورة كملف كمان (واتساب بيضغط الصور العادية)

const box = (title, ...lines) => `*╮═≼『📐┃${title}┃📐』≽═╭*\n${lines.map(l => `*┇⌗╎${l}*`).join('\n')}\n*╯✯≼══━━﹂⛩️﹁━━══≽✯*`

/* ───────────── أدوات ───────────── */
const toLatinDigits = s => String(s || '')
  .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
  .replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))

const gcd = (a, b) => (b ? gcd(b, a % b) : a)

const fmtSize = bytes => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(2)} MB` : `${(bytes / 1024).toFixed(1)} KB`)

async function loadSharp() {
  try {
    return (await import('sharp')).default
  } catch {
    return null
  }
}

// بيفهم: 660x540 / 660×540 / 660*540 / 660 540 / 660-540 / ٦٦٠x٥٤٠ / 800
function parseRequest(text) {
  const t = toLatinDigits(text).toLowerCase()
  const crop = /قص|cover|crop/.test(t)

  const two = t.match(/(\d+)\s*(?:x|×|\*|-|,|،|\s)\s*(\d+)/)
  if (two) return { w: Number(two[1]), h: Number(two[2]), crop }

  const one = t.match(/(\d+)/)
  if (one) return { w: Number(one[1]), h: null, crop }

  return null
}

function formatInfo(format) {
  switch (format) {
    case 'png':
    case 'gif':
    case 'svg':
      return { ext: 'png', mime: 'image/png', fmt: 'png' }
    case 'webp':
      return { ext: 'webp', mime: 'image/webp', fmt: 'webp' }
    default:
      return { ext: 'jpg', mime: 'image/jpeg', fmt: 'jpeg' }
  }
}

/* ───────────── HANDLER ───────────── */
const handler = async (m, { conn, text = '', usedPrefix = '.', command }) => {
  const reply = t => conn.sendMessage(m.chat, { text: t }, { quoted: m })
  const react = e => conn.sendMessage(m.chat, { react: { text: e, key: m.key } }).catch(() => {})

  const q = m.quoted || m
  const mime = String(q.msg?.mimetype || q.mimetype || '').toLowerCase()

  if (!/^image\//.test(mime)) {
    return reply(box('الأبعاد',
      'رد على صورة أو ابعتها والأمر في الكابشن',
      `${usedPrefix}${command} ← أبعاد الصورة`,
      `${usedPrefix}${command} 660x540 ← تغيير المقاس`,
      `${usedPrefix}${command} 660x540 قص ← مقاس بالقص`,
      `${usedPrefix}${command} 800 ← عرض 800 بنفس النسبة`
    ))
  }

  const sharp = await loadSharp()
  if (!sharp) return reply('❌ مكتبة sharp مش متسطبة على البوت.')

  await react('📐')

  try {
    const buf = await q.download()
    if (!buf?.length) throw new Error('معرفتش أحمّل الصورة')

    const meta = await sharp(buf).metadata()
    const W = meta.width
    const H = meta.height
    if (!W || !H) throw new Error('مش قادر أقرا أبعاد الصورة')

    const req = parseRequest(text)

    /* ── من غير مقاس: نعرض الأبعاد بس ── */
    if (!req) {
      const g = gcd(W, H)
      await reply(
        `📐 *أبعاد الصورة*\n\n` +
        `↔️ *العرض:* ${W}px\n` +
        `↕️ *الارتفاع:* ${H}px\n` +
        `🔢 *المقاس:* ${W}x${H}\n` +
        `📏 *النسبة:* ${W / g}:${H / g}\n` +
        `🖼️ *الميجابكسل:* ${((W * H) / 1e6).toFixed(2)} MP\n` +
        `🧾 *الصيغة:* ${String(meta.format || '?').toUpperCase()}\n` +
        `💾 *الحجم:* ${fmtSize(buf.length)}\n\n` +
        `✏️ لتغيير المقاس: ${usedPrefix}${command} ${W}x${H}\n\n> ${FOOTER}`
      )
      return react('✅')
    }

    /* ── تغيير المقاس ── */
    let { w, h, crop } = req
    if (!h) h = Math.max(1, Math.round((H * w) / W))   // رقم واحد: نحافظ على النسبة

    if (!w || !h || w < 1 || h < 1) throw new Error('المقاس لازم يكون أكبر من صفر')
    if (w > MAX_SIDE || h > MAX_SIDE) throw new Error(`أقصى عرض أو ارتفاع ${MAX_SIDE}px`)
    if (w * h > MAX_PIXELS) throw new Error(`المقاس كبير على ذاكرة البوت (الحد ${Math.floor(MAX_PIXELS / 1e6)} مليون بيكسل)`)

    const info = formatInfo(meta.format)

    let pipeline = sharp(buf).rotate().resize(w, h, {
      fit: crop ? 'cover' : 'fill',
      position: 'centre',
      withoutEnlargement: false
    })

    if (info.fmt === 'jpeg') pipeline = pipeline.jpeg({ quality: 92 })
    else if (info.fmt === 'webp') pipeline = pipeline.webp({ quality: 92 })
    else pipeline = pipeline.png()

    const out = await pipeline.toBuffer()
    const finalMeta = await sharp(out).metadata()

    const caption =
      `📐 *تم تغيير المقاس*\n\n` +
      `قبل: ${W}x${H}\n` +
      `بعد: *${finalMeta.width}x${finalMeta.height}*\n` +
      `${crop ? '✂️ بالقص من النص' : '↔️ بالتمطيط للمقاس بالظبط'}\n` +
      `💾 ${fmtSize(out.length)}\n\n> ${FOOTER}`

    await conn.sendMessage(m.chat, { image: out, caption }, { quoted: m })

    if (SEND_FILE_TOO) {
      await conn.sendMessage(m.chat, {
        document: out,
        mimetype: info.mime,
        fileName: `resized_${finalMeta.width}x${finalMeta.height}.${info.ext}`,
        caption: '📎 نفس الصورة كملف عشان واتساب ميضغطهاش ويفضل المقاس بالظبط.'
      }, { quoted: m })
    }

    await react('✅')
  } catch (e) {
    console.error('[ابعاد]', e?.message || e)
    await react('❌')
    await reply(`❌ ${e?.message || 'حصل خطأ'}`)
  }
}

handler.help = ['ابعاد [العرضxالارتفاع]']
handler.tags = ['tools']
handler.command = /^(ابعاد|أبعاد|الابعاد|الأبعاد)$/i

export default handler