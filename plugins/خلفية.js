// plugins/wallpapers.js
// 🖼️ 4K Wallpapers - أمر الخلفيات (كاروسيل + ترقيم ذاتي)

import axios from 'axios'
import * as _baileys from '@whiskeysockets/baileys'

const B = _baileys.generateWAMessageFromContent ? _baileys : (_baileys.default || _baileys)
const { proto, generateWAMessageFromContent, generateWAMessageContent } = B

const BASE_URL = 'https://4kwallpapers.com'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
const PER_PAGE = 6              // عدد الخلفيات في كل صفحة من صفحات البوت
const MAX_SITE_PAGES = 8        // أقصى عدد صفحات نجيبها من الموقع للبحث الواحد
const LINKS_TTL = 30 * 60_000   // مدة حفظ الروابط
const USE_CAROUSEL = true       // false = صور عادية دايماً
const CARD_BUTTONS = false      // true = زرار "تحميل أعلى جودة" جوه كل كارت

if (!global.wallpaperCache) global.wallpaperCache = {}
if (!global.wallpaperLinks) global.wallpaperLinks = new Map()

/* ───────────── ترجمة الكلمة للإنجليزي ───────────── */
async function toEnglish(text) {
    if (!/[؀-ۿ]/.test(text)) return text
    try {
        const mod = await import('@vitalets/google-translate-api')
        const tr = mod.translate || mod.default
        const r = await Promise.race([
            tr(text, { to: 'en' }),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))
        ])
        return String(r?.text || '').trim() || text
    } catch (e) {
        console.log('[Wallpapers] ترجمة فشلت:', e?.message)
        return text
    }
}

/* ───────────── البحث في الموقع (صفحة واحدة من صفحات الموقع) ───────────── */
async function fetchSitePage(query, sitePage = 1) {
    const slug = query.trim().toLowerCase().replace(/\s+/g, '-')

    const url = sitePage > 1
        ? `${BASE_URL}/search/?q=${slug}&page=${sitePage}`
        : `${BASE_URL}/search/?q=${slug}`

    const res = await axios.get(url, {
        headers: { 'User-Agent': UA },
        timeout: 30000,
        validateStatus: () => true
    })

    if (res.status !== 200) {
        console.log(`[Wallpapers] صفحة الموقع ${sitePage} رجّعت status ${res.status}`)
        return []
    }

    const text = res.data

    // روابط نسبية: /anime/xxx-12345.html
    const links = text.match(/href="(\/[a-z0-9-]+\/[a-z0-9-]+-\d+\.html)"/g) || []
    const unique = [...new Set(links.map(l => l.replace(/href="|"/g, '')))]

    return unique.map(l => BASE_URL + l)
}

/* ───────────── نجمع روابط كفاية للصفحة المطلوبة ───────────── */
async function getLinks(query, needCount) {
    const key = query.trim().toLowerCase()
    let entry = global.wallpaperLinks.get(key)

    if (!entry || Date.now() - entry.time > LINKS_TTL) {
        entry = { links: [], nextSitePage: 1, done: false, time: Date.now() }
        global.wallpaperLinks.set(key, entry)
    }

    while (entry.links.length < needCount && !entry.done && entry.nextSitePage <= MAX_SITE_PAGES) {
        const found = await fetchSitePage(query, entry.nextSitePage)
        const fresh = found.filter(l => !entry.links.includes(l))
        console.log(`[Wallpapers] صفحة الموقع ${entry.nextSitePage}: ${found.length} رابط (${fresh.length} جديد)`)

        if (!fresh.length) {
            entry.done = true   // مفيش جديد = خلصت النتايج
            break
        }
        entry.links.push(...fresh)
        entry.nextSitePage++
    }

    return entry.links
}

