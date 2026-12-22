// plugins/viewonce.js — كشف رسائل "عرض لمرة واحدة" والفويسات
// الاستخدام: رد على رسالة عرض لمرة واحدة بكلمة .ع

import { downloadContentFromMessage } from '@whiskeysockets/baileys'

const VER = 10
const MAX_CACHE = 500
const WRAPPERS = [
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'viewOnceMessageV3',
    'viewOnceMessageV4',
    'ephemeralMessage',
    'documentWithCaptionMessage',
    'editedMessage',
    'associatedChildMessage'
]
const MEDIA = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio' }

if (!global._voCache) global._voCache = new Map()
if (!global._voByMedia) global._voByMedia = new Map()
if (!global._voByChat) global._voByChat = new Map()
if (!global._voRecentMedia) global._voRecentMedia = new Map()
if (global.__voSeenVer !== VER) { global._voSeen = []; global.__voSeenVer = VER }
if (!global._voSeen) global._voSeen = []
global._voCount = global._voCount || 0

export function shape(o, d = 0) {
    if (!o || typeof o !== 'object') return typeof o === 'boolean' ? o : '·'
    if (d > 3) return '…'
    const out = {}
    for (const k of Object.keys(o).filter(k => !/key$|sha|enc|url|path|thumbnail|signature|hash/i.test(k)).slice(0, 14)) out[k] = shape(o[k], d + 1)
    return out
}

function mediaKeyId(media) {
    if (!media || typeof media !== 'object') return null
    const raw = media.fileSha256 || media.fileEncSha256 || media.mediaKey
    if (!raw) return null
    if (typeof raw === 'string') return raw
    try { return Buffer.from(raw).toString('base64') } catch { return null }
}

function hasDownloadableMedia(media) {
    return Boolean(media && typeof media === 'object' && (media.mediaKey || media.directPath || media.url))
}

function putCache(map, key, val) {
    if (!key) return
    map.delete(key)
    map.set(key, val)
    if (map.size > MAX_CACHE) {
        const first = map.keys().next().value
        map.delete(first)
    }
}

export function unwrap(message) {
    let cur = message, wrapped = false
    const seen = new Set()
    for (let i = 0; i < 8 && cur && typeof cur === 'object'; i++) {
        if (seen.has(cur)) break
        seen.add(cur)

        const k = WRAPPERS.find(x => cur[x]?.message)
        if (k) {
            if (/viewonce/i.test(k)) wrapped = true
            cur = cur[k].message
            continue
        }

        const dynKey = Object.keys(cur).find(
            x => /viewonce/i.test(x) && cur[x] && typeof cur[x] === 'object' && cur[x].message
        )
        if (dynKey) {
            wrapped = true
            cur = cur[dynKey].message
            continue
        }
        break
    }
    return { inner: cur, wrapped }
}

function hasViewOnceFlag(media, rawMessage, wrapped) {
    if (wrapped) return true
    if (!media || typeof media !== 'object') return false
    if (media.viewOnce === true || media.isViewOnce === true) return true
    if (media.contextInfo?.isViewOnce === true) return true
    if (rawMessage?.viewOnce === true || rawMessage?.isViewOnce === true) return true
    return false
}

export function findViewOnce(message, { allowUnflaggedAudio = false, allowAnyMedia = false } = {}) {
    if (!message || typeof message !== 'object') return null
    const { inner, wrapped } = unwrap(message)
    if (!inner || typeof inner !== 'object') return null

    for (const key of Object.keys(MEDIA)) {
        const media = inner[key]
        if (!media || typeof media !== 'object') continue
        if (
            hasViewOnceFlag(media, message, wrapped) ||
            allowAnyMedia ||
            (key === 'audioMessage' && allowUnflaggedAudio)
        ) {
            return { type: MEDIA[key], media }
        }
    }

    for (const val of Object.values(inner)) {
        if (val && typeof val === 'object' && val.message) {
            const nested = findViewOnce(val.message, { allowUnflaggedAudio: false, allowAnyMedia })
            if (nested) return nested
        }
    }
    return null
}

