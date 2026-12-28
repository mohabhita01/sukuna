"use strict";
const { downloadMediaMessage } = require("@whiskeysockets/baileys");
const {
  loadViewOnce,
  storeViewOnce,
  waitForViewOnce,
  withTimeout,
  unwrapMessage
} = require("../../utils/viewonce-cache");

const quietLogger = {
  info() {}, debug() {}, warn() {}, trace() {}, error() {},
  child() { return this; }
};

const DOWNLOAD_TIMEOUT = 12000;
const RESEND_CALL_TIMEOUT = 2000;
const RESEND_WAIT = 1500;

function digits(v) {
  return String(v || "").split("@")[0].split(":")[0].replace(/\D/g, "");
}

function unwrapProto(msg) {
  let curr = msg;
  for (let i = 0; i < 6 && curr && typeof curr === "object"; i++) {
    if (curr.ephemeralMessage?.message) { curr = curr.ephemeralMessage.message; continue; }
    if (curr.viewOnceMessage?.message) { curr = curr.viewOnceMessage.message; continue; }
    if (curr.viewOnceMessageV2?.message) { curr = curr.viewOnceMessageV2.message; continue; }
    if (curr.viewOnceMessageV2Extension?.message) { curr = curr.viewOnceMessageV2Extension.message; continue; }
    if (curr.documentWithCaptionMessage?.message) { curr = curr.documentWithCaptionMessage.message; continue; }
    if (curr.editedMessage?.message) { curr = curr.editedMessage.message; continue; }
    break;
  }
  return curr || {};
}

function extractTextFromMessage(msg) {
  const m = unwrapProto(msg);
  if (typeof m.conversation === "string" && m.conversation.trim()) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.imageMessage?.caption) return m.imageMessage.caption;
  if (m.videoMessage?.caption) return m.videoMessage.caption;
  if (m.documentMessage?.caption) return m.documentMessage.caption;
  if (m.buttonsResponseMessage?.selectedDisplayText) return m.buttonsResponseMessage.selectedDisplayText;
  if (m.templateButtonReplyMessage?.selectedDisplayText) return m.templateButtonReplyMessage.selectedDisplayText;
  return "";
}

async function downloadRaw(nova, messageLike) {
  return withTimeout(
    downloadMediaMessage(
      messageLike,
      "buffer",
      {},
      { logger: quietLogger, reuploadRequest: undefined }
    ),
    DOWNLOAD_TIMEOUT,
    "download"
  );
}

function getContextInfo(message) {
  if (!message || typeof message !== "object") return {};
  const first = message[Object.keys(message)[0]];
  return (
    first?.contextInfo ||
    message.extendedTextMessage?.contextInfo ||
    message.imageMessage?.contextInfo ||
    message.videoMessage?.contextInfo ||
    message.audioMessage?.contextInfo ||
    {}
  );
}

