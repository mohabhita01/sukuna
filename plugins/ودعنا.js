// plugins/ودعنا.js
// .ودعنا          → البوت يبعت الستيكر المحفوظ
// .ودعنا حفظ      → (المطور فقط) رد على الستيكر المطلوب عشان يتحفظ

import fs from 'fs'
import path from 'path'

const SAVED = path.join(process.cwd(), 'Sessions', 'wada3na.webp')      // الستيكر اللي بتحفظه بالأمر
const REPO  = path.join(process.cwd(), 'src', 'stickers', 'wada3na.webp') // أو حط الملف ده في مشروعك (بيفضل بعد كل Redeploy)

let cache = null   // { file, mtime, buf }

function loadSticker() {
    for (const file of [SAVED, REPO]) {
        try {
            if (!fs.existsSync(file)) continue
            const st = fs.statSync(file)
            if (cache && cache.file === file && cache.mtime === st.mtimeMs) return cache.buf
            const buf = fs.readFileSync(file)
            cache = { file, mtime: st.mtimeMs, buf }
            return buf
        } catch (e) {
            console.error('[ودعنا] قراءة الستيكر فشلت:', e?.message || e)
        }
    }
    return null
}

const isSticker = (q) => {
    if (!q) return false
    const mime = String(q.mimetype || q.msg?.mimetype || '').toLowerCase()
    return q.mtype === 'stickerMessage' || mime.includes('webp')
}

const handler = async (m, { conn, text, isROwner, usedPrefix, command }) => {
    const arg = String(text || '').trim()

    // حفظ الستيكر (للمطور فقط)
    if (/^(حفظ|تعيين|set)$/i.test(arg)) {
        if (!isROwner) return m.reply('⛔ تغيير الستيكر للمطور فقط')
        if (!isSticker(m.quoted)) return m.reply(`📌 رد على الستيكر المطلوب بـ *${usedPrefix}${command} حفظ*`)

        try {
            const buf = await m.quoted.download()
            if (!buf?.length || buf.length < 500) return m.reply('❌ ما قدرتش أحمّل الستيكر')
            fs.mkdirSync(path.dirname(SAVED), { recursive: true })
            fs.writeFileSync(SAVED, buf)
            cache = null
            console.log(`[ودعنا] ✅ اتحفظ ستيكر جديد (${buf.length} بايت)`)
            return m.reply(`✅ تم حفظ الستيكر.\nاكتب *${usedPrefix}${command}* وهيتبعت.`)
        } catch (e) {
            console.error('[ودعنا] الحفظ فشل:', e?.message || e)
            return m.reply('❌ فشل حفظ الستيكر')
        }
    }

    // إرسال الستيكر
    const buf = loadSticker()
    if (!buf) {
        return m.reply(`⚠️ لسه ما اتحددش ستيكر.\nالمطور يرد على الستيكر بـ *${usedPrefix}${command} حفظ*`)
    }

    try {
        await conn.sendMessage(m.chat, { sticker: buf }, { quoted: m })
    } catch (e) {
        console.error('[ودعنا] الإرسال فشل:', e?.message || e)
        await m.reply('❌ فشل إرسال الستيكر')
    }
}

handler.help = ['ودعنا']
handler.tags = ['fun']
handler.command = /^(ودعنا)$/i

export default handler