function pushChatEntry(map, chat, entry, limit = 25) {
    if (!chat) return
    const list = map.get(chat) || []
    list.push(entry)
    if (list.length > limit) list.shift()
    map.set(chat, list)
}

function store(raw) {
    try {
        const id = raw?.key?.id
        const chat = raw?.key?.remoteJid
        if (id && !raw.message) {
            global._voSeen.push(`بدون محتوى: id=${id} stub=${raw.messageStubType ?? '-'} params=${JSON.stringify(raw.messageStubParameters || []).slice(0, 80)}`)
            if (global._voSeen.length > 8) global._voSeen.shift()
            return
        }
        if (!id || !raw.message) return
        global._voCount++

        const { senderKeyDistributionMessage, ...rest } = raw.message
        const sh = JSON.stringify(shape(rest))
        const plain = Object.keys(rest).every(k => ['conversation', 'extendedTextMessage', 'messageContextInfo', 'reactionMessage', 'senderKeyDistributionMessage'].includes(k))
        if (!plain) {
            global._voSeen.push(sh.slice(0, 200) + (raw.messageStubType ? ' stub=' + raw.messageStubType : ''))
            if (global._voSeen.length > 8) global._voSeen.shift()
        }

        const anyMedia = findViewOnce(raw.message, { allowAnyMedia: true })
        if (anyMedia && hasDownloadableMedia(anyMedia.media)) {
            const mediaEntry = { raw, ts: Date.now(), type: anyMedia.type, media: anyMedia.media, id }
            pushChatEntry(global._voRecentMedia, chat, mediaEntry, 30)
            const mKey = mediaKeyId(anyMedia.media)
            if (mKey) putCache(global._voByMedia, mKey, mediaEntry)
        }

        const found = findViewOnce(raw.message)
        if (!found) return

        const entry = { raw, ts: Date.now(), type: found.type, media: found.media, id }
        putCache(global._voCache, id, entry)
        const mKey = mediaKeyId(found.media)
        if (mKey) putCache(global._voByMedia, mKey, entry)
        pushChatEntry(global._voByChat, chat, entry, 25)
        console.log('[عرض] ✅ اتسجلت رسالة عرض مرة واحدة:', id, found.type)
    } catch (e) { console.error('[عرض store]', e.message) }
}

function attach(conn) {
    if (!conn?.ev || conn.__voAttached === VER) return
    try {
        if (conn.__voListener) conn.ev.off('messages.upsert', conn.__voListener)
        const listener = up => {
            for (const raw of up?.messages || []) store(raw)
        }
        conn.ev.on('messages.upsert', listener)
        conn.__voListener = listener
        conn.__voAttached = VER
        console.log('[عرض] ✅ المستمع اشتغل')
    } catch (e) { console.error('[عرض attach]', e.message) }
}

try { attach(global.conn) } catch {}

function normalizeMediaForDownload(media) {
    const copy = { ...media }
    for (const k of ['mediaKey', 'fileSha256', 'fileEncSha256']) {
        if (typeof copy[k] === 'string') {
            try { copy[k] = Buffer.from(copy[k], 'base64') } catch {}
        }
    }
    return copy
}

async function download(media, type) {
    const normalized = normalizeMediaForDownload(media)
    const stream = await downloadContentFromMessage(normalized, type)
    const chunks = []
    for await (const c of stream) chunks.push(c)
    return Buffer.concat(chunks)
}

function extractContextInfo(message) {
    const { inner } = unwrap(message)
    if (!inner || typeof inner !== 'object') return null
    if (inner.contextInfo?.quotedMessage) return inner.contextInfo
    for (const v of Object.values(inner)) {
        if (v && typeof v === 'object' && v.contextInfo?.quotedMessage) {
            return v.contextInfo
        }
    }
    return null
}

