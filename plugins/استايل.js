// plugins/استايل.js
 // ✧ 𝑊̤𝐼𝐿͢𝐿𝜩𝑀̤ 𝐵ۧ𝜣͢𝑇 - استايل الجروبات والقنوات 🎨

import fs from 'fs'
import path from 'path'
import os from 'os'
import { promisify } from 'util'
import { execFile } from 'child_process'
import pbModule from 'protobufjs/minimal.js'
import * as baileysNs from '@whiskeysockets/baileys'

const execFileAsync = promisify(execFile)

const baileys = { ...(baileysNs.default || {}), ...baileysNs }
const pb = pbModule?.default || pbModule
const Writer = pb.Writer

const box = (title, lines = []) =>
`*❐═━━═╊⊰🍷⊱╉═━━═❐*

╭━━〔 ${title} 〕━━╮
┃
${lines.map(l => `┃ ${l}`).join('\n')}
┃
╰━━〔 𝑾𝑰𝑳𝑳𝑬𝑴 〕━━╯

*❐═━━═╊⊰🍷⊱╉═━━═❐*
> 𝑫𝑬𝑽 » 𝑹𝑶𝑺𝑰𝑬
> 𝑫𝑬𝑽 » 𝑴𝑬𝑫𝑶`

let handler = async (m, { conn, usedPrefix, command, isAdmin, isOwner, isROwner, isBotAdmin }) => {
    let encFilePath = null
    let tempFiles = []

    try {
        const chat = m.chat || ''
        const isChannel = chat.endsWith('@newsletter')
        const isGroup = chat.endsWith('@g.us')

        // الوسيط المقتبس
        const q = m.quoted
        const quotedMsg = q?.msg || q || {}

        const mime = String(
            quotedMsg.mimetype ||
            q?.mimetype ||
            q?.mediaType ||
            ''
        ).toLowerCase()

        const mtype = String(
            q?.mtype ||
            quotedMsg.mtype ||
            ''
        ).toLowerCase()

        const isImage = mime.startsWith('image/') || mtype.includes('image')
        const isVideo = mime.startsWith('video/') || mtype.includes('video')
        const isGif = mime.includes('gif') || quotedMsg.gifPlayback
        const isSticker = mtype.includes('sticker') || mime.includes('webp')

        if (!q || (!isImage && !isVideo && !isSticker)) {
            return m.reply(box('🎨 طريقة الاستخدام', [
                '🖼️ صورة',
                '🎥 فيديو',
                '🎞️ GIF',
                '🏷️ استيكر',
                '',
                `↩️ رد على الوسيط واكتب ${usedPrefix}${command}`,
                '',
                '📢 يعمل في الجروبات والقنوات',
                '✨ WILLIEM BOT'
            ]))
        }

        // صلاحيات الجروب فقط
        if (isGroup) {
            if (!isAdmin && !isOwner && !isROwner) {
                return m.reply(box('🚫 غير مصرح', [
                    '🔒 الأمر للمشرفين والمالك فقط.'
                ]))
            }

            if (!isBotAdmin) {
                return m.reply(box('❌ البوت مش مشرف', [
                    '🔑 ارفع البوت مشرف وجرب مرة أخرى.'
                ]))
            }
        }

        await conn.sendMessage(chat, {
            react: { text: '⏳', key: m.key }
        }).catch(() => {})

        // تحميل الوسيط
        const mediaBuffer = await q.download()

        if (!mediaBuffer?.length) {
            throw new Error('تعذر تحميل الوسيط.')
        }

        // ==========================================
        // القنوات: إعادة نشر الوسائط كاملة
        // ==========================================
        if (isChannel) {
            let message = {}

            if (isSticker) {
                message = {
                    sticker: mediaBuffer
                }
            } else if (isVideo || isGif) {
                message = {
                    video: mediaBuffer,
                    mimetype: isGif ? 'video/mp4' : (mime || 'video/mp4'),
                    gifPlayback: !!isGif,
                    caption: isGif ? '🎞️ GIF' : '🎥'
                }
            } else if (isImage) {
                message = {
                    image: mediaBuffer,
                    mimetype: mime || 'image/jpeg',
                    caption: '🖼️'
                }
            }

            await conn.sendMessage(chat, message)

            await conn.sendMessage(chat, {
                react: { text: '✅', key: m.key }
            }).catch(() => {})

            return m.reply(box('📢 القناة', [
                '✅ تم إرسال الوسيط للقناة.',
                isVideo ? '🎥 الفيديو كامل.' :
                isGif ? '🎞️ تم إرسال GIF.' :
                isSticker ? '🏷️ تم إرسال الاستيكر.' :
                '🖼️ تم إرسال الصورة.',
                '',
                '✨ WILLIEM BOT'
            ]))
        }

        // ==========================================
        // الجروبات: الخلفية للصور فقط
        // ==========================================
        if (!isGroup) {
            return m.reply(box('❌ غير مدعوم', [
                'الأمر يعمل في الجروبات والقنوات فقط.'
            ]))
        }

        // الفيديو / GIF / الاستيكر إرسال كامل
        if (isVideo || isGif || isSticker) {
            let message = {}

            if (isSticker) {
                message = { sticker: mediaBuffer }
            } else {
                message = {
                    video: mediaBuffer,
                    mimetype: mime || 'video/mp4',
                    gifPlayback: !!isGif,
                    caption: isGif ? '🎞️ GIF' : '🎥'
                }
            }

            await conn.sendMessage(chat, message, { quoted: m })

            await conn.sendMessage(chat, {
                react: { text: '✅', key: m.key }
            }).catch(() => {})

            return m.reply(box('🎨 استايل', [
                '✅ تم إرسال الوسيط كامل.',
                isVideo ? '🎥 الفيديو بدون تقطيع.' :
                isGif ? '🎞️ تم إرسال GIF.' :
                '🏷️ تم إرسال الاستيكر.',
                '',
                '✨ WILLIEM BOT'
            ]))
        }

        // ==========================================
        // الصورة: تغيير خلفية المجموعة
        // ==========================================
        const required = [
            ['Writer', Writer],
            ['encryptedStream', baileys.encryptedStream],
            ['writeRandomPadMax16', baileys.writeRandomPadMax16],
            ['generateMessageIDV2', baileys.generateMessageIDV2],
            ['MEDIA_PATH_MAP', baileys.MEDIA_PATH_MAP],
            ['MEDIA_HKDF_KEY_MAPPING', baileys.MEDIA_HKDF_KEY_MAPPING]
        ]

        const missing = required
            .filter(([, v]) => !v)
            .map(([n]) => n)

        if (missing.length) {
            return m.reply(box('❌ نسخة Baileys غير مدعومة', [
                ...missing.map(x => `• ${x}`),
                '💡 تأكد من نسخة Baileys.'
            ]))
        }

        if (
            !conn.waUploadToServer ||
            !conn.signalRepository?.encryptGroupMessage ||
            !conn.sendNode
        ) {
            return m.reply(box('❌ الاتصال ناقص', [
                `waUploadToServer: ${typeof conn.waUploadToServer}`,
                `encryptGroupMessage: ${typeof conn.signalRepository?.encryptGroupMessage}`,
                `sendNode: ${typeof conn.sendNode}`
            ]))
        }

        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'williem-wall-'))
        const inputPath = path.join(tmpDir, 'input.jpg')

        tempFiles.push(inputPath)
        fs.writeFileSync(inputPath, mediaBuffer)

        const imgBuf = mediaBuffer

        // تسجيل نوع الوسائط
        baileys.MEDIA_PATH_MAP['chat-wallpaper-image'] =
            '/mms/chat-wallpaper-image'

        baileys.MEDIA_HKDF_KEY_MAPPING['chat-wallpaper-image'] =
            'Chat Wallpaper'

        // تشفير الصورة
        const enc = await baileys.encryptedStream(
            imgBuf,
            'chat-wallpaper-image'
        )

        encFilePath = enc.encFilePath

        // رفع الصورة
        const up = await conn.waUploadToServer(enc.encFilePath, {
            fileEncSha256B64: enc.fileEncSha256.toString('base64'),
            mediaType: 'chat-wallpaper-image'
        })

        // protobuf
        const themeData = Writer.create()
            .uint32(8).int64(Date.now())
            .uint32(106).fork()
                .uint32(10).string(up.directPath)
                .uint32(18).bytes(enc.mediaKey)
                .uint32(26).bytes(enc.fileEncSha256)
                .uint32(34).bytes(enc.fileSha256)
            .ldelim()
            .finish()

        const themeMsg = Writer.create()
            .uint32(98).fork()
                .uint32(16).int32(34)
                .uint32(242).bytes(themeData)
            .ldelim()
            .finish()

        // هوية البوت
        const meta = await conn.groupMetadata(chat)
        const me = conn.user || {}

        const mode = meta.addressingMode || 'lid'
        const meId = mode === 'lid' && me.lid ? me.lid : me.id

        if (!meId) {
            throw new Error('تعذر تحديد هوية البوت.')
        }

        // تشفير الخلفية
        const encrypted = await conn.signalRepository.encryptGroupMessage({
            group: chat,
            data: baileys.writeRandomPadMax16(themeMsg),
            meId
        })

        // إرسال الخلفية
        await conn.sendNode({
            tag: 'message',
            attrs: {
                id: baileys.generateMessageIDV2(me.id),
                to: chat,
                type: 'media',
                addressing_mode: mode
            },
            content: [{
                tag: 'enc',
                attrs: {
                    v: '2',
                    type: 'skmsg',
                    mediatype: 'chat_theme'
                },
                content: encrypted.ciphertext
            }]
        })

        await conn.sendMessage(chat, {
            react: { text: '✅', key: m.key }
        }).catch(() => {})

        return m.reply(box('🎨 تغيير الخلفية', [
            '✅ تم تغيير خلفية المجموعة بنجاح!',
            `🏷️ المجموعة: ${meta.subject || 'المجموعة'}`,
            '🖼️ تم استخدام الصورة.',
            '',
            '✨ WILLIEM BOT'
        ]))

    } catch (e) {
        console.error('[استايل]', e)

        await conn.sendMessage(m.chat, {
            react: { text: '❌', key: m.key }
        }).catch(() => {})

        return m.reply(box('❌ فشل الأمر', [
            `📝 ${String(e?.message || e).slice(0, 300)}`
        ]))

    } finally {
        if (encFilePath && fs.existsSync(encFilePath)) {
            try {
                fs.unlinkSync(encFilePath)
            } catch {}
        }

        for (const file of tempFiles) {
            try {
                if (fs.existsSync(file)) fs.unlinkSync(file)
            } catch {}
        }

        if (tempFiles.length) {
            try {
                fs.rmdirSync(path.dirname(tempFiles[0]))
            } catch {}
        }
    }
}

handler.help = ['استايل']
handler.tags = ['group', 'channel']
handler.command = ['استايل']

// لا تضع handler.group = true حتى لا يمنع تشغيله في القنوات

export default handler