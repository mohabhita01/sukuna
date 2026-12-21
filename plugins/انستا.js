// plugins/انستا.js
// ✧ Instagram Downloader 🎬 (v8)
// - لو مزوّد رجّع روابط بس تحميلها فشل → بيكمّل على المزوّد اللي بعده
// - إعادة محاولة تلقائية لأخطاء الشبكة المؤقتة (EAI_AGAIN وغيرها) + IPv4
// - مزوّدات الكوكيز بتتخطى 10 دقايق لو الجلسة مرفوضة (توفير وقت)

import axios from 'axios'
import https from 'https'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFile } from 'child_process'

const DEBUG = true // يعرض تفاصيل الفشل في رسالة الواتساب (خليه false بعد ما يشتغل)

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const IG_APP_UA = 'Instagram 275.0.0.27.98 Android (33/13; 420dpi; 1080x2400; samsung; SM-G991B; o1s; exynos2100; en_US; 458229237)'
const IG_WEB_APP_ID = '936619743392459'
const IG_MOBILE_APP_ID = '567067343352427'

// IPv4 فقط: بيقلل مشاكل DNS/IPv6 المتقطعة على السيرفرات
const agent4 = new https.Agent({ family: 4 })

const send = (conn, m, text) => conn.sendMessage(m.chat, { text }, { quoted: m })
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

const SKIP_KEYS = /thumb|preview|cover|avatar|profile|poster|icon|logo/i

export function extractMedia(data) {
    const found = new Set()
    const walk = (node, key = '') => {
        if (node == null) return
        if (typeof node === 'string') {
            if (/^https?:\/\//i.test(node) && !SKIP_KEYS.test(key)) found.add(node.replace(/&amp;/g, '&'))
            return
        }
        if (Array.isArray(node)) return node.forEach(x => walk(x, key))
        if (typeof node === 'object') for (const [k, v] of Object.entries(node)) walk(v, k)
    }
    walk(data)
    return [...found]
}

export function extractFromHtml(html) {
    const out = new Set()
    for (const m of String(html).matchAll(/download-items__btn[^>]*>\s*<a[^>]*href="([^"]+)"/g)) out.add(m[1].replace(/&amp;/g, '&'))
    if (!out.size) {
        for (const m of String(html).matchAll(/<a[^>]+href="(https?:\/\/[^"]+)"/g)) {
            const u = m[1].replace(/&amp;/g, '&')
            if (/\.(mp4|jpg|jpeg|png|webp)(\?|$)|dl\.|download|cdn/i.test(u)) out.add(u)
        }
    }
    if (!out.size) {
        for (const m of String(html).matchAll(/<(?:video|source)[^>]+src="(https?:\/\/[^"]+)"/gi)) {
            out.add(m[1].replace(/&amp;/g, '&'))
        }
    }
    return [...out]
}

const snippet = d => {
    try { return (typeof d === 'string' ? d : JSON.stringify(d)).replace(/\s+/g, ' ').slice(0, 110) } catch { return '' }
}

// ━━━ إعادة المحاولة لأخطاء DNS/اتصال مؤقتة بس (مش timeout ولا ENOTFOUND — دول بيطوّلوا من غير فايدة) ━━━
const TRANSIENT = /EAI_AGAIN|ECONNRESET|socket hang up/i
async function withRetry(fn, tries = 2, delayMs = 700) {
    let last
    for (let i = 0; i < tries; i++) {
        try { return await fn() } catch (e) {
            last = e
            const why = `${e?.code || ''} ${e?.message || ''}`
            if (i === tries - 1 || !TRANSIENT.test(why)) throw e
            await sleep(delayMs * (i + 1))
        }
    }
    throw last
}

