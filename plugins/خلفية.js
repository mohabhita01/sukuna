// plugins/wallpapers.js
// 🖼️ 4K Wallpapers - أمر الخلفيات

import axios from 'axios'
import { generateWAMessageFromContent, proto, prepareWAMessageMedia } from '@whiskeysockets/baileys'

const BASE_URL = 'https://4kwallpapers.com'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'

if (!global.wallpaperCache) global.wallpaperCache = {}

// بيترجم الكلمة العربي للإنجليزي (الموقع بيفهم إنجليزي بس)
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

// البحث في الموقع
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

    if (res.status !== 200) return []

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

// جلب أعلى جودة - بنختار الأكبر بالأبعاد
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

export async function before(m, { conn }) {
    try {
        if (