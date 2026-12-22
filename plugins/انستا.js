// plugins/انستا.js
// ✧ Instagram Downloader 🎬 (v6) — تحميل المنشور + تفاصيله
//   .انستا <رابط بوست / ريل / ألبوم>   ← بينزّل الميديا ويجيب التفاصيل (صاحب الحساب، لايكات، كومنتات، مشاهدات، تاريخ، كابشن...)
//   .انستا <يوزر>                       ← بيفتح بروفايل الحساب (من ig.js)
// الترتيب: API بالكوكيز ← yt-dlp ← igexport ← saveig ← btch
// التفاصيل بتتجاب بالتوازي مع التحميل، ولو فشلت التحميل بيكمّل عادي.

import axios from 'axios'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFile } from 'child_process'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
const IG_APP_UA = 'Instagram 275.0.0.27.98 Android (33/13; 420dpi; 1080x2400; samsung; SM-G991B; o1s; exynos2100; en_US; 458229237)'
const IG_APP_ID = '936619743392459'

const MAX_ITEMS = 10          // أقصى عدد ملفات في الألبوم
const MAX_MB = 90             // أكبر ملف نبعته
const CAPTION_MAX = 500       // أقصى طول للكابشن الأصلي في الرد
const FOOTER = '⛩️ SUKUNA BOT ⛩️'

const send = (conn, chat, text, quoted) => conn.sendMessage(chat, { text }, { quoted })
const fmt = n => n == null || isNaN(Number(n)) ? null : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(n)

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
    return [...out]
}

const snippet = d => {
    try { return (typeof d === 'string' ? d : JSON.stringify(d)).replace(/\s+/g, ' ').slice(0, 110) } catch { return '' }
}

// ━━━ كاش صغير عشان نفس الطلب ما يتنفذش مرتين (التحميل + التفاصيل) ━━━
const memo = new Map()
function once(key, fn, ttl = 60000) {
    const now = Date.now()
    for (const [k, v] of memo) if (now - v.t > ttl) memo.delete(k)
    const hit = memo.get(key)
    if (hit) return hit.p
    const p = fn()
    memo.set(key, { t: now, p })
    p.catch(() => memo.delete(key))
    return p
}

// ━━━ الكوكيز ━━━
// IG_COOKIES = "sessionid=...; csrftoken=...; ds_user_id=..."  أو ملف ig_cookies.txt (Netscape)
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

// ━━━ الرابط ━━━
const IG_LINK = /https?:\/\/(?:www\.)?(?:instagram\.com|instagr\.am)\/[^\s]+/i

export function extractLink(s) {
    const mt = String(s || '').match(IG_LINK)
    if (!mt) return null
    try {
        const u = new URL(mt[0].replace(/[)\]>.,!؟،]+$/, ''))
        u.search = ''
        u.hash = ''
        return u.href
    } catch { return null }
}