// حد أقصى لوقت كل مزوّد
const PROVIDER_TIMEOUT = 30_000
const withTimeout = (promise, ms, label) => Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout ${ms / 1000}ث`)), ms))
])

// ━━━ الكوكيز ━━━
function getCookieString() {
    const raw = (process.env.IG_COOKIES || '').trim()
    if (raw.includes('sessionid=')) return raw

    const local = path.join(process.cwd(), 'ig_cookies.txt')
    const src = raw && raw.includes('\t') ? raw : (fs.existsSync(local) ? fs.readFileSync(local, 'utf8') : '')
    if (!src) return ''

    const pairs = []
    for (const line of src.split('\n')) {
        const l = line.replace(/^#HttpOnly_/, '').trim()
        if (!l || l.startsWith('#')) continue
        const p = l.split('\t')
        if (p.length >= 7 && /instagram\.com$/i.test(p[0].replace(/^\./, ''))) pairs.push(`${p[5]}=${p[6]}`)
    }
    return pairs.join('; ')
}

const IMPORTANT_COOKIES = ['sessionid', 'csrftoken', 'ds_user_id', 'mid', 'ig_did', 'datr']
function cookieSummary(cookie) {
    const names = cookie.split(';').map(p => p.split('=')[0].trim()).filter(Boolean)
    return { count: names.length, missing: IMPORTANT_COOKIES.filter(n => !names.includes(n)) }
}

function cookiesToNetscape(cookie) {
    const lines = ['# Netscape HTTP Cookie File']
    for (const part of cookie.split(';')) {
        const i = part.indexOf('=')
        if (i < 0) continue
        const k = part.slice(0, i).trim()
        const v = part.slice(i + 1).trim()
        if (k) lines.push(['.instagram.com', 'TRUE', '/', 'TRUE', '2147483647', k, v].join('\t'))
    }
    return lines.join('\n') + '\n'
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const shortcodeToId = (sc) => {
    let id = 0n
    for (const c of sc) id = id * 64n + BigInt(B64.indexOf(c))
    return id.toString()
}
const parseIgUrl = (url) => String(url).match(/instagram\.com\/(?:[^/?#]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i)

const webHeaders = (cookie, shortcode) => ({
    'User-Agent': UA,
    'X-IG-App-ID': IG_WEB_APP_ID,
    'X-CSRFToken': /csrftoken=([^;]+)/.exec(cookie)?.[1] || '',
    'X-Requested-With': 'XMLHttpRequest',
    'X-ASBD-ID': '129477',
    'X-IG-WWW-Claim': '0',
    Referer: shortcode ? `https://www.instagram.com/p/${shortcode}/` : 'https://www.instagram.com/',
    Origin: 'https://www.instagram.com',
    'Accept-Language': 'en-US,en;q=0.9',
    Accept: 'application/json, text/plain, */*',
    Cookie: cookie
})

const mobileHeaders = (cookie) => ({
    'User-Agent': IG_APP_UA,
    'X-IG-App-ID': IG_MOBILE_APP_ID,
    'X-CSRFToken': /csrftoken=([^;]+)/.exec(cookie)?.[1] || '',
    Cookie: cookie,
    Accept: '*/*'
})

// ━━━ تصنيف رد إنستجرام (JSON أو HTML) ━━━
const isHtml = (d) => typeof d === 'string' && /^\s*(<!doctype html|<html)/i.test(d)

function classifyIg(data) {
    if (isHtml(data)) return 'رجّع صفحة HTML (الجلسة مش مقبولة أو الـ IP محجوب)'
    const msg = String(data?.message || data?.error_type || data?.error_title || '').toLowerCase()
    if (/login_required|please log in/.test(msg)) return 'login_required (الجلسة مش مقبولة)'
    if (/challenge|checkpoint/.test(msg)) return 'challenge/checkpoint (إنستجرام طالب تأكيد هوية)'
    if (/feedback_required|spam/.test(msg)) return 'feedback_required (الحساب متقيّد مؤقتاً)'
    if (/rate|wait|limit|too many/.test(msg)) return 'rate limit (طلبات كتير)'
    if (/something went wrong/.test(msg)) return 'رفض عام "something went wrong"'
    return snippet(data?.message || data)
}

// لو الجلسة اترفضت، نتخطى مزوّدات الكوكيز 10 دقايق
let cookiesBadUntil = 0
const markCookiesBad = () => { cookiesBadUntil = Date.now() + 10 * 60_000 }

