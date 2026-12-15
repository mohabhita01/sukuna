// plugins/general/menu.js
"use strict";

const fs = require("fs");
const path = require("path");
const axios = require("axios");
const { performance } = require("perf_hooks");

const {
    generateWAMessageFromContent,
    proto
} = require("@whiskeysockets/baileys");

const { loadPlugins } = require("../../handlers/loader");

/* =========================================
   ⚙️ الإعدادات
========================================= */

const EMOJI = "🎇";
const BOT_NAME = "𝑶𝑹𝑽𝑨 𝑩𝑶𝑻";
const SIGN = "🤖 *𝑶𝑹𝑽𝑨 𝑩𝑶𝑻*";

const TELEGRAM_USER = "it_1zc";
const TELEGRAM_URL = `https://t.me/${TELEGRAM_USER}`;
const CHANNEL_URL = "https://whatsapp.com/channel/0029Vb9SLwSDOQIbfUN08F45";

const IMAGE_PATH = path.join(__dirname, "../../media/menu.jpg");
const IMAGE_URL = "https://upload.satoru.click/files/177da4.jpg";

let PREFIX = ".";

for (const p of ["../../config", "../config", "../../../config"]) {
    try {
        PREFIX = require(p).prefix || ".";
        break;
    } catch {}
}

let sharpLib = null;
const getSharp = () => (sharpLib ||= require("sharp"));

/* =========================================
   🧰 أدوات عامة
========================================= */

const getJid = msg => msg?.key?.remoteJid || msg?.chat || msg?.remoteJid || "";

const cleanText = v => String(v || "").replace(/🎇/g, "").replace(/\s{2,}/g, " ").trim();

const cutText = (v, max) => Array.from(String(v || "")).slice(0, max).join("");

const sendText = (sock, msg, text) => {
    const jid = getJid(msg);
    if (!jid) return;

    return sock.sendMessage(jid, { text: String(text) }, { quoted: msg?.key ? msg : undefined });
};

async function react(sock, msg, emoji) {
    try {
        const jid = getJid(msg);
        if (jid && msg?.key) await sock.sendMessage(jid, { react: { text: emoji, key: msg.key } });
    } catch {}
}

function getVerifiedQuoted() {
    return {
        key: { participant: "0@s.whatsapp.net", fromMe: false, id: "ORVA_VERIFIED" },
        message: {
            locationMessage: {
                name: `${BOT_NAME} ${EMOJI}`,
                vcard:
                    `BEGIN:VCARD\nVERSION:3.0\nN:${BOT_NAME}\nFN:${BOT_NAME}\nORG:${BOT_NAME}\n` +
                    `TITLE:Official Verified Service\nitem1.TEL;waid=5512981547738:5512981547738\n` +
                    `item1.X-ABLabel:${BOT_NAME}\nX-WA-BIZ-NAME:${BOT_NAME}\nEND:VCARD`
            }
        },
        participant: "0@s.whatsapp.net"
    };
}

async function getChannelContext(sock) {
    try {
        const meta = await sock.newsletterMetadata("invite", CHANNEL_URL.split("/").pop());

        if (!meta?.id) return {};

        return {
            isForwarded: true,
            forwardingScore: 1,
            forwardedNewsletterMessageInfo: {
                newsletterJid: meta.id,
                newsletterName: meta.name || BOT_NAME,
                serverMessageId: -1
            }
        };
    } catch {
        return {};
    }
}

/* =========================================
   🖼️ الصورة
========================================= */

let cachedImage = null;
let imagePromise = null;