async function getThumbnail(wallpaperUrl) {
    try {
        const res = await axios.get(wallpaperUrl, {
            headers: { 'User-Agent': UA },
            timeout: 30000,
            validateStatus: () => true
        })

        if (res.status !== 200) return null

        const text = res.data
        const title = text.match(/<title>([^<]+)<\/title>/)?.[1]?.replace(' Wallpaper 4K', '').replace(' Wallpaper', '').trim() || 'Wallpaper'

        let thumb = null
        const thumbMatch = text.match(/https:\/\/4kwallpapers\.com\/images\/walls\/thumbs_3t\/\d+\.jpg/)
        if (thumbMatch) {
            thumb = thumbMatch[0]
        } else {
            const anyThumb = text.match(/https:\/\/4kwallpapers\.com\/images\/walls\/thumbs[^"'\s]+\.jpg/)
            if (anyThumb) thumb = anyThumb[0]
        }

        if (!thumb) return null

        return { title, thumb, pageUrl: wallpaperUrl }
    } catch (e) {
        return null
    }
}

/* ───────────── نزّل الصورة المصغرة كـ Buffer ───────────── */
async function fetchThumbBuffer(url) {
    try {
        const res = await axios.get(url, {
            headers: { 'User-Agent': UA, Referer: BASE_URL + '/' },
            responseType: 'arraybuffer',
            timeout: 30000,
            validateStatus: () => true
        })
        const buf = Buffer.from(res.data)
        if (res.status !== 200 || buf.length < 1000) return null
        return buf
    } catch (e) {
        return null
    }
}

/* ───────────── جلب أعلى جودة (بنختار الأكبر بالأبعاد) ───────────── */
async function getHighestQuality(pageUrl) {
    try {
        const res = await axios.get(pageUrl, {
            headers: { 'User-Agent': UA },
            timeout: 30000,
            validateStatus: () => true
        })

        if (res.status !== 200) return null

        const text = res.data
        const links = text.match(/href="(\/images\/wallpapers\/[^"]+)"/g) || []
        const unique = [...new Set(links.map(l => l.replace(/href="|"/g, '')))]

        if (!unique.length) return null

        let bestImage = unique[0]
        let maxPixels = 0

        for (let link of unique) {
            const match = link.match(/-(\d+)x(\d+)-/)
            if (match) {
                const pixels = parseInt(match[1]) * parseInt(match[2])
                if (pixels > maxPixels) {
                    maxPixels = pixels
                    bestImage = link
                }
            }
        }

        return BASE_URL + bestImage
    } catch (e) {
        return null
    }
}

async function downloadImage(url) {
    try {
        const res = await axios.get(url, {
            headers: { 'User-Agent': UA },
            responseType: 'arraybuffer',
            timeout: 120000,
            validateStatus: () => true
        })
        return Buffer.from(res.data)
    } catch (e) {
        return null
    }
}

/* ───────────── الإرسال: كاروسيل ───────────── */
async function sendCarousel(conn, m, wallpapers, query, page) {
    const cards = []

    for (let i = 0; i < wallpapers.length; i++) {
        const w = wallpapers[i]
        if (!w.buf) continue
        try {
            const mediaMsg = await generateWAMessageContent(
                { image: w.buf },
                { upload: conn.waUploadToServer }
            )

            const buttons = CARD_BUTTONS
                ? [{
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                        display_text: '⬇️ تحميل أعلى جودة',
                        id: '.تحميل_خلفية ' + i
                    })
                }]
                : []

            cards.push({
                body: proto.Message.InteractiveMessage.Body.fromObject({
                    text: `🖼️ ${w.title.substring(0, 60)}\n\n⬇️ أعلى جودة: .تحميل_خلفية ${i}`
                }),
                footer: proto.Message.InteractiveMessage.Footer.fromObject({
                    text: `⛩️ SUKUNA BOT ⛩️ • ${cards.length + 1}/${wallpapers.length}`
                }),
                header: proto.Message.InteractiveMessage.Header.fromObject({
                    title: w.title.substring(0, 40),
                    hasMediaAttachment: true,
                    imageMessage: mediaMsg.imageMessage
                }),
                nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.fromObject({ buttons })
            })
        } catch (e) {
            console.error(`[Wallpapers] كارت ${i} فشل:`, e?.message || e)
        }
    }

    if (!cards.length) throw new Error('كل الكروت فشلت')

    const msg = generateWAMessageFromContent(m.chat, {
        viewOnceMessage: {
            message: {
                messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
                interactiveMessage: proto.Message.InteractiveMessage.fromObject({
                    body: proto.Message.InteractiveMessage.Body.create({
                        text: `🖼️ *نتايج: ${query}*\n${cards.length} خلفية • صفحة ${page}\n\n📄 للصفحة التالية: .خلفيات ${query} ${page + 1}`
                    }),
                    footer: proto.Message.InteractiveMessage.Footer.create({ text: 'SukunaBot' }),
                    header: proto.Message.InteractiveMessage.Header.create({ hasMediaAttachment: false }),
                    carouselMessage: proto.Message.InteractiveMessage.CarouselMessage.fromObject({ cards })
                })
            }
        }
    }, { quoted: m })

    await conn.relayMessage(m.chat, msg.message, { messageId: msg.key.id })
    console.log(`[Wallpapers] اتبعت كاروسيل (${cards.length} كارت)`)
}

/* ───────────── الإرسال: صور عادية (احتياطي) ───────────── */
async function sendImages(conn, m, wallpapers, query, page) {
    let sent = 0
    for (let i = 0; i < wallpapers.length; i++) {
        const w = wallpapers[i]
        if (!w.buf) continue
        try {
            await conn.sendMessage(m.chat, {
                image: w.buf,
                caption: `🖼️ *${w.title}*\n\n⬇️ للتحميل بأعلى جودة اكتب:\n.تحميل_خلفية ${i}`
            }, { quoted: m })
            sent++
        } catch (e) {
            console.error(`[Wallpapers] إرسال صورة ${i} فشل:`, e?.message || e)
        }
    }

    if (!sent) throw new Error('معرفتش أبعت ولا صورة')

    await conn.sendMessage(m.chat, {
        text: `📄 للصفحة التالية اكتب:\n.خلفيات ${query} ${page + 1}\n\n> ⛩️ SUKUNA BOT ⛩️`
    }, { quoted: m })

    console.log(`[Wallpapers] اتبعت ${sent} صورة عادية`)
}

