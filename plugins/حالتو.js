// plugins/حالتو.js
// الاستخدام:
//   1) رد على رسالة حالة اتبعتت/اتشاركت في الجروب بكتابة .حالتو  → يعيد إرسالها
//   2) .حالتو 20110xxxxxxx  (أو عمل منشن لحد في الجروب) → يجيب آخر حالة اتسجلت للرقم ده
//
// ملاحظة مهمة: القسم التاني بيشتغل بس لو حساب البوت أصلًا بيستقبل حالات الرقم ده
// (يعني الشخص حاطط خصوصية حالته تسمح لحساب البوت يشوفها — بالظبط زي أي شخص عادي
// بيفتح واتساب ويشوف الحالة). البوت مش بيكسر خصوصية حد ولا بيجيب حالة شخص مانعها عنه.

import { downloadContentFromMessage } from '@whiskeysockets/baileys'

const MAX_PER_USER = 5
if (!global._statusCache) global._statusCache = new Map() // jid -> [{message, ts}, ...]

const MEDIA = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio' }
// "تم ذكر هذه المجموعة" ولينكات الحالة بتوصل ملفوفة جوه الفيلدات دي
const WRAPPERS = ['statusMentionMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'ephemeralMessage', 'documentWithCaptionMessage']

function unwrap(message) {
    let cur = message
    for (let i = 0; i < 6 && cur; i++) {
        const k = WRAPPERS.find(x => cur[x]?.message)
        if (!k) break
        cur = cur[k].message
    }
    return cur
}

function normalizeNum(raw) {
    const digits = String(raw || '').replace(/[^\d]/g, '')
    return digits ? digits + '@s.whatsapp.net' : null
}

function pushStatus(jid, message) {
    const arr = global._statusCache.get(jid) || []
    arr.push({ message, ts: Date.now() })
    if (arr.length > MAX_PER_USER) arr.shift()
    global._statusCache.set(jid, arr)
}

function attach(conn) {
    if (!conn?.ev || conn.__statusAttached) return
    try {
        const listener = up => {
            for (const raw of up?.messages || []) {
                if (raw?.key?.remoteJid !== 'status@broadcast') continue
                const sender = raw.key.participant || raw.participant
                if (!sender || !raw.message) continue
                pushStatus(sender, raw.message)
            }
        }
        conn.ev.on('messages.upsert', listener)
        conn.__statusAttached = true
        console.log('[حالتو] ✅ المستمع اشتغل')
    } catch (e) { console.error('[حالتو attach]', e.message) }
}

try { attach(global.conn) } catch {}

async function download(media, type) {
    const stream = await downloadContentFromMessage(media, type)
    const chunks = []
    for await (const c of stream) chunks.push(c)
    return Buffer.concat(chunks)
}

async function sendMessageContent(conn, chat, message, quoted) {
    message = unwrap(message) || message
    const key = Object.keys(MEDIA).find(k => message[k])

    if (key) {
        const type = MEDIA[key]
        const media = message[key]
        const buffer = await download(media, type)
        const caption = media.caption || ''

        if (type === 'image') return conn.sendMessage(chat, { image: buffer, caption }, { quoted })
        if (type === 'video') return conn.sendMessage(chat, { video: buffer, caption }, { quoted })
        return conn.sendMessage(chat, { audio: buffer, mimetype: 'audio/mp4', ptt: !!media.ptt }, { quoted })
    }

    const text = message.conversation || message.extendedTextMessage?.text
    if (text) return conn.sendMessage(chat, { text }, { quoted })

    return null
}

async function sendCached(conn, m, target) {
    const cached = global._statusCache.get(target)
    if (!cached?.length) {
        return m.reply('❌ مفيش حالة مسجّلة للرقم ده عندي.\nده بيشتغل بس لو حساب البوت بيشوف حالات الرقم ده أصلًا، ولازم الحالة تكون اتبعتت وقت ما البوت شغال.')
    }

    const last = cached[cached.length - 1]
    const sent = await sendMessageContent(conn, m.chat, last.message, m)
    if (!sent) return m.reply('⚠️ مقدرتش أجهّز الحالة دي.')
}

const handler = async (m, { conn, args }) => {
    attach(conn)

    try {
        const explicitTarget = normalizeNum(args[0]) || m.mentionedJid?.[0]
        const quotedRaw = m.quoted ? (m.quoted.message || m.quoted) : null

        if (quotedRaw) {
            const inner = unwrap(quotedRaw)
            const isStatusCard = WRAPPERS.some(w => quotedRaw[w]) || Object.keys(MEDIA).some(k => inner?.[k])

            if (isStatusCard) {
                const sent = await sendMessageContent(conn, m.chat, quotedRaw, m)
                if (sent) return
                return m.reply('⚠️ مقدرتش أجهّز الحالة دي.')
            }

            // رد عادي على رسالة شخص (مش حالة) وبدون رقم/منشن → هات آخر حالة مسجّلة لصاحب الرسالة
            if (!explicitTarget) {
                const quotedSender = m.quoted.sender || m.quoted.participant || m.quoted.key?.participant
                if (quotedSender) return sendCached(conn, m, quotedSender)
            }
        }

        if (!explicitTarget) {
            return m.reply('⚠️ رد على حالة متشاركة في الجروب، أو رد على شخص، أو اكتب .حالتو مع رقمه.')
        }

        return sendCached(conn, m, explicitTarget)
    } catch (err) {
        console.error('[حالتو]', err.message)
        m.reply('⚠️ حصل خطأ — ' + err.message)
    }
}

handler.help = ['حالتو']
handler.tags = ['ادوات']
handler.command = /^(حالتو|حاله)$/i

export default handler