async function getImageBuffer() {
    if (cachedImage) return cachedImage;
    if (imagePromise) return imagePromise;

    imagePromise = (async () => {
        try {
            let raw = null;

            if (fs.existsSync(IMAGE_PATH)) {
                const local = fs.readFileSync(IMAGE_PATH);
                if (local.length) raw = local;
            }

            if (!raw) {
                const res = await axios.get(IMAGE_URL, {
                    responseType: "arraybuffer",
                    timeout: 15000,
                    headers: { "User-Agent": "Mozilla/5.0" }
                });

                raw = Buffer.from(res.data);
            }

            if (!raw?.length) throw new Error("Image is empty");

            try {
                cachedImage = await getSharp()(raw)
                    .rotate()
                    .resize({ width: 1080, withoutEnlargement: true })
                    .jpeg({ quality: 85 })
                    .toBuffer();
            } catch {
                cachedImage = raw;
            }

            return cachedImage;
        } catch (error) {
            console.error("[ORVA MENU IMAGE]", error.message);
            return null;
        } finally {
            imagePromise = null;
        }
    })();

    return imagePromise;
}

/* =========================================
   🔘 الأزرار
========================================= */

const rid = (p = "btn") => `${p}_${Math.random().toString(36).slice(2, 9)}`;

const BIZ_NODE = {
    tag: "biz",
    attrs: {},
    content: [{
        tag: "interactive",
        attrs: { type: "native_flow", v: "1" },
        content: [{ tag: "native_flow", attrs: { v: "9", name: "mixed" } }]
    }]
};

function toLegacyButton(btn = {}) {
    const type = String(btn.type || "reply").toLowerCase();
    const text = btn.text || "";

    if (type === "url") {
        return {
            buttonId: rid("url"),
            buttonText: { displayText: text },
            type: 1,
            nativeFlowInfo: {
                name: "cta_url",
                paramsJson: JSON.stringify({ display_text: text, url: btn.url, merchant_url: btn.url })
            }
        };
    }

    return { buttonId: String(btn.id || rid("reply")), buttonText: { displayText: text }, type: 1 };
}

/* رسالة الأزرار الرئيسية (بالصورة) */
async function sendButtons(sock, jid, { text, footer, image, buttons, title, subtitle }) {
    if (!jid) throw new Error("Chat JID is missing");

    let thumbnail = null;

    if (image?.length) {
        try {
            thumbnail = await getSharp()(image)
                .resize(300, 300, { fit: "cover", position: "center" })
                .jpeg({ quality: 75 })
                .toBuffer();
        } catch {}
    }

    const contextInfo = await getChannelContext(sock);

    const msg = generateWAMessageFromContent(
        jid,
        {
            buttonsMessage: {
                contentText: text,
                footerText: footer,
                headerType: 6,
                locationMessage: {
                    degreesLatitude: 0,
                    degreesLongitude: 0,
                    name: title || BOT_NAME,
                    address: subtitle || BOT_NAME,
                    jpegThumbnail: thumbnail
                },
                viewOnce: true,
                contextInfo,
                buttons: buttons.map(toLegacyButton)
            }
        },
        { quoted: getVerifiedQuoted() }
    );

    await sock.relayMessage(msg.key.remoteJid, msg.message, {
        messageId: msg.key.id,
        additionalNodes: [BIZ_NODE]
    });

    return msg;
}

/* رسالة القايمة المنسدلة (بتفتح فعلاً) */
async function sendList(sock, jid, { text, footer, buttonText, title, sections, quoted }) {
    if (!jid) throw new Error("Chat JID is missing");

    const msg = generateWAMessageFromContent(
        jid,
        {
            viewOnceMessage: {
                message: {
                    messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
                    interactiveMessage: proto.Message.InteractiveMessage.create({
                        body: { text },
                        footer: { text: footer },
                        header: { title: "", subtitle: "", hasMediaAttachment: false },
                        nativeFlowMessage: {
                            buttons: [{
                                name: "single_select",
                                buttonParamsJson: JSON.stringify({ title: title || buttonText, sections })
                            }],
                            messageParamsJson: ""
                        },
                        contextInfo: await getChannelContext(sock)
                    })
                }
            }
        },
        { userJid: sock.user?.id, quoted: quoted || getVerifiedQuoted() }
    );

    await sock.relayMessage(jid, msg.message, {
        messageId: msg.key.id,
        additionalNodes: [BIZ_NODE]
    });

    return msg;
}

