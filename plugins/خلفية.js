// plugins/wallpapers.js
// 🖼️ 4K Wallpapers - أمر الخلفيات

import axios from 'axios'

const BASE_URL = 'https://4kwallpapers.com'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
const MAX_RESULTS = 10      // أقصى عدد خلفيات يتجلب من الصفحة
const SEND_COUNT = 5        // عدد الصور اللي تتبعت
const USE_CAROUSEL = false  // خليها true لو عايز تجرب الكاروسيل (ممكن مايظهرش عندك)

if (!global.wallpaperCache) global.wallpaperCache = {}

/* ───────────── تحميل أدوات المكتبة (للكاروسيل بس) ───────────── */
let _WA = null
async function getWA() {
    if (_WA) return _WA
    for (const name of ['@whiskeysockets/baileys', 'angularsockets']) {
        try {
            const mod = await import(name)
            const pick = k => mod[k] ?? mod.default?.[k]
            const proto = pick('proto')
            if (proto) {
                _WA = {
                    proto,
                    generateWAMessageFromContent: pick('generateWAMessageFromContent'),
                    prepareWAMessageMedia: pick('prepareWAMessageMedia')
                }
                return _WA
            }
        } catch {}
    }
    throw new Error('مقدرتش أحمّل مكتبة الواتساب')
}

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

/* ───────────── البحث في الموقع ───────────── */
async function searchWallpapers(query, page = 1) {
    let slug = query.trim().toLowerCase().replace(/\s+/g, '-')

    const url = page > 1
        ? `${BASE_URL}/search/?q=${slug}&page=${page}`
        : `${BASE_URL}/search/?q=${slug}`

    const res = await axios.get(url, {
        headers: { 'User-Agent': UA },
        timeout: 30000,
        validateStatus: () => true
    })

    if (res.status !== 200) {
        console.log('[Wallpapers] البحث رجّع status', res.status)
        return []
    }

    const text = res.data

    // روابط نسبية: /anime/xxx-12345.html
    const links = text.match(/href="(\/[a-z0-9-]+\/[a-z0-9-]+-\d+\.html)"/g) || []
    const unique = [...new Set(links.map(l => l.replace(/href="|"/g, '')))]

    return unique.map(l => BASE_URL + l)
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

/* ───────────── الإرسال: صور عادية (مضمون) ───────────── */
async function sendImages(conn, m, wallpapers, query, page) {
    let sent = 0
    for (let i = 0; i < wallpapers.length && sent < SEND_COUNT; i++) {
        const w = wallpapers[i]
        if (!w.buf) continue
        try {
            await conn.sendMessage(m.chat, {
                image: w.buf,
                caption: `🖼️ *${w.title}*\n📸 ${sent + 1}/${Math.min(SEND_COUNT, wallpapers.length)}\n\n⬇️ للتحميل بأعلى جودة اكتب:\n.تحميل_خلفية ${i}`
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

    console.log(`[Wallpapers] اتبعت ${sent} صورة`)
}

/* ───────────── الإرسال: كاروسيل (اختياري) ───────────── */
async function sendCarousel(conn, m, wallpapers, query, page) {
    const { proto, generateWAMessageFromContent, prepareWAMessageMedia } = await getWA()

    if (typeof conn.waUploadToServer !== 'function') {
        throw new Error('conn.waUploadToServer مش موجودة')
    }

    const cards = []
    for (let i = 0; i < wallpapers.length; i++) {
        const w = wallpapers[i]
        if (!w.buf) continue
        try {
            const media = await prepareWAMessageMedia(
                { image: w.buf },
                { upload: conn.waUploadToServer }
            )

            const buttons = [
                {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                        display_text: '⬇️ تحميل أعلى جودة',
                        id: '.تحميل_خلفية ' + i
                    })
                }
            ]

            if (i === wallpapers.length - 1) {
                buttons.push({
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                        display_text: `📄 الصفحة ${page + 1}`,
                        id: `.خلفيات ${query} ${page + 1}`
                    })
                })
            }

            cards.push({
                body: proto.Message.InteractiveMessage.Body.fromObject({
                    text: `🖼️ ${w.title.substring(0, 60)}`
                }),
                footer: proto.Message.InteractiveMessage.Footer.fromObject({
                    text: `📄 صفحة ${page} • ${i + 1}/${wallpapers.length}`
                }),
                header: proto.Message.InteractiveMessage.Header.fromObject({
                    title: w.title.substring(0, 50),
                    hasMediaAttachment: true,
                    imageMessage: media.imageMessage
                }),
                nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.fromObject({
                    buttons
                })
            })
        } catch (e) {
            console.error(`[Wallpapers] كارت ${i} فشل:`, e?.message || e)
        }
    }

    if (!cards.length) throw new Error('كل الكروت فشلت')

    const msg = generateWAMessageFromContent(m.chat, {
        viewOnceMessage: {
            message: {
                messageContextInfo: {
                    deviceListMetadata: {},
                    deviceListMetadataVersion: 2
                },
                interactiveMessage: proto.Message.InteractiveMessage.fromObject({
                    body: proto.Message.InteractiveMessage.Body.create({
                        text: `🔍 *نتايج البحث: ${query}*\n📄 الصفحة: ${page}\n📸 عدد الصور: ${cards.length}`
                    }),
                    footer: proto.Message.InteractiveMessage.Footer.create({
                        text: '⛩️ SUKUNA BOT ⛩️'
                    }),
                    header: proto.Message.InteractiveMessage.Header.create({
                        hasMediaAttachment: false
                    }),
                    carouselMessage: proto.Message.InteractiveMessage.CarouselMessage.fromObject({
                        cards
                    })
                })
            }
        }
    }, { userJid: conn.user?.jid || conn.user?.id, quoted: m })

    await conn.relayMessage(m.chat, msg.message, { messageId: msg.key.id })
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
        page = parseInt(lastPart)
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

        const allLinks = await searchWallpapers(searchQuery, page)

        if (!allLinks.length) {
            await react('❌')
            return m.reply(`❌ مفيش نتايج لـ "${query}" (${searchQuery}) في الصفحة ${page}`)
        }

        await react('⏳')

        // بنجيب بيانات أول MAX_RESULTS خلفية بالتوازي
        const links = allLinks.slice(0, MAX_RESULTS)
        const infos = (await Promise.all(links.map(l => getThumbnail(l)))).filter(Boolean)

        if (!infos.length) {
            await react('❌')
            return m.reply('❌ فشل جلب الخلفيات')
        }

        // نزّل الصور المصغرة بنفسنا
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