async function fetchMediaInfo(url, mode) {
    const cookie = getCookieString()
    if (!cookie) throw new Error('مفيش كوكيز (حط IG_COOKIES)')
    const mm = parseIgUrl(url)
    if (!mm) throw new Error('الرابط مش منشور/ريل (ستوري غير مدعوم هنا)')

    const mediaId = shortcodeToId(mm[1])
    const endpoint = mode === 'web'
        ? `https://www.instagram.com/api/v1/media/${mediaId}/info/`
        : `https://i.instagram.com/api/v1/media/${mediaId}/info/`

    let r
    try {
        r = await withRetry(() => axios.get(endpoint, {
            headers: mode === 'web' ? webHeaders(cookie, mm[1]) : mobileHeaders(cookie),
            httpsAgent: agent4,
            timeout: 25000
        }))
    } catch (e) {
        const s = e.response?.status
        if (s === 404) throw new Error('المنشور مش موجود أو private')
        if (s === 400 || s === 401 || s === 403) { markCookiesBad(); throw new Error(`HTTP ${s} — ${classifyIg(e.response?.data)}`) }
        throw e
    }

    if (isHtml(r.data) || r.data?.status === 'fail') { markCookiesBad(); throw new Error(classifyIg(r.data)) }

    const item = r.data?.items?.[0]
    if (!item) throw new Error('رد فاضي: ' + snippet(r.data))

    const pick = (it) => it.video_versions?.[0]?.url || it.image_versions2?.candidates?.[0]?.url
    const nodes = item.carousel_media?.length ? item.carousel_media : [item]
    const links = nodes.map(pick).filter(Boolean)
    if (!links.length) throw new Error('مفيش روابط في الرد')
    return links
}

const viaWeb = (url) => fetchMediaInfo(url, 'web')
const viaMobile = (url) => fetchMediaInfo(url, 'mobile')

const ytdlp = (url) => new Promise((resolve, reject) => {
    const cookie = getCookieString()
    let tmp = null
    const cookieArgs = []

    if (cookie) {
        tmp = path.join(os.tmpdir(), `igcookies_${process.pid}_${Date.now()}.txt`)
        fs.writeFileSync(tmp, cookiesToNetscape(cookie))
        cookieArgs.push('--cookies', tmp)
    }

    execFile('yt-dlp', ['-g', '-f', 'b/best', '--no-warnings', ...cookieArgs, url], { timeout: 45000, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
        if (tmp) { try { fs.unlinkSync(tmp) } catch {} }
        if (err) return reject(new Error(err.code === 'ENOENT' ? 'yt-dlp مش موجود في PATH' : (String(stderr || err.message).split('\n').find(l => /ERROR/.test(l)) || err.message).slice(0, 140)))
        const links = String(stdout).split('\n').map(s => s.trim()).filter(s => /^https?:\/\//.test(s))
        links.length ? resolve(links) : reject(new Error('yt-dlp: مفيش روابط'))
    })
})

const viaPackage = (pkg, call) => async (url) => {
    let mod
    try { mod = await import(pkg) } catch (e) {
        throw new Error(e?.code === 'ERR_MODULE_NOT_FOUND' ? `${pkg} مش متثبتة (npm i ${pkg})` : `${pkg}: ${String(e?.message).slice(0, 100)}`)
    }
    const data = await withRetry(() => call(mod, url), 2)
    const links = extractMedia(data)
    if (!links.length) throw new Error('مفيش روابط: ' + snippet(data))
    return links
}

const ajaxSearch = (host) => async (url) => {
    const r = await withRetry(() => axios.post(`https://${host}/api/ajaxSearch`,
        new URLSearchParams({ q: url, t: 'media', lang: 'en' }).toString(),
        {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA, Origin: `https://${host}`, Referer: `https://${host}/` },
            httpsAgent: agent4,
            timeout: 25000
        }))
    const html = r.data?.data
    if (typeof html !== 'string' || !html) throw new Error('رد فاضي: ' + snippet(r.data))
    if (html.startsWith('eval(')) throw new Error('الموقع بقى يرجّع كود مشفّر (محتاج فك)')
    const links = extractFromHtml(html)
    if (!links.length) throw new Error('مفيش روابط في الـ HTML: ' + snippet(html))
    return links
}

const viaEmbedMirror = async (url) => {
    const mm = parseIgUrl(url)
    if (!mm) throw new Error('الرابط غير صالح')
    const [, sc] = mm
    const type = /\/reel\//i.test(url) ? 'reel' : 'p'
    const candidates = [
        `https://www.ddinstagram.com/${type}/${sc}/`,
        `https://kkinstagram.com/${type}/${sc}/`
    ]
    for (const target of candidates) {
        try {
            const res = await withRetry(() => axios.get(target, {
                headers: { 'User-Agent': UA, Accept: 'text/html,*/*' },
                httpsAgent: agent4,
                timeout: 20000,
                maxRedirects: 5
            }), 2)
            const html = typeof res.data === 'string' ? res.data : ''
            const links = extractFromHtml(html)
            if (links.length) return links
        } catch {}
    }
    throw new Error('لم يتم العثور على وسائط في المرايا البديلة')
}

// ━━━ صفحة الـ embed الرسمية بتاعة إنستجرام (من غير تسجيل دخول) ━━━
const unesc = (x) => String(x).replace(/\\u0026/g, '&').replace(/\\u0025/g, '%').replace(/\\\//g, '/').replace(/\\"/g, '"').replace(/&amp;/g, '&')

export function extractFromEmbed(html) {
    const out = []

    // 1) contextJSON → gql_data.shortcode_media (فيديو/صور/كاروسيل)
    const ctx = String(html).match(/"contextJSON":"((?:\\.|[^"\\])*)"/)
    if (ctx) {
        try {
            const json = JSON.parse(JSON.parse('"' + ctx[1] + '"'))
            const sm = json?.gql_data?.shortcode_media || json?.shortcode_media
            if (sm) {
                const nodes = sm.edge_sidecar_to_children?.edges?.map(e => e.node) || [sm]
                for (const n of nodes) out.push(n?.is_video ? n.video_url : n?.display_url)
            }
        } catch {}
    }

    // 2) بحث مباشر عن روابط الفيديو/الصورة في الـ JSON
    if (!out.filter(Boolean).length) {
        for (const m of String(html).matchAll(/"video_url":"([^"]+)"/g)) out.push(unesc(m[1]))
        if (!out.filter(Boolean).length) for (const m of String(html).matchAll(/"display_url":"([^"]+)"/g)) out.push(unesc(m[1]))
    }

    // 3) وسوم HTML
    if (!out.filter(Boolean).length) {
        for (const m of String(html).matchAll(/<video[^>]+src="([^"]+)"/gi)) out.push(m[1].replace(/&amp;/g, '&'))
        for (const m of String(html).matchAll(/class="EmbeddedMediaImage"[^>]+src="([^"]+)"/gi)) out.push(m[1].replace(/&amp;/g, '&'))
    }

    return [...new Set(out.filter(u => /^https?:\/\//i.test(u || '')))]
}

const viaEmbed = async (url) => {
    const mm = parseIgUrl(url)
    if (!mm) throw new Error('الرابط مش منشور/ريل')
    const sc = mm[1]
    const pages = [`https://www.instagram.com/p/${sc}/embed/captioned/`, `https://www.instagram.com/p/${sc}/embed/`]
    let lastErr
    for (const page of pages) {
        try {
            const r = await withRetry(() => axios.get(page, {
                headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*', 'Accept-Language': 'en-US,en;q=0.9' },
                httpsAgent: agent4,
                timeout: 20000,
                maxRedirects: 5
            }))
            const html = typeof r.data === 'string' ? r.data : ''
            if (!html) throw new Error('رد فاضي')
            const links = extractFromEmbed(html)
            if (links.length) return links
            lastErr = new Error('الصفحة اتفتحت بس من غير وسائط (غالباً المنشور private أو إنستجرام قفل الـ embed)')
        } catch (e) { lastErr = e }
    }
    throw lastErr || new Error('embed: مفيش وسائط')
}

// ━━━ Cobalt (اختياري): سيرفر cobalt بتاعك أو أي نسخة متاحة ━━━
// COBALT_API_URL=https://your-cobalt.up.railway.app   و (اختياري) COBALT_API_KEY=...
const COBALT_URL = (process.env.COBALT_API_URL || '').trim().replace(/\/+$/, '')
const COBALT_KEY = (process.env.COBALT_API_KEY || '').trim()

const viaCobalt = async (url) => {
    const r = await withRetry(() => axios.post(`${COBALT_URL}/`, { url, videoQuality: '720' }, {
        headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'User-Agent': UA,
            ...(COBALT_KEY ? { Authorization: `Api-Key ${COBALT_KEY}` } : {})
        },
        httpsAgent: agent4,
        timeout: 30000,
        validateStatus: () => true
    }))
    const d = r.data
    if (d?.status === 'error') throw new Error('cobalt: ' + (d.error?.code || snippet(d)))
    if (d?.status === 'picker') {
        const urls = (d.picker || []).map(x => x?.url).filter(Boolean)
        if (urls.length) return urls
    }
    if (d?.url) return [d.url]
    throw new Error(`cobalt: رد غير متوقع (HTTP ${r.status}) ${snippet(d)}`)
}

const PROVIDERS = [
    { name: 'ig-web', run: viaWeb, needsCookie: true },
    { name: 'ig-mobile', run: viaMobile, needsCookie: true },
    { name: 'yt-dlp', run: ytdlp, needsCookie: true },
    { name: 'ig-embed', run: viaEmbed },
    { name: 'cobalt', run: viaCobalt, enabled: () => !!COBALT_URL },
    { name: 'saveig', run: ajaxSearch('v3.saveig.app') },
    { name: 'snapinsta', run: ajaxSearch('snapinsta.app') },
    { name: 'mirror', run: viaEmbedMirror },
    { name: 'btch', run: viaPackage('btch-downloader', (m, u) => (m.igdl || m.default?.igdl)(u)) },
]

const shortErr = e => e.response?.status ? `HTTP ${e.response.status}` : (e.code || e.message || 'unknown').toString().slice(0, 140)

// ━━━ فحص الكوكيز (بيتكاش 10 دقايق) — "صالحة" بس لو JSON فيه username ━━━
let cookieCheck = { time: 0, text: '' }
async function checkCookies() {
    if (Date.now() - cookieCheck.time < 10 * 60_000) return cookieCheck.text

    const cookie = getCookieString()
    let text
    if (!cookie) {
        text = 'مفيش كوكيز (IG_COOKIES فاضي)'
    } else if (!/sessionid=/.test(cookie)) {
        text = 'الكوكيز من غير sessionid'
    } else {
        const sum = cookieSummary(cookie)
        const tail = ` | ${sum.count} كوكي${sum.missing.length ? ` | ناقص: ${sum.missing.join(', ')}` : ''}`
        try {
            const r = await axios.get('https://www.instagram.com/api/v1/accounts/current_user/?edit=true', {
                headers: webHeaders(cookie), httpsAgent: agent4, timeout: 20000
            })
            const u = r.data?.user?.username
            text = u ? `صالحة (حساب @${u})${tail}` : `غير مؤكدة: ${classifyIg(r.data)}${tail}`
        } catch (e) {
            const s = e.response?.status
            text = (s === 400 || s === 401 || s === 403)
                ? `مرفوضة (HTTP ${s}: ${classifyIg(e.response?.data)})${tail}`
                : `معرفتش أفحصها (${shortErr(e)})${tail}`
        }
    }
    cookieCheck = { time: Date.now(), text }
    return text
}

export function sniff(buf, mime = '') {
    if (mime.startsWith('video/')) return 'video'
    if (mime.startsWith('image/')) return 'image'
    if (buf.length > 12 && buf.slice(4, 8).toString() === 'ftyp') return 'video'
    if (buf[0] === 0xFF && buf[1] === 0xD8) return 'image'
    if (buf[0] === 0x89 && buf.slice(1, 4).toString() === 'PNG') return 'image'
    if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'image'
    return null
}

async function download(url) {
    const r = await withRetry(() => axios.get(url, {
        headers: { 'User-Agent': UA, Accept: '*/*' },
        httpsAgent: agent4,
        timeout: 90000,
        responseType: 'arraybuffer',
        maxRedirects: 10
    }))
    const buffer = Buffer.from(r.data)
    const ctype = String(r.headers['content-type'] || '')
    const kind = sniff(buffer, ctype)
    if (buffer.length < 500) throw new Error(`ملف صغير (${buffer.length} بايت)`)
    if (!kind) throw new Error(`مش ميديا (${ctype.split(';')[0] || 'نوع مجهول'})`)
    return { buffer, kind }
}

async function sendMedia(conn, m, { buffer, kind }, index, total) {
    if (kind === 'video') {
        await conn.sendMessage(m.chat, { video: buffer, mimetype: 'video/mp4', caption: `🎬 Instagram Video\n📦 ${(buffer.length / 1048576).toFixed(2)} MB` }, { quoted: m })
    } else {
        await conn.sendMessage(m.chat, { image: buffer, caption: total > 1 ? `📷 Instagram (${index + 1}/${total})` : '📷 Instagram' }, { quoted: m })
    }
}

async function handleDownload(m, conn, url) {
    const t0 = Date.now()
    const react = async (emoji) => { try { await conn.sendMessage(m.chat, { react: { text: emoji, key: m.key } }) } catch {} }
    await react('⏳')

    const errors = []

    // مزوّدات الكوكيز بتتخطى لو الجلسة مرفوضة
    const active = PROVIDERS.filter(p => {
        if (p.enabled && !p.enabled()) return false
        if (p.needsCookie && Date.now() < cookiesBadUntil) {
            errors.push(`${p.name}: متخطّى (الجلسة مرفوضة، هيجرّب تاني بعد شوية)`)
            return false
        }
        return true
    })

    // كل مزوّد: يجيب الروابط وينزّل أول رابط شغال. الأسرع اللي بينجح هو اللي بيكسب.
    const task = async (p) => {
        const run = async () => {
            const links = [...new Set(await p.run(url))]
            console.log(`[Instagram] ${p.name} رجّع ${links.length} رابط (${Date.now() - t0}ms)`)
            for (let i = 0; i < links.length; i++) {
                try {
                    const file = await download(links[i])
                    return { p, links, i, file }
                } catch (e) {
                    const msg = `${p.name}[${i + 1}/${links.length}] تحميل: ${shortErr(e)}`
                    errors.push(msg)
                    console.error(`[Instagram] ❌ ${msg} (${String(links[i]).slice(0, 80)})`)
                }
            }
            throw new Error(`${p.name}: لقى ${links.length} رابط بس مفيش ولا واحد اتحمّل`)
        }
        try {
            return await withTimeout(run(), PROVIDER_TIMEOUT, p.name)
        } catch (e) {
            const msg = `${p.name}: ${shortErr(e)}`
            if (!errors.some(x => x.startsWith(p.name))) errors.push(msg)
            console.error(`[Instagram] ❌ ${msg}`)
            throw e
        }
    }

    let win = null
    try {
        win = await Promise.any(active.map(task))
    } catch {
        win = null
    }

    if (!win) {
        await react('❌')
        const cookieStatus = await checkCookies().catch(() => 'معرفتش أفحصها')
        console.error(`[Instagram] الكوكيز: ${cookieStatus}`)
        const details = DEBUG
            ? `\n\n🔧 *تفاصيل (للمطور):*\n🍪 الكوكيز: ${cookieStatus}\n${errors.map(e => `• ${e}`).join('\n')}\n⏱️ ${((Date.now() - t0) / 1000).toFixed(1)}ث`
            : ''
        return send(conn, m, `❌ فشل تحميل الرابط\nتأكد إن المنشور مش private${details}`)
    }

    // الفايز: نبعت اللي اتحمّل، وبعدين باقي الروابط (لو بوست فيه كذا صورة/فيديو)
    let sent = 0
    const { p, links, i: first, file } = win
    try { await sendMedia(conn, m, file, first, links.length); sent++ } catch (e) { console.error(`[Instagram] send error: ${shortErr(e)}`) }

    for (let j = 0; j < links.length; j++) {
        if (j === first) continue
        try {
            await sendMedia(conn, m, await download(links[j]), j, links.length)
            sent++
        } catch (e) {
            console.error(`[Instagram] ${p.name}[${j + 1}/${links.length}] فشل: ${shortErr(e)}`)
        }
    }

    console.log(`[Instagram] ✅ ${p.name} (${sent}/${links.length}) في ${Date.now() - t0}ms`)
    await react(sent ? '✅' : '❌')
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
    const input = (text || '').trim()
    if (!input) return send(conn, m, `📷 *Instagram Downloader*\n\nمثال:\n${usedPrefix}${command} https://www.instagram.com/p/...`)
    if (input.includes('instagram.com')) return handleDownload(m, conn, input)
    return send(conn, m, '❌ ابعت رابط Instagram صحيح')
}

handler.help = ['انستا <رابط>']
handler.tags = ['downloader']
handler.command = /^(انستا|انستجرام|instagram|ig)$/i

export default handler