/* =========================================
   🗂️ الأقسام
========================================= */

const CATEGORIES = {
    admin: ["👮‍♂️", "الأدمن"],
    owner: ["👑", "المطور"],
    developer: ["⚔️", "المطور"],
    elite: ["💎", "النخبة"],
    information: ["📚", "المعلومات"],
    info: ["📚", "المعلومات"],
    tools: ["🛠️", "الأدوات"],
    tool: ["🛠️", "الأدوات"],
    security: ["🔐", "الأمان"],
    protection: ["🛡️", "الحماية"],
    protect: ["🛡️", "الحماية"],
    group: ["👥", "الجروبات"],
    groups: ["👥", "الجروبات"],
    guilds: ["👥", "النقابات"],
    guild: ["👥", "النقابات"],
    clans: ["👥", "النقابات"],
    clan: ["👥", "النقابات"],
    "نقابات": ["👥", "النقابات"],
    "النقابات": ["👥", "النقابات"],
    games: ["🎮", "الألعاب"],
    game: ["🎮", "الألعاب"],
    download: ["📥", "التحميلات"],
    downloads: ["📥", "التحميلات"],
    search: ["🔎", "البحث"],
    ai: ["🤖", "الذكاء"],
    anime: ["🌸", "الأنمي"],
    manga: ["📖", "المانجا"],
    sticker: ["🎨", "الاستيكر"],
    stickers: ["🎨", "الاستيكر"],
    image: ["🖼️", "الصور"],
    images: ["🖼️", "الصور"],
    fun: ["🎉", "التسلية"],
    media: ["🎬", "الميديا"],
    general: ["⚡", "عام"],
    economy: ["💰", "الاقتصاد"],
    islam: ["🕌", "الإسلام"],
    utility: ["🔧", "الخدمات"],
    convert: ["🔄", "التحويل"],
    music: ["🎵", "الموسيقى"],
    misc: ["✨", "متنوع"],
    services: ["⚙️", "الخدمات"],
    characters: ["🎭", "الشخصيات"],
    titles: ["🏷️", "الألقاب"],
    zarf: ["🌐", "الظرف"]
};

const catKey = c => String(c || "").toLowerCase();
const catIcon = c => CATEGORIES[catKey(c)]?.[0] || "✦";
const catName = c => CATEGORIES[catKey(c)]?.[1] || catKey(c) || "أخرى";
const catLabel = c => `${catIcon(c)} ${catName(c)}`;

/* =========================================
   📦 قاعدة الأوامر
========================================= */

function registryEntries(registry) {
    if (!registry) return [];
    if (registry instanceof Map) return [...registry.entries()];
    if (Array.isArray(registry)) return registry.map((p, i) => [String(i), p]);

    return Object.entries(registry);
}

function guessCategory(plugin) {
    if (plugin.category) return cleanText(plugin.category).toLowerCase();

    const file = plugin.__file || plugin.__filename || plugin.file || plugin.filePath ||
        plugin.filepath || plugin.path || plugin.filename;

    if (file) {
        const parts = path.normalize(String(file)).split(path.sep);
        const idx = Math.max(parts.lastIndexOf("commands"), parts.lastIndexOf("plugins"));

        if (idx >= 0 && parts.length > idx + 2) return parts[idx + 1].toLowerCase();
        if (parts.length > 1) return parts[parts.length - 2].toLowerCase();
    }

    return "other";
}