module.exports = {
  name: "شوف",
  aliases: ["vv", "vo", "viewonce", "rvo", "عرض", "عرض-مره-واحده", "عرض_مرة_واحدة"],
  category: "tools",
  description: "عرض سريع للصور والفيديوهات والصوتيات والنصوص",

  async run({ nova, m }) {
    const jid = m?.chat || m?.key?.remoteJid;
    const rawMsg = m?.msg || m;
    const key = rawMsg?.key || m?.key;

    const say = (text) => nova.sendMessage(jid, { text }, { quoted: rawMsg });
    const react = (emoji) => {
      try {
        return Promise.resolve(
          nova.sendMessage(jid, { react: { text: emoji, key } })
        ).catch(() => {});
      } catch {
        return Promise.resolve();
      }
    };

    try {
      const body = m?.message || rawMsg?.message;
      if (!body) return say("لا يمكن العثور على محتوى الرسالة");

      const ctx = getContextInfo(body);
      const quotedRaw = m?.quoted || ctx.quotedMessage || null;
      const quotedId =
        m?.quotedKey?.id ||
        ctx.stanzaId ||
        ctx.quotedMessageId ||
        null;

      if (!quotedRaw && !quotedId) {
        return say("الرجاء الرد على رسالة بكتابة .شوف");
      }

      // 1) استخراج النص فوراً لو موجود في الرسالة المقتبسة
      let textFallback = extractTextFromMessage(quotedRaw) || "";

      const unwrapped = unwrapMessage(quotedRaw || {});
      const qType = unwrapped.mediaType;
      const qMedia = unwrapped.media;
      const looksLikeMedia = !!(qType || qMedia?.mediaKey || qMedia?.url || qMedia?.directPath);

      if (textFallback && !looksLikeMedia) {
        await nova.sendMessage(jid, { text: `📝 نص الرسالة:\n${textFallback}` }, { quoted: rawMsg });
        react("✅");
        return;
      }

      react("⏳");

      let result = null;

      // 2) الكاش المحفوظ
      if (quotedId) {
        try {
          const hit = await loadViewOnce(quotedId);
          if (hit?.buffer?.length) {
            result = {
              mediaType: hit.mediaType || qType,
              media: hit.media || qMedia || {},
              buffer: hit.buffer
            };
          } else if (hit?.text && !textFallback) {
            textFallback = hit.text;
          }
        } catch {}
      }

      // 3) MessageCache
      if (!result && quotedId) {
        try {
          const { MessageCache } = require("../../handler/event");
          const cached = MessageCache?.get?.(quotedId);
          if (cached?.mediaBuffer?.length) {
            const type = cached.mediaType || qType;
            if (type) {
              result = { mediaType: type, media: qMedia || {}, buffer: cached.mediaBuffer };
              storeViewOnce(quotedId, type, qMedia || {}, cached.mediaBuffer).catch(() => {});
            }
          } else {
            const cachedText = cached?.message ? extractTextFromMessage(cached.message) : cached?.text;
            if (cachedText && !textFallback) textFallback = cachedText;
          }
        } catch {}
      }

      // لو لقينا نص ومفيش ميديا، ابعته فوراً بدون انتظار resend
      if (!result && textFallback && !looksLikeMedia) {
        await nova.sendMessage(jid, { text: `📝 نص الرسالة:\n${textFallback}` }, { quoted: rawMsg });
        react("✅");
        return;
      }

      // 4) تحميل مباشر للميديا
      if (!result && qType && qMedia?.mediaKey && (qMedia.url || qMedia.directPath)) {
        try {
          const buffer = await downloadRaw(nova, { message: { [qType]: qMedia } });
          if (buffer?.length) {
            result = { mediaType: qType, media: qMedia, buffer };
            if (quotedId) {
              storeViewOnce(quotedId, qType, qMedia, buffer).catch(() => {});
            }
          }
        } catch {}
      }

      // 5) resend فقط للميديا المفقودة (مش للنصوص)
      if (!result && looksLikeMedia && quotedId && typeof nova.requestPlaceholderResend === "function") {
        try {
          const botNums = [nova.user?.id, nova.user?.lid].map(digits).filter(Boolean);
          const participant =
            m?.quotedParticipant ||
            ctx.participant ||
            (jid.endsWith("@g.us") ? (key?.participant || null) : null);

          const reqKey = {
            remoteJid: jid,
            id: quotedId,
            fromMe: !!participant && botNums.includes(digits(participant)),
            ...(jid.endsWith("@g.us") && participant ? { participant } : {})
          };

          const waiting = waitForViewOnce(quotedId, RESEND_WAIT);
          await withTimeout(nova.requestPlaceholderResend(reqKey), RESEND_CALL_TIMEOUT, "resend call").catch(() => {});
          const got = await waiting;
          if (got?.buffer?.length) {
            result = { mediaType: got.mediaType, media: got.media || {}, buffer: got.buffer };
          } else if (got?.text && !textFallback) {
            textFallback = got.text;
          }
        } catch {}
      }

      if (!result?.buffer?.length) {
        if (textFallback) {
          if (quotedId) {
            storeViewOnce(quotedId, "text", {}, null, textFallback).catch(() => {});
          }
          await nova.sendMessage(jid, { text: `📝 نص الرسالة:\n${textFallback}` }, { quoted: rawMsg });
          react("✅");
          return;
        }
        react("❌");
        return say("مقدرتش أجيب الميديا أو النص ❌");
      }

      const type = result.mediaType || qType || (result.media?.ptt ? "audioMessage" : null);
      const caption = result.media?.caption || qMedia?.caption || "";
      const opts = { quoted: rawMsg };

      if (type === "imageMessage") {
        await nova.sendMessage(jid, { image: result.buffer, caption }, opts);
      } else if (type === "videoMessage") {
        await nova.sendMessage(jid, { video: result.buffer, caption }, opts);
      } else {
        const ptt = !!result.media?.ptt;
        await nova.sendMessage(jid, {
          audio: result.buffer,
          mimetype: result.media?.mimetype || (ptt ? "audio/ogg; codecs=opus" : "audio/mpeg"),
          ...(ptt ? { ptt: true } : {})
        }, opts);
      }

      react("✅");
    } catch {
      react("❌");
      return say("عذراً، حدث خطأ أثناء معالجة الوسائط");
    }
  }
};