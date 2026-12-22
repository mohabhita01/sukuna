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

// كارت "تم ذكر هذه المجموعة" بيكون نص عادي (extendedTextMessage غالبًا) جوه contextInfo
// بتاعه فيه quotedMessage هو الحالة الأصلية نفسها، وremoteJid بيبقى status@broadcast
function findStatusMention(message) {
    if (!message || typeof message !== 'object') return null
    for (const key of Object.keys(message)) {
        const ctx = message[key]?.contextInfo
        if (ctx?.quotedMessage && ctx.remoteJid === 'status@broadcast') {
            return { msg: ctx.quotedMessage, author: ctx.participant || null }
        }
    }
    return null
}

function shapeKeys(o, d = 0) {
    if (!o || typeof o !== 'object' || d > 3) return o
    const out = {}
    for (const k of Object.keys(o)) out[k] = (o[k] && typeof o[k] === 'object') ? shapeKeys(o[k], d + 1) : true
    return out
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
            // كارت "تم ذكر هذه المجموعة" → الحالة الحقيقية جوه contextInfo.quotedMessage
            const mention = findStatusMention(quotedRaw)
            if (mention) {
                if (mention.author) pushStatus(mention.author, mention.msg)
                const sent = await sendMessageContent(conn, m.chat, mention.msg, m)
                if (sent) return
            }

            // حالة متشاركة/متبعوتة مباشرة في الجروب (صورة/فيديو/صوت فعلي)
            const inner = unwrap(quotedRaw)
            const isStatusCard = !mention && (WRAPPERS.some(w => quotedRaw[w]) || Object.keys(MEDIA).some(k => inner?.[k]))

            if (isStatusCard) {
                const sent = await sendMessageContent(conn, m.chat, quotedRaw, m)
                if (sent) return
            }

            // رد عادي على رسالة شخص (مش حالة) وبدون رقم/منشن → هات آخر حالة مسجّلة لصاحب الرسالة
            if (!explicitTarget) {
                const quotedSender = mention?.author || m.quoted.sender || m.quoted.participant || m.quoted.key?.participant
                if (quotedSender) return sendCached(conn, m, quotedSender)
            }

            if (!explicitTarget) {
                console.error('[حالتو] شكل الرسالة اللي ما عرفتش أتعامل معاها:', JSON.stringify(shapeKeys(quotedRaw)).slice(0, 500))
                return m.reply('⚠️ مقدرتش أعرف نوع الرسالة دي.')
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