async function getCategories() {
    const registry = await loadPlugins();
    const categories = {};
    const seenPlugins = new Set();

    for (const [key, plugin] of registryEntries(registry)) {
        if (!plugin || typeof plugin.execute !== "function" || plugin.hidden === true) continue;
        if (seenPlugins.has(plugin)) continue;

        seenPlugins.add(plugin);

        const declared = Array.isArray(plugin.command) ? plugin.command : [plugin.command || plugin.name || key];
        const command = cleanText(declared.find(Boolean));

        if (!command) continue;

        (categories[guessCategory(plugin)] ||= []).push({
            command,
            description: cleanText(plugin.description || plugin.desc || "Execute this command")
        });
    }

    for (const category of Object.keys(categories)) {
        const seen = new Set();

        categories[category] = categories[category]
            .filter(i => {
                const k = i.command.toLowerCase();
                if (seen.has(k)) return false;
                seen.add(k);
                return true;
            })
            .sort((a, b) => a.command.localeCompare(b.command));

        if (!categories[category].length) delete categories[category];
    }

    return categories;
}

const sortedNames = categories => Object.keys(categories).sort((a, b) => a.localeCompare(b));

const getAllCommands = categories =>
    sortedNames(categories).flatMap(category => categories[category].map(i => ({ ...i, category })));

const makeRow = (id, title, description = "") => ({
    title: cutText(cleanText(title), 24),
    description: cutText(cleanText(description), 72),
    id: String(id)
});

function buildSections(rows, title) {
    const sections = [];

    for (let i = 0; i < rows.length; i += 25) {
        const page = i / 25 + 1;

        sections.push({
            title: cutText(page === 1 ? title : `${title} ${page}`, 24),
            rows: rows.slice(i, i + 25)
        });
    }

    return sections;
}

/* =========================================
   📢 كارت القناة
========================================= */