const handler = async (m, { conn }) => {
    attach(conn)
    try {
        const ctx = extractContextInfo(m.message) || (m.quoted?.fakeObj?.message && extractContextInfo(m.quoted.fakeObj.message))
        const quotedMsg = ctx?.quotedMessage || m.quoted?.message || m.quoted?.msg
        if (!quotedMsg) return m.reply('⚠️ رد على رسالة عرض لمرة واحدة بكتابة .ع')

        const stanzaId = ctx?.stanzaId || m.quoted?.key?.id || m.quoted?.id
        const cachedById = stanzaId ? global._voCache.get(stanzaId) : null

        const quotedFound = findViewOnce(quotedMsg, {
            allowUnflaggedAudio: Boolean(m.quoted?.msg?.ptt || quotedMsg?.audioMessage?.ptt)
        })
        const quotedMediaKey = mediaKeyId(quotedFound?.media)
        const cachedByMedia = quotedMediaKey ? global._voByMedia.get(quotedMediaKey) : null

        const chatVoList = global._voByChat.get(m.chat) || []
        const recentVoEntry = [...chatVoList].reverse().find(e => Date.now() - e.ts < 10 * 60 * 1000)

        const recentMediaList = global._voRecentMedia.get(m.chat) || []
        const expectedType = quotedMsg?.audioMessage ? 'audio' : quotedMsg?.videoMessage ? 'video' : quotedMsg?.imageMessage ? 'image' : null
        const recentMediaEntry = [...recentMediaList].reverse().find(e =>
            Date.now() - e.ts < 5 * 60 * 1000 && (!expectedType || e.type === expectedType)
        )

        const entry = cachedById || cachedByMedia || recentVoEntry || recentMediaEntry
        const found =
            (entry && hasDownloadableMedia(entry.media) && { type: entry.type, media: entry.media }) ||
            (entry && findViewOnce(entry.raw.message, { allowUnflaggedAudio: true, allowAnyMedia: true })) ||
            (hasDownloadableMedia(quotedFound?.media) && quotedFound)

        if (!found || !hasDownloadableMedia(found.media)) {
            return m.reply(`❌ مقدرتش ألاقي الرسالة دي (واتساب بعتها بدون مفاتيح ميديا في الـ quote، ومفيش نسخة محفوظة في الكاش).\n\n🔧 فحص:\n• المسجّل: ${global._voCache.size}\n• ميديا حديثة في الشات: ${recentMediaList.length}\n• المستمع: ${conn.__voAttached === VER ? 'شغال' : 'مش شغال'}\n• رسائل شافها المستمع: ${global._voCount}\n• شكل الرسالة اللي رديت عليها:\n${JSON.stringify(shape(quotedMsg)).slice(0, 400)}\n• آخر رسائل مش نص وصلت:\n${global._voSeen.join('\n') || '(ولا واحدة)'}`)
        }

        if (stanzaId && entry) putCache(global._voCache, stanzaId, entry)

        await conn.sendMessage(m.chat, { react: { text: '👁️', key: m.key } }).catch(() => {})
        const buffer = await download(found.media, found.type)
        const caption = found.media.caption || '👁️ *تم الكشف*'

        if (found.type === 'image') return conn.sendMessage(m.chat, { image: buffer, caption }, { quoted: m })
        if (found.type === 'video') return conn.sendMessage(m.chat, { video: buffer, caption }, { quoted: m })

        const isPtt = Boolean(found.media.ptt)
        const mime = found.media.mimetype || (isPtt ? 'audio/ogg; codecs=opus' : 'audio/mp4')
        return conn.sendMessage(m.chat, { audio: buffer, mimetype: mime, ptt: isPtt }, { quoted: m })
    } catch (err) {
        console.error('[عرض]', err.message)
        m.reply('⚠️ فشل التحميل — ' + err.message)
    }
}

handler.all = async function () { attach(this) }

handler.help = ['فضح', 'عرض']
handler.tags = ['ادوات']
handler.command = /^(ع|عرض|view|فضح|vv)$/i

export default handler