/* ───────────── تحميل أعلى جودة (من الأمر أو الزرار) ───────────── */
export async function before(m, { conn }) {
    try {
        if (!m.text || !m.text.startsWith('.تحميل_خلفية')) return false

        const userId = m.sender.split('@')[0]
        const parts = m.text.trim().split(/\s+/)
        const index = parseInt(parts[1])

        if (isNaN(index)) return false

        const cached = global.wallpaperCache[userId]
        if (!cached || !cached[index]) {
            await m.reply('❌ الخلفية مش موجودة. اكتب الأمر تاني.')
            return true
        }

        await m.react('⏳')

        const wallpaper = cached[index]
        const highQualityUrl = await getHighestQuality(wallpaper.pageUrl)

        if (!highQualityUrl) {
            await m.react('❌')
            await m.reply('❌ فشل جلب الجودة العالية')
            return true
        }

        const buffer = await downloadImage(highQualityUrl)
        if (!buffer || buffer.length < 1000) {
            await m.react('❌')
            await m.reply('❌ فشل تحميل الصورة')
            return true
        }

        await conn.sendMessage(m.chat, {
            document: buffer,
            mimetype: 'image/jpeg',
            fileName: wallpaper.title + '.jpg',
            caption: `🖼️ *${wallpaper.title}*\n📐 جودة عالية\n💾 ${(buffer.length / 1048576).toFixed(2)} MB`
        }, { quoted: m })

        await m.react('✅')
        return true
    } catch (e) {
        console.error('[Wallpaper-Download]', e)
        return false
    }
}

/* ───────────── الأمر ───────────── */
let handler = async (m, { conn, text }) => {
    const react = async (emoji) => {
        try { await conn.sendMessage(m.chat, { react: { text: emoji, key: m.key } }) } catch {}
    }

    if (!text) {
        return m.reply(`🖼️ *أمر الخلفيات 4K*\n\n📌 *الاستخدام:*\n.خلفيات <كلمة البحث> [رقم الصفحة]\n\n💡 *أمثلة:*\n.خلفيات anime girl\n.خلفيات naruto\n.خلفيات سوكونا\n.خلفيات car 2\n\n🔍 البحث من موقع 4kwallpapers.com`)
    }

    const parts = text.trim().split(/\s+/)
    let page = 1

    const lastPart = parts[parts.length - 1]
    if (/^\d+$/.test(lastPart) && parts.length > 1) {
        page = Math.max(1, parseInt(lastPart))
        parts.pop()
    }

    const query = parts.join(' ')

    if (!query) {
        return m.reply('❌ اكتب كلمة البحث')
    }

    await react('🔍')

    try {
        const searchQuery = await toEnglish(query)
        console.log(`[Wallpapers] بحث: "${searchQuery}" (صفحة ${page})`)

        // الصفحة N = الروابط من (N-1)*6 لحد N*6 من كل نتايج البحث
        const start = (page - 1) * PER_PAGE
        const allLinks = await getLinks(searchQuery, start + PER_PAGE)
        const links = allLinks.slice(start, start + PER_PAGE)

        if (!links.length) {
            await react('❌')
            if (page > 1 && allLinks.length) {
                const totalPages = Math.ceil(allLinks.length / PER_PAGE)
                return m.reply(`❌ مفيش صفحة ${page} لـ "${query}"\nآخر صفحة: ${totalPages}`)
            }
            return m.reply(`❌ مفيش نتايج لـ "${query}" (${searchQuery})`)
        }

        await react('⏳')

        const infos = (await Promise.all(links.map(l => getThumbnail(l)))).filter(Boolean)

        if (!infos.length) {
            await react('❌')
            return m.reply('❌ فشل جلب الخلفيات')
        }

        const wallpapers = await Promise.all(infos.map(async w => ({ ...w, buf: await fetchThumbBuffer(w.thumb) })))
        const ready = wallpapers.filter(w => w.buf)
        console.log(`[Wallpapers] ${infos.length} خلفية، ${ready.length} صورة اتحمّلت`)

        if (!ready.length) {
            await react('❌')
            return m.reply('❌ لقيت نتايج بس معرفتش أحمّل الصور')
        }

        // نخزّن بدون الـ buffer عشان الذاكرة
        const userId = m.sender.split('@')[0]
        global.wallpaperCache[userId] = wallpapers.map(({ title, thumb, pageUrl }) => ({ title, thumb, pageUrl }))

        if (USE_CAROUSEL) {
            try {
                await sendCarousel(conn, m, wallpapers, query, page)
            } catch (e) {
                console.error('[Wallpapers] الكاروسيل فشل، هبعت صور عادية:', e?.message || e)
                await sendImages(conn, m, wallpapers, query, page)
            }
        } else {
            await sendImages(conn, m, wallpapers, query, page)
        }

        await react('✅')

    } catch (e) {
        console.error('[Wallpapers]', e)
        await react('❌')
        m.reply('❌ خطأ: ' + e.message)
    }
}

handler.command = /^(خلفيات|خلفية|wallpapers|wallpaper)$/i
handler.tags = ['downloader']
handler.help = ['خلفيات <بحث> [صفحة]']
handler.before = before

export default handler