const entityRow = (title, subtitle, url) => ({
    view_model: {
        primitives: [{
            title: String(title).slice(0, 90),
            subtitle: String(subtitle || "").slice(0, 90),
            secondary_subtitle: "",
            entity_id: String(url || ""),
            entity_url: String(url || "").replace(/^https?:\/\//, ""),
            entity_type: "WEBSITE",
            action_type: "OPEN_URL",
            is_verified: true,
            __typename: "GenAICompactEntityPrimitive"
        }],
        __typename: "GenAIActionRowLayoutViewModel"
    }
});

function buildChannelCardContent() {
    const header = entityRow(BOT_NAME, "القناة الرسمية", CHANNEL_URL);

    header.view_model.primitives[0].image = { url: IMAGE_URL, mime_type: "image/jpeg" };

    const sections = [
        header,
        {
            view_model: {
                primitives: [{ type: "HORIZONTAL_LINE", __typename: "GenAIDividerPrimitive" }],
                __typename: "GenAIVStackLayoutViewModel"
            }
        },
        entityRow(`${EMOJI} قناة ${BOT_NAME}`, "آخر الأخبار والتحديثات والأوامر الجديدة", CHANNEL_URL),
        entityRow(`✈️ تيليجرام المطور`, `@${TELEGRAM_USER}`, TELEGRAM_URL),
        {
            view_model: {
                primitives: [
                    { __typename: "GenAISpacerPrimitive" },
                    {
                        text: "# {{channel_entity_1}}الانضمام إلى القناة\0{{/channel_entity_1}}    ",
                        inline_entities: [{
                            key: "channel_entity_1",
                            metadata: {
                                __typename: "GenAISocialEntityItem",
                                entity_id: "ORVA_channel_link",
                                entity_name: BOT_NAME,
                                entity_full_name: BOT_NAME,
                                entity_picture_url: IMAGE_URL,
                                entity_url: CHANNEL_URL,
                                entity_type: "WEBSITE",
                                is_verified: true
                            }
                        }],
                        __typename: "GenAIMarkdownTextUXPrimitive"
                    },
                    { __typename: "GenAISpacerPrimitive" }
                ],
                __typename: "GenAIActionRowLayoutViewModel"
            }
        }
    ];

    return proto.Message.fromObject({
        botForwardedMessage: {
            message: {
                richResponseMessage: {
                    messageType: 1,
                    submessages: [],
                    unifiedResponse: { data: Buffer.from(JSON.stringify({ sections })).toString("base64") },
                    contextInfo: { isForwarded: true, forwardOrigin: 4 }
                }
            }
        }
    });
}

async function sendChannelInfo(sock, msg) {
    const jid = getJid(msg);
    if (!jid) return;

    try {
        const wrapped = generateWAMessageFromContent(jid, buildChannelCardContent(), {
            userJid: sock.user?.id,
            quoted: msg?.key && msg?.message ? msg : undefined
        });

        await sock.relayMessage(jid, wrapped.message, { messageId: wrapped.key.id });

        return wrapped;
    } catch (error) {
        console.error("[ORVA CHANNEL CARD]", error?.message || error);

        return sock.sendMessage(
            jid,
            {
                text:
                    `${EMOJI} *${BOT_NAME}*\n\n` +
                    `📢 *القناة الرسمية:*\n${CHANNEL_URL}\n\n` +
                    `✈️ *تيليجرام المطور:*\n${TELEGRAM_URL}\n\n${SIGN}`,
                contextInfo: await getChannelContext(sock)
            },
            { quoted: getVerifiedQuoted() }
        );
    }
}

/* =========================================
   👨‍💻 شاشة المطور (HTML)
========================================= */

function buildDevHtml() {
    return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ORVA BOT — Developer</title>
<style>
  :root { --bg:#07060f; --card:rgba(255,255,255,.06); --line:rgba(255,255,255,.12); --text:#f4f1ff; --muted:#a79fc8; --a:#8b5cf6; --b:#ec4899; --c:#22d3ee; }
  * { box-sizing:border-box; margin:0; padding:0; }
  body { min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px; color:var(--text);
         font-family:"Segoe UI",Tahoma,Arial,sans-serif; background:radial-gradient(1200px 600px at 80% -10%, #2a1457 0%, transparent 60%),
         radial-gradient(900px 500px at -10% 110%, #0b2a4a 0%, transparent 60%), var(--bg); overflow:hidden; }
  .orb { position:fixed; border-radius:50%; filter:blur(80px); opacity:.35; animation:float 12s ease-in-out infinite; }
  .o1 { width:320px; height:320px; background:var(--a); top:-80px; right:-60px; }
  .o2 { width:280px; height:280px; background:var(--b); bottom:-90px; left:-60px; animation-delay:-5s; }
  .o3 { width:200px; height:200px; background:var(--c); top:55%; left:55%; animation-delay:-9s; opacity:.2; }
  @keyframes float { 50% { transform:translateY(-30px) scale(1.08); } }
  .card { position:relative; width:100%; max-width:420px; padding:36px 28px 28px; text-align:center; border-radius:28px;
          background:var(--card); border:1px solid var(--line); backdrop-filter:blur(18px); -webkit-backdrop-filter:blur(18px);
          box-shadow:0 30px 80px rgba(0,0,0,.55), inset 0 1px 0 rgba(255,255,255,.12); animation:rise .8s cubic-bezier(.2,.8,.2,1) both; }
  @keyframes rise { from { opacity:0; transform:translateY(24px) scale(.97); } }
  .avatar { width:104px; height:104px; margin:0 auto 18px; border-radius:50%; display:grid; place-items:center; font-size:48px;
            background:linear-gradient(135deg,var(--a),var(--b)); box-shadow:0 0 0 6px rgba(139,92,246,.18), 0 0 40px rgba(236,72,153,.45);
            animation:glow 3s ease-in-out infinite; }
  @keyframes glow { 50% { box-shadow:0 0 0 10px rgba(139,92,246,.1), 0 0 64px rgba(236,72,153,.65); } }
  h1 { font-size:26px; letter-spacing:.5px; background:linear-gradient(90deg,#fff,#d8c8ff,#ffc2e6); -webkit-background-clip:text; background-clip:text; color:transparent; }
  .role { margin-top:6px; color:var(--muted); font-size:14px; }
  .badge { display:inline-flex; align-items:center; gap:6px; margin-top:14px; padding:6px 14px; border-radius:999px; font-size:12px; color:#c9b8ff;
           background:rgba(139,92,246,.14); border:1px solid rgba(139,92,246,.35); }
  .dot { width:7px; height:7px; border-radius:50%; background:#34d399; box-shadow:0 0 10px #34d399; }
  .sep { height:1px; margin:26px 0 22px; background:linear-gradient(90deg,transparent,var(--line),transparent); }
  .btn { display:flex; align-items:center; gap:14px; padding:14px 16px; margin-top:12px; border-radius:16px; text-decoration:none; color:var(--text);
         background:rgba(255,255,255,.05); border:1px solid var(--line); transition:.25s; }
  .btn:hover { transform:translateY(-3px); border-color:rgba(255,255,255,.35); background:rgba(255,255,255,.1); }
  .ico { width:44px; height:44px; flex:none; border-radius:13px; display:grid; place-items:center; font-size:22px; }
  .tg .ico { background:linear-gradient(135deg,#2aabee,#229ed9); }
  .wa .ico { background:linear-gradient(135deg,#25d366,#128c7e); }
  .txt { text-align:right; flex:1; }
  .txt b { display:block; font-size:15px; }
  .txt span { font-size:12.5px; color:var(--muted); direction:ltr; unicode-bidi:plaintext; }
  .arrow { color:var(--muted); font-size:18px; }
  .foot { margin-top:26px; font-size:12px; color:var(--muted); letter-spacing:1px; }
</style>
</head>
<body>
  <div class="orb o1"></div><div class="orb o2"></div><div class="orb o3"></div>
  <main class="card">
    <div class="avatar">🎇</div>
    <h1>ORVA BOT</h1>
    <p class="role">Founder &amp; Lead Developer</p>
    <div class="badge"><span class="dot"></span> متاح للتواصل</div>
    <div class="sep"></div>

    <a class="btn tg" href="${TELEGRAM_URL}" target="_blank" rel="noopener">
      <div class="ico">✈️</div>
      <div class="txt"><b>تيليجرام</b><span>@${TELEGRAM_USER}</span></div>
      <div class="arrow">‹</div>
    </a>

    <a class="btn wa" href="${CHANNEL_URL}" target="_blank" rel="noopener">
      <div class="ico">📢</div>
      <div class="txt"><b>قناة الواتساب</b><span>ORVA BOT Channel</span></div>
      <div class="arrow">‹</div>
    </a>

    <p class="foot">⚡ POWERED BY ORVA BOT</p>
  </main>
</body>
</html>`;
}

async function sendDevCard(sock, msg) {
    const jid = getJid(msg);
    if (!jid) return;

    await sock.sendMessage(
        jid,
        {
            document: Buffer.from(buildDevHtml(), "utf8"),
            mimetype: "text/html",
            fileName: "ORVA-DEV.html",
            caption:
                `${EMOJI} *ORVA BOT — المطور*\n\n` +
                `✈️ *تيليجرام:* @${TELEGRAM_USER}\n${TELEGRAM_URL}\n\n` +
                `📢 *القناة:*\n${CHANNEL_URL}\n\n` +
                `📂 افتح الملف من المتصفح لعرض الشاشة.\n\n${SIGN}`,
            contextInfo: await getChannelContext(sock)
        },
        { quoted: getVerifiedQuoted() }
    );
}

/* =========================================
   🏠 القائمة الرئيسية
========================================= */

const DEV_BUTTON = { type: "reply", text: "👨‍💻 المطور", id: "menu dev" };
const CHANNEL_BUTTON = { type: "reply", text: "📢 القناة", id: "menu channel_link" };

async function mainMenu(sock, msg) {
    const started = performance.now();

    const categories = await getCategories();
    const names = sortedNames(categories);
    const commands = getAllCommands(categories);

    if (!commands.length) {
        return sendText(sock, msg, "⚠️ مفيش أوامر متحملة.\nتأكد من مجلد الأوامر.");
    }

    const now = new Date();
    const date = now.toLocaleDateString("ar-EG", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
    const time = now.toLocaleTimeString("ar-EG");
    const speed = (performance.now() - started).toFixed(0);

    const up = Math.floor(process.uptime());
    const uptime = [Math.floor(up / 3600), Math.floor((up % 3600) / 60), up % 60]
        .map(n => String(n).padStart(2, "0")).join(":");

    const body =
        `${EMOJI} *ORVA BOT*\n\n` +
        `👤 *المستخدم:* ${cleanText(msg?.pushName || "ضيف")}\n` +
        `📅 *التاريخ:* ${date}\n` +
        `⌛ *الوقت:* ${time}\n\n` +
        `⏳ *التشغيل:* ${uptime}\n` +
        `📚 *الأوامر:* ${commands.length}\n` +
        `📂 *الأقسام:* ${names.length}\n` +
        `⚡ *الاستجابة:* ${speed}ms\n\n` +
        `👇 اختر القسم من الزر بالأسفل.`;

    await sendButtons(sock, getJid(msg), {
        title: `${EMOJI} ORVA BOT`,
        subtitle: BOT_NAME,
        text: body,
        footer: `⚡ ${BOT_NAME}`,
        image: await getImageBuffer(),
        buttons: [
            { type: "reply", text: "🗂️ الأقسام", id: "menu sections" },
            { type: "reply", text: "🤖 تنصيب", id: "menu command تنصيب" },
            DEV_BUTTON,
            CHANNEL_BUTTON
        ]
    });
}

/* =========================================
   🗂️ قايمة الأقسام (منسدلة)
========================================= */

async function sectionsMenu(sock, msg) {
    const categories = await getCategories();
    const names = sortedNames(categories);

    if (!names.length) return sendText(sock, msg, "⚠️ مفيش أقسام متحملة.");

    const rows = names.map(c =>
        makeRow(`menu category ${c}`, catLabel(c), `${categories[c].length} أمر`)
    );

    // صف إضافي لعرض كل الأوامر
    rows.push(makeRow("menu all", "📚 كل الأوامر", "عرض كل الأوامر في قايمة"));

    try {
        await sendList(sock, getJid(msg), {
            text: `${EMOJI} *اختر القسم اللي عايزه من القايمة* 👇`,
            footer: `⚡ ${BOT_NAME}`,
            buttonText: "🗂️ الأقسام",
            title: "اختر القسم",
            sections: buildSections(rows, "🗂️ الأقسام"),
            quoted: msg?.key ? msg : undefined
        });
    } catch (e) {
        console.error("[ORVA SECTIONS LIST]", e?.message || e);

        // احتياطي نصي لو القايمة فشلت
        await sendText(
            sock,
            msg,
            `${EMOJI} *الأقسام*\n\n` +
            names.map(c => `• ${catLabel(c)} ← ${PREFIX}menu category ${c}`).join("\n") +
            `\n\n${SIGN}`
        );
    }
}

/* =========================================
   📚 كل الأوامر (قايمة منسدلة)
========================================= */

async function allCommandsMenu(sock, msg) {
    const commands = getAllCommands(await getCategories());

    if (!commands.length) return sendText(sock, msg, "⚠️ مفيش أوامر متحملة.");

    const rows = commands.map(i =>
        makeRow(`menu command ${i.command}`, `${catIcon(i.category)} ${i.command}`, i.description)
    );

    try {
        await sendList(sock, getJid(msg), {
            text: `${EMOJI} *كل الأوامر*\n\n📚 *الإجمالي:* ${commands.length}\n\n👇 اختر الأمر من القايمة.`,
            footer: `⚡ ${BOT_NAME}`,
            buttonText: "📚 كل الأوامر",
            title: "📚 كل الأوامر",
            sections: buildSections(rows, "الأوامر"),
            quoted: msg?.key ? msg : undefined
        });
    } catch (e) {
        console.error("[ORVA ALL LIST]", e?.message || e);
        await sendText(sock, msg, `⚠️ تعذر فتح القايمة.\nاستخدم ${PREFIX}menu واختر قسم.`);
    }
}

/* =========================================
   📂 قائمة القسم
========================================= */

function splitBlocks(blocks, limit = 3000) {
    const chunks = [];
    let current = "";

    for (const block of blocks) {
        if (current && current.length + block.length > limit) {
            chunks.push(current);
            current = "";
        }

        current += block;
    }

    if (current) chunks.push(current);

    return chunks;
}

async function categoryMenu(sock, msg, category) {
    const categories = await getCategories();
    const real = Object.keys(categories).find(k => k.toLowerCase() === String(category).toLowerCase());

    if (!real) return sendText(sock, msg, "❌ القسم ده مش موجود.");

    const commands = categories[real];

    const header = `${EMOJI} *${catLabel(real)}*\n\n📚 *الأوامر:* ${commands.length}\n\n`;

    const blocks = commands.map(i =>
        `• *${PREFIX}${i.command}*\n   ↳ ${cutText(cleanText(i.description), 80)}\n\n`
    );

    const footer = `🏠 اكتب ${PREFIX}menu للرجوع للقائمة الرئيسية\n\n${SIGN}`;

    const chunks = splitBlocks(blocks);

    for (let i = 0; i < chunks.length; i++) {
        const text = (i === 0 ? header : "") + chunks[i] + (i === chunks.length - 1 ? footer : "");

        await sendText(sock, msg, text.trimEnd());
    }
}

/* =========================================
   ▶️ تنفيذ أمر من القائمة
========================================= */

async function executeMenuCommand(sock, msg, command) {
    const value = cleanText(command).replace(/^[.!#/]+/, "");

    if (!value) return false;

    if (typeof msg.__handlerExecuteCommand === "function") {
        await msg.__handlerExecuteCommand(sock, msg, value, [], true);
        return true;
    }

    try {
        const handler = require("../../handlers/handler");

        if (typeof handler.executeCommand === "function") {
            await handler.executeCommand(sock, msg, value, [], true);
            return true;
        }
    } catch (error) {
        console.error("[ORVA MENU EXECUTION]", error.message);
    }

    await sendText(sock, msg, "⚠️ القائمة اتحملت لكن دالة تنفيذ الأمر مش متاحة.");

    return true;
}

/* =========================================
   🔘 معالج الأزرار
========================================= */

async function handleSection(sock, msg, value) {
    const text = String(value || "").trim();

    if (!text) return false;

    if (text === "menu") return (await mainMenu(sock, msg), true);
    if (text === "menu sections") return (await sectionsMenu(sock, msg), true);
    if (text === "menu all") return (await allCommandsMenu(sock, msg), true);
    if (text === "menu dev") return (await sendDevCard(sock, msg), true);
    if (text === "menu channel_link") return (await sendChannelInfo(sock, msg), true);

    if (text.startsWith("menu category ")) {
        await categoryMenu(sock, msg, text.slice("menu category ".length).trim());
        return true;
    }

    if (text.startsWith("menu command ")) {
        return executeMenuCommand(sock, msg, text.slice("menu command ".length).trim());
    }

    return false;
}

const handleButton = (sock, msg, id) => handleSection(sock, msg, id);

/* =========================================
   🚀 التصدير
========================================= */

module.exports = {
    command: ["menu", "الاوامر", "اوامر", "القائمة", "منيو", "help"],
    aliases: ["قائمة"],
    category: "tools",
    description: "قائمة أوامر ORVA BOT التفاعلية",

    async execute(sock, msg) {
        try {
            await react(sock, msg, "⏳");
            await mainMenu(sock, msg);
            await react(sock, msg, "✅");
        } catch (error) {
            console.error("[ORVA MENU ERROR]", error.stack || error);

            await sendText(sock, msg, `❌ خطأ في القائمة\n${String(error.message || error)}`);
        }
    },

    handleButton,
    handleSection,
    sendChannelInfo,
    sendDevCard
};