// ━━━ shortcode → media id ━━━
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const shortcodeToId = (sc) => {
    let id = 0n
    for (const c of sc) id = id * 64n + BigInt(B64.indexOf(c))
    return id.toString()
}
const parseIgUrl = (url) => String(url).match(/instagram\.com\/(?:[^/?#]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i)
const isProfileLink = (url) => {
    try {
        const seg = new URL(url).pathname.split('/').filter(Boolean)
        return seg.length >= 1 && !['p', 'reel', 'reels', 'tv', 'stories', 's', 'share'].includes(seg[0].toLowerCase()) && seg.length <= 1
    } catch { return false }
}

// ━━━ API إنستجرام بالكوكيز (بيرجّع المنشور كامل) ━━━
async function fetchApiItem(url) {
    const cookie = getCookieString()
    if (!cookie) throw new Error('مفيش كوكيز (حط IG_COOKIES)')
    const mm = parseIgUrl(url)
    if (!mm) throw new Error('الرابط مش منشور/ريل (ستوري غير مدعوم هنا)')

    const id = shortcodeToId(mm[1])
    const csrf = /csrftoken=([^;]+)/.exec(cookie)?.[1] || ''
    // بنجرّب API الموبايل، ولو رفض بنجرّب API الويب
    const attempts = [
        { name: 'mobile', u: `https://i.instagram.com/api/v1/media/${id}/info/`, h: { 'User-Agent': IG_APP_UA } },
        { name: 'web', u: `https://www.instagram.com/api/v1/media/${id}/info/`, h: { 'User-Agent': UA, 'X-Requested-With': 'XMLHttpRequest', Referer: 'https://www.instagram.com/' } }
    ]
    let lastErr = new Error('فشل')
    for (const at of attempts) {
        try {
            const r = await axios.get(at.u, {
                headers: { ...at.h, 'X-IG-App-ID': IG_APP_ID, 'X-CSRFToken': csrf, Cookie: cookie, Accept: '*/*' },
                timeout: 25000
            })
            const item = r.data?.items?.[0]
            if (item) return item
            const d = r.data || {}
            if (d.status === 'fail' || d.message) {
                lastErr = new Error(/login|checkpoint|challenge/i.test(JSON.stringify(d))
                    ? `${at.name}: إنستغرام طلب تسجيل دخول/تحقق — الجلسة منتهية`
                    : `${at.name}: إنستغرام رفض الجلسة (كوكيز منتهية أو الـ IP متقيّد)`)
            } else lastErr = new Error(`${at.name}: رد فاضي: ${snippet(d)}`)
        } catch (e) {
            const sc = e.response?.status
            if (sc === 404) throw new Error('المنشور مش موجود أو private')
            lastErr = (sc === 400 || sc === 401 || sc === 403) ? new Error(`${at.name}: HTTP ${sc} — الكوكيز منتهية أو الحساب متقيّد`) : e
        }
    }
    throw lastErr
}

const viaApi = async (url) => {
    const item = await once('api:' + url, () => fetchApiItem(url))
    const pick = (it) => it.video_versions?.[0]?.url || it.image_versions2?.candidates?.[0]?.url
    const nodes = item.carousel_media?.length ? item.carousel_media : [item]
    const links = nodes.map(pick).filter(Boolean)
    if (!links.length) throw new Error('مفيش روابط في الرد')
    return links
}

// ━━━ yt-dlp (بنجيب JSON واحد منه: روابط + تفاصيل) ━━━
function ytdlpInfo(url) {
    return new Promise((resolve, reject) => {
        const raw = (process.env.IG_COOKIES || '').trim()
        const headerMode = raw.includes('sessionid=') && !raw.includes('\t')
        let tmp = null
        const cookieArgs = []

        if (headerMode) {
            cookieArgs.push('--add-header', `Cookie:${raw}`)
        } else {
            tmp = path.join(os.tmpdir(), `igcookies_${process.pid}_${Date.now()}.txt`)
            const local = path.join(process.cwd(), 'ig_cookies.txt')
            if (raw) fs.writeFileSync(tmp, raw)
            else if (fs.existsSync(local)) fs.copyFileSync(local, tmp)
            else tmp = null
            if (tmp) cookieArgs.push('--cookies', tmp)
        }

        execFile('yt-dlp', ['-J', '-f', 'b/best', '--no-warnings', ...cookieArgs, url], { timeout: 60000, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
            if (tmp) { try { fs.unlinkSync(tmp) } catch {} }
            if (err) return reject(new Error(err.code === 'ENOENT' ? 'yt-dlp مش موجود في PATH' : (String(stderr || err.message).split('\n').find(l => /ERROR/.test(l)) || err.message).slice(0, 140)))
            try { resolve(JSON.parse(stdout)) } catch { reject(new Error('yt-dlp: رد غير مفهوم')) }
        })
    })
}

const ytdlp = async (url) => {
    const info = await once('yt:' + url, () => ytdlpInfo(url))
    const nodes = info._type === 'playlist' ? (info.entries || []) : [info]
    const links = nodes.map(n => n?.url || n?.formats?.at(-1)?.url).filter(u => /^https?:\/\//.test(u || ''))
    if (!links.length) throw new Error('yt-dlp: مفيش روابط')
    return links
}

const viaPackage = (pkg, call) => async (url) => {
    let mod
    try { mod = await import(pkg) } catch (e) {
        throw new Error(e?.code === 'ERR_MODULE_NOT_FOUND' ? `${pkg} مش متثبتة (npm i ${pkg})` : `${pkg}: ${String(e?.message).slice(0, 100)}`)
    }
    const data = await call(mod, url)
    const links = extractMedia(data)
    if (!links.length) throw new Error('مفيش روابط: ' + snippet(data))
    return links
}

const ajaxSearch = (host) => async (url) => {
    const r = await axios.post(`https://${host}/api/ajaxSearch`,
        new URLSearchParams({ q: url, t: 'media', lang: 'en' }).toString(),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA, Origin: `https://${host}`, Referer: `https://${host}/` }, timeout: 25000 })
    const html = r.data?.data
    if (typeof html !== 'string' || !html) throw new Error('رد فاضي: ' + snippet(r.data))
    if (html.startsWith('eval(')) throw new Error('الموقع بقى يرجّع كود مشفّر (محتاج فك)')
    const links = extractFromHtml(html)
    if (!links.length) throw new Error('مفيش روابط في الـ HTML: ' + snippet(html))
    return links
}

// igexport: نفس الخدمة اللي شغّالة في أمر ايديت (فيديو/ريلز بس)
const fetchIgexport = async (url) => {
    const r = await axios.get('https://igexport.com/api/ig-reels/', {
        params: { url, videoOnly: 1 },
        headers: { 'User-Agent': UA, Accept: 'application/json', Referer: 'https://igexport.com/ar/video-download/', Origin: 'https://igexport.com' },
        timeout: 30000
    })
    try { console.log('[Instagram] igexport keys:', Object.keys(r.data || {}), Object.keys(r.data?.media || {})) } catch {}
    return r.data
}

const viaIgexport = async (url) => {
    const d = await once('igx:' + url, () => fetchIgexport(url))
    const v = d?.media?.videoUrl
    if (!d?.ok || !v) throw new Error('رد غير متوقع: ' + snippet(d))
    return [v]
}

const PROVIDERS = [
    { name: 'ig-api', run: viaApi },
    { name: 'yt-dlp', run: ytdlp },
    { name: 'igexport', run: viaIgexport },
    { name: 'saveig', run: ajaxSearch('v3.saveig.app') },
    { name: 'btch', run: viaPackage('btch-downloader', (m, u) => (m.igdl || m.default?.igdl)(u)) },
]

const shortErr = e => e.response?.status ? `HTTP ${e.response.status}` : (e.code || e.message || 'unknown').toString().slice(0, 140)

// ━━━ التفاصيل ━━━
// الشكل الموحّد: { type, count, username, fullName, verified, caption, likes, comments, views, date(ms), duration(s), location, music }
export function metaFromItem(item) {
    const nodes = item.carousel_media?.length ? item.carousel_media : null
    const type = nodes ? 'carousel' : item.product_type === 'clips' ? 'reel' : item.media_type === 2 ? 'video' : 'photo'
    const music = item.clips_metadata?.music_info?.music_asset_info
    return {
        type,
        count: nodes?.length || 1,
        username: item.user?.username || null,
        fullName: item.user?.full_name || null,
        verified: !!item.user?.is_verified,
        caption: item.caption?.text || '',
        likes: item.like_and_view_counts_disabled ? null : (item.like_count ?? null),
        comments: item.comment_count ?? null,
        views: item.play_count ?? item.view_count ?? item.ig_play_count ?? null,
        date: item.taken_at ? item.taken_at * 1000 : null,
        duration: item.video_duration ? Math.round(item.video_duration) : null,
        location: item.location?.name || null,
        music: music ? [music.title, music.display_artist].filter(Boolean).join(' - ') || null : null
    }
}

export function metaFromYtdlp(info, url = '') {
    const entries = info._type === 'playlist' ? (info.entries || []) : []
    const first = entries[0] || {}
    const g = k => info[k] ?? first[k] ?? null
    const duration = g('duration')
    const type = entries.length > 1 ? 'carousel'
        : /\/reels?\//i.test(url) ? 'reel'
        : duration ? 'video' : 'photo'
    return {
        type,
        count: entries.length || 1,
        username: g('uploader_id') || g('channel'),
        fullName: g('uploader') || g('channel'),
        verified: false,
        caption: g('description') || g('title') || '',
        likes: g('like_count'),
        comments: g('comment_count'),
        views: g('view_count'),
        date: g('timestamp') ? g('timestamp') * 1000 : null,
        duration: duration ? Math.round(duration) : null,
        location: null,
        music: null
    }
}

// ━━━ تفاصيل من رد igexport (شكل الرد مش موثّق، فبندوّر على الحقول بأكتر من اسم) ━━━
const toNum = v => {
    if (v == null || typeof v === 'object') return null
    const n = Number(String(v).replace(/[, ]/g, ''))
    return isNaN(n) ? null : n
}
const toMs = v => {
    if (v == null || typeof v === 'object') return null
    const n = Number(v)
    if (!isNaN(n) && n > 1e9) return n > 1e12 ? n : n * 1000
    const t = Date.parse(String(v))
    return isNaN(t) ? null : t
}
function findKey(obj, re, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 5) return null
    for (const [k, v] of Object.entries(obj)) {
        if (re.test(k) && v != null && v !== '') {
            if (typeof v !== 'object') return v
            if (typeof v.text === 'string') return v.text
            if (typeof v.count !== 'undefined') return v.count
        }
    }
    for (const v of Object.values(obj)) {
        const f = typeof v === 'object' ? findKey(v, re, depth + 1) : null
        if (f != null) return f
    }
    return null
}

export function metaFromIgexport(d) {
    if (!d || typeof d !== 'object') return null
    const m = {
        type: 'reel', count: 1, verified: false, location: null, music: null,
        username: findKey(d, /^(username|user_?name|owner_?username|author_?username)$/i),
        fullName: findKey(d, /^(full_?name|owner_?name|author_?name|nickname)$/i),
        caption: findKey(d, /^(caption|title|description)$/i) || '',
        likes: toNum(findKey(d, /^(like_?count|likes?|digg_?count)$/i)),
        comments: toNum(findKey(d, /^(comment_?count|comments?)$/i)),
        views: toNum(findKey(d, /^(play_?count|view_?count|views?|video_?view_?count)$/i)),
        date: toMs(findKey(d, /^(taken_?at(_timestamp)?|timestamp|created_?(at|time)|publish(ed)?_?(at|date)|date)$/i)),
        duration: toNum(findKey(d, /^(video_)?duration$/i))
    }
    if (m.duration) m.duration = Math.round(m.duration)
    return (m.username || m.caption || m.likes != null || m.views != null || m.date) ? m : null
}

// ━━━ تفاصيل من صفحة الـ embed العامة (من غير كوكيز) — محاولة أخيرة، والشكل بيتغيّر كتير ━━━
export function parseEmbedHtml(html) {
    const h = String(html).replace(/\\"/g, '"').replace(/\\\//g, '/')
    const g = re => h.match(re)?.[1]
    const n = re => { const v = g(re); return v != null ? Number(v) : null }
    const dec = t => { try { return JSON.parse(`"${t}"`) } catch { return t } }
    const username = g(/"username":"([^"]+)"/) || g(/class="UsernameText"[^>]*>([^<]+)</)
    if (!username) return null
    const capRaw = g(/"edge_media_to_caption":\{"edges":\[\{"node":\{"text":"((?:[^"\\]|\\.)*)"/)
    const isVideo = g(/"is_video":(true|false)/) === 'true'
    const duration = n(/"video_duration":([\d.]+)/)
    return {
        type: isVideo ? 'reel' : 'photo', count: 1, verified: g(/"is_verified":(true|false)/) === 'true',
        username,
        fullName: (g(/"full_name":"((?:[^"\\]|\\.)*)"/) && dec(g(/"full_name":"((?:[^"\\]|\\.)*)"/))) || null,
        caption: capRaw ? dec(capRaw) : '',
        likes: n(/"edge_media_preview_like":\{"count":(\d+)/) ?? n(/"like_count":(\d+)/),
        comments: n(/"edge_media_(?:preview_comment|to_(?:parent_)?comment)":\{"count":(\d+)/) ?? n(/"comment_count":(\d+)/),
        views: n(/"video_view_count":(\d+)/) ?? n(/"video_play_count":(\d+)/),
        date: n(/"taken_at_timestamp":(\d+)/) ? n(/"taken_at_timestamp":(\d+)/) * 1000 : null,
        duration: duration ? Math.round(duration) : null,
        location: null, music: null
    }
}

async function metaFromEmbed(url) {
    const mm = parseIgUrl(url)
    if (!mm) return null
    const r = await axios.get(`https://www.instagram.com/p/${mm[1]}/embed/captioned/`, {
        headers: { 'User-Agent': UA, Accept: 'text/html', 'Accept-Language': 'en-US,en;q=0.9' }, timeout: 12000
    })
    return parseEmbedHtml(r.data)
}

// ━━━ تفاصيل من بيانات المعاينة العامة (og tags) — بتتقدّم لبوتات المعاينة من غير تسجيل دخول ━━━
const decodeEntities = t => String(t || '')
    .replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&')
const parseCount = t => {
    const m = String(t || '').trim().match(/^([\d.,]+)\s*([KkMm])?$/)
    if (!m) return null
    const n = Number(m[1].replace(/,/g, ''))
    if (isNaN(n)) return null
    return Math.round(n * ({ k: 1e3, m: 1e6 }[(m[2] || '').toLowerCase()] || 1))
}

export function parseOgHtml(html) {
    const og = prop => decodeEntities(String(html).match(new RegExp(`<meta[^>]+property=["']og:${prop}["'][^>]+content=["']([^"']*)["']`, 'i'))?.[1]
        || String(html).match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:${prop}["']`, 'i'))?.[1])
    const desc = og('description'), title = og('title')
    const m = { type: 'reel', count: 1, verified: false, location: null, music: null, duration: null,
        username: null, fullName: null, caption: '', likes: null, comments: null, views: null, date: null }

    // مثال: 1,234 likes, 56 comments - username on December 1, 2025: "caption"
    const d = desc.match(/^([\d.,]+[KkMm]?)\s+likes?,\s+([\d.,]+[KkMm]?)\s+comments?\s+-\s+(.+?)\s+on\s+([A-Za-z]+ \d{1,2}, \d{4}):\s*["“]?([\s\S]*?)["”]?\.?$/)
    if (d) {
        m.likes = parseCount(d[1]); m.comments = parseCount(d[2]); m.username = d[3]
        const t = Date.parse(d[4] + ' UTC'); m.date = isNaN(t) ? null : t
        m.caption = d[5].trim()
    }
    const t = title.match(/^(.+?)\s+on Instagram\b/i)
    if (t) m.fullName = t[1].trim()
    if (!m.caption) m.caption = (title.match(/on Instagram:\s*["“]?([\s\S]*?)["”]?$/i)?.[1] || '').trim()

    // أرقام إضافية لو الصفحة فيها JSON داخلي
    const num = re => { const v = String(html).match(re)?.[1]; return v != null ? Number(v) : null }
    m.views = num(/"(?:play_count|video_view_count|video_play_count)":(\d+)/)
    if (m.likes == null) m.likes = num(/"like_count":(\d+)/)
    if (m.comments == null) m.comments = num(/"comment_count":(\d+)/)
    if (!m.date) { const ts = num(/"taken_at(?:_timestamp)?":(\d{9,11})/); if (ts) m.date = ts * 1000 }
    if (!m.username) m.username = String(html).match(/"username":"([^"]+)"/)?.[1] || null

    return (m.username || m.fullName || m.caption || m.likes != null || m.views != null) ? m : null
}

async function metaFromOg(url) {
    const r = await axios.get(url, {
        headers: { 'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uagent.php)', Accept: 'text/html', 'Accept-Language': 'en-US,en;q=0.9' },
        timeout: 15000, maxRedirects: 5, validateStatus: () => true
    })
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`)
    const html = String(r.data)
    const a = parseOgHtml(html), b = parseEmbedHtml(html)
    const out = a && b ? mergeMeta(a, b) : (a || b)
    if (!out) throw new Error(/login/i.test(html.slice(0, 5000)) ? 'صفحة تسجيل دخول' : 'مفيش og tags')
    return out
}

// بيدمج المصادر: القيم الموجودة في الأول بتفضل، والناقص بيتكمّل من اللي بعده
export const mergeMeta = (a, b) => {
    const o = { ...b }
    for (const k of Object.keys(a)) if (a[k] != null && a[k] !== '' && a[k] !== false) o[k] = a[k]
    return o
}
const isComplete = m => !!(m && m.username && m.date && (m.likes != null || m.views != null))

// مبيفشلش أبداً: لو مفيش تفاصيل بيرجّع null والتحميل يكمّل. notes بتتملي بسبب فشل كل مصدر
async function getMeta(url, notes = []) {
    const sources = [
        ['ig-api', async () => metaFromItem(await once('api:' + url, () => fetchApiItem(url)))],
        ['yt-dlp', async () => metaFromYtdlp(await once('yt:' + url, () => ytdlpInfo(url)), url)],
        ['igexport', async () => metaFromIgexport(await once('igx:' + url, () => fetchIgexport(url)))],
        ['og', () => metaFromOg(url)],
        ['embed', () => metaFromEmbed(url)]
    ]
    let acc = null
    for (const [name, src] of sources) {
        try {
            const m = await src()
            if (!m) { notes.push(`${name}: مفيش بيانات`); continue }
            acc = acc ? mergeMeta(acc, m) : m
            console.log(`[Instagram] تفاصيل من ${name}`)
            if (isComplete(acc)) break
        } catch (e) {
            notes.push(`${name}: ${shortErr(e)}`)
        }
    }
    if (!isComplete(acc)) console.log('[Instagram] تفاصيل ناقصة:', notes.join(' | '))
    return acc
}

const TYPES = { reel: '🎬 ريل', video: '🎞️ فيديو', photo: '📷 صورة', carousel: '🖼️ ألبوم' }

const AGO = [
    [31536000, 'سنة', 'سنتين', 'سنين'],
    [2592000, 'شهر', 'شهرين', 'شهور'],
    [86400, 'يوم', 'يومين', 'أيام'],
    [3600, 'ساعة', 'ساعتين', 'ساعات'],
    [60, 'دقيقة', 'دقيقتين', 'دقايق']
]
export function ago(ms, now = Date.now()) {
    const sec = Math.floor((now - ms) / 1000)
    if (!(sec >= 60)) return 'دلوقتي'
    for (const [size, one, two, many] of AGO) {
        const n = Math.floor(sec / size)
        if (n >= 1) return n === 1 ? `قبل ${one}` : n === 2 ? `قبل ${two}` : `قبل ${n} ${n <= 10 ? many : one}`
    }
    return 'دلوقتي'
}

export function buildCaption(meta, url, size, notes = []) {
    const lines = ['✧ *Instagram* ✧', '']
    if (meta) {
        const who = [meta.fullName && `*${meta.fullName}*`, meta.username && `@${meta.username}`].filter(Boolean).join(' ')
        if (who) lines.push(`👤 ${who}${meta.verified ? ' ✔️' : ''}`)
        if (TYPES[meta.type]) lines.push(`📌 ${TYPES[meta.type]}${meta.type === 'carousel' ? ` (${meta.count})` : ''}`)

        const stats = [
            fmt(meta.likes) && `❤️ ${fmt(meta.likes)}`,
            fmt(meta.comments) && `💬 ${fmt(meta.comments)}`,
            fmt(meta.views) && `👁️ ${fmt(meta.views)}`
        ].filter(Boolean)
        if (stats.length) lines.push(stats.join(' | '))

        const when = [
            meta.date && `📅 ${new Date(meta.date).toISOString().slice(0, 10)} (${ago(meta.date)})`,
            meta.duration && `⏱️ ${meta.duration}s`
        ].filter(Boolean)
        if (when.length) lines.push(when.join(' | '))

        if (meta.location) lines.push(`📍 ${meta.location}`)
        if (meta.music) lines.push(`🎵 ${meta.music}`)

        const cap = String(meta.caption || '').replace(/\n{3,}/g, '\n\n').trim()
        if (cap) lines.push('', `📝 ${cap.length > CAPTION_MAX ? cap.slice(0, CAPTION_MAX) + '…' : cap}`)
    }
    else {
        lines.push('⚠️ مقدرتش أجيب تفاصيل المنشور')
        if (notes.length) lines.push('🔧 ' + notes.slice(0, 5).join('\n🔧 '))
    }
    lines.push('', `🔗 ${url}`)
    if (size) lines.push(`📦 ${(size / 1048576).toFixed(2)} MB`)
    lines.push('', `> ${FOOTER}`)
    return lines.join('\n')
}

// ━━━ تحميل ━━━
export function sniff(buf, mime = '') {
    if (mime.startsWith('video/')) return 'video'
    if (mime.startsWith('image/')) return 'image'
    if (buf.length > 12 && buf.slice(4, 8).toString() === 'ftyp') return 'video'
    if (buf[0] === 0xFF && buf[1] === 0xD8) return 'image'
    if (buf[0] === 0x89 && buf.slice(1, 4).toString() === 'PNG') return 'image'
    if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'image'
    return null
}

const kindFromUrl = u => /\.(mp4|mov|m4v)(\?|$)/i.test(u) || /video/i.test(u) ? 'video' : /\.(jpe?g|png|webp)(\?|$)/i.test(u) ? 'image' : null

async function download(url) {
    const r = await axios.get(url, {
        headers: { 'User-Agent': UA, Accept: '*/*', Referer: 'https://www.instagram.com/' },
        timeout: 90000, responseType: 'arraybuffer', maxRedirects: 10,
        maxContentLength: MAX_MB * 1048576, maxBodyLength: MAX_MB * 1048576
    })
    const buffer = Buffer.from(r.data)
    const ct = String(r.headers['content-type'] || '')
    let kind = sniff(buffer, ct) || kindFromUrl(url)
    if (!kind || /text\/html|json/i.test(ct)) {
        const head = buffer.subarray(0, 60).toString('utf8').replace(/\s+/g, ' ').slice(0, 50)
        throw new Error(`مش ميديا (${ct || 'بدون نوع'}، ${buffer.length}B): ${head}`)
    }
    return { buffer, kind }
}

const hostOf = u => { try { return new URL(u).hostname } catch { return '?' } }

// بيشيل الروابط اللي مش ميديا (صفحات إنستغرام نفسها) ويقدّم روابط الـ CDN
function cleanLinks(links) {
    const out = [...new Set((links || []).filter(u => /^https?:\/\//i.test(u)))]
        .filter(u => !/^(www\.)?instagram\.com$/i.test(hostOf(u)) || /\.(mp4|jpe?g|png|webp)(\?|$)/i.test(u))
    const cdn = u => /cdninstagram\.com|fbcdn\.net/i.test(hostOf(u)) ? 0 : 1
    return out.sort((x, y) => cdn(x) - cdn(y))
}

// بيبعت الملفات، وبيرجّع كام ملف اتبعت + أسباب الفشل (مع اسم الدومين)
async function sendLinks(m, conn, links, meta, url, notes = []) {
    let sent = 0
    const failed = []
    for (let i = 0; i < links.length; i++) {
        const mkCaption = size => sent === 0
            ? buildCaption(meta, url, links.length === 1 ? size : 0, notes)
            : `📷 Instagram (${i + 1}/${links.length})`
        try {
            const { buffer, kind } = await download(links[i])
            if (buffer.length < 500) throw new Error(`ملف صغير (${buffer.length}B)`)
            const caption = mkCaption(buffer.length)
            if (kind === 'video') {
                await conn.sendMessage(m.chat, { video: buffer, mimetype: 'video/mp4', caption }, { quoted: m })
            } else {
                await conn.sendMessage(m.chat, { image: buffer, caption }, { quoted: m })
            }
            sent++
        } catch (e) {
            const why = shortErr(e)
            console.error(`[Instagram] ملف ${i + 1} (${hostOf(links[i])}): ${why} | ${String(links[i]).slice(0, 120)}`)
            // خطة بديلة: خلّي واتساب يسحب الملف من الرابط بنفسه (بس لو الدومين أصلاً بيتحل)
            if (!/ENOTFOUND|EAI_AGAIN/.test(String(e.code || e.message))) {
                try {
                    const k = kindFromUrl(links[i]) || 'video'
                    const caption = mkCaption(0)
                    await conn.sendMessage(m.chat, k === 'video' ? { video: { url: links[i] }, mimetype: 'video/mp4', caption } : { image: { url: links[i] }, caption }, { quoted: m })
                    sent++
                    console.log(`[Instagram] ✅ ملف ${i + 1} اتبعت بالرابط المباشر`)
                    continue
                } catch (e2) {
                    failed.push(`${hostOf(links[i])}: ${why} ← بالرابط: ${shortErr(e2)}`)
                    continue
                }
            }
            failed.push(`${hostOf(links[i])}: ${why} (الدومين مش موجود)`)
        }
    }
    return { sent, failed }
}

async function handleDownload(m, conn, url) {
    const react = async (emoji) => { try { await conn.sendMessage(m.chat, { react: { text: emoji, key: m.key } }) } catch {} }
    await react('⏳')

    const notes = []
    const metaP = getMeta(url, notes) // بالتوازي مع التحميل
    const errors = []
    let meta, sent = 0

    // لو مزود رجّع روابط بايظة، بنكمّل على المزود اللي بعده
    for (const p of PROVIDERS) {
        let links
        try {
            links = await p.run(url)
        } catch (e) {
            errors.push(`${p.name}: ${shortErr(e)}`)
            console.error(`[Instagram] ❌ ${p.name}: ${shortErr(e)}`)
            continue
        }
        links = cleanLinks(links).slice(0, MAX_ITEMS)
        if (!links.length) {
            errors.push(`${p.name}: الروابط مش ميديا`)
            continue
        }
        console.log(`[Instagram] ${p.name}: ${links.length} رابط (${[...new Set(links.map(hostOf))].join(', ')})`)

        if (meta === undefined) meta = await metaP
        const r = await sendLinks(m, conn, links, meta, url, notes)
        if (r.sent) { sent = r.sent; console.log(`[Instagram] ✅ ${p.name} (${r.sent})`); break }
        errors.push(`${p.name}: ${r.failed.slice(0, 2).join(' | ') || 'فشل الإرسال'}`)
    }

    if (!sent) {
        await react('❌')
        return send(conn, m.chat,
            `❌ فشل تحميل الرابط\nتأكد إن المنشور مش private\n\n🔧 *تفاصيل (للمطور):*\n${errors.slice(0, 6).map(e => `• ${e}`).join('\n')}`, m)
    }
    await react('✅')
}

// ━━━ الأمر ━━━
let handler = async (m, ctx) => {
    const { conn, text, usedPrefix, command } = ctx
    const input = (text || '').trim()

    // الرابط من الرسالة، أو من رسالة اتعمل لها رد
    const url = extractLink(input) || extractLink(m.quoted?.text) || extractLink(m.quoted?.caption)

    if (url && !isProfileLink(url)) return handleDownload(m, conn, url)

    // يوزر أو رابط بروفايل → بروفايل الحساب (ig.js)
    if (input) {
        try {
            const mod = await import('./ig.js')
            if (typeof mod.default === 'function') return await mod.default(m, ctx)
        } catch (e) { console.error('[Instagram] profile:', e?.message) }
    }

    return send(conn, m.chat,
        `📷 *Instagram*\n\n• تحميل منشور/ريل/ألبوم مع التفاصيل:\n${usedPrefix}${command} https://www.instagram.com/reel/...\n\n• بروفايل حساب:\n${usedPrefix}${command} username\n\n💡 تقدر كمان ترد على رسالة فيها رابط بالأمر.`, m)
}

handler.help = ['انستا <رابط>']
handler.tags = ['downloader']
handler.command = /^(انستا|انستجرام|instagram|ig)$/i

export default handler