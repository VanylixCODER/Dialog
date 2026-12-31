import mysql from "mysql2/promise";
import { createHash } from "crypto";
import { cacheGet, cacheSet, cacheDel } from "./cache.js";
import { config as dotenvConfig } from "dotenv";

// Load .env BEFORE any env-var checks below. The host environment can opt
// into an out-of-tree .env by exporting DOTENV_CONFIG_PATH (e.g. a launcher
// script that runs the server with a project-local .env next to the entry
// point). When DOTENV_CONFIG_PATH is unset, dotenv falls back to its default
// cwd lookup and finds .env at the project root for dev runs. Idempotent
// with server.js's `import "dotenv/config"`.
dotenvConfig(process.env.DOTENV_CONFIG_PATH ? { path: process.env.DOTENV_CONFIG_PATH } : undefined);

const HIST_TTL = 60;                // история комнаты живёт в кэше до 60с
const HIST_MAX_CACHE = 256 * 1024;  // не кэшируем тяжёлые (медиа) комнаты

// Конфиг подключения: только через отдельные env vars (DB_HOST, DB_PORT, DB_USER,
// DB_PASS, DB_NAME). URL-форма с credentials в явном виде не поддерживается — такие
// строки попадают в логи и stack traces.
// SECURITY: DB credentials are configured via individual env vars ONLY. We intentionally
// do NOT support DATABASE_URL-style connection strings where the username and password
// are embedded in the URL — they get logged, cached, and exposed in stack traces, which
// is the leak we are explicitly avoiding here.
if (process.env.DATABASE_URL) {
  console.warn("[db] DATABASE_URL is set but ignored — use DB_HOST/DB_PORT/DB_USER/DB_PASS/DB_NAME instead. URL-form credentials leak via logs and stack traces.");
}
let config;
if (!process.env.DB_HOST) {
  throw new Error(
    "DB_HOST is required. Set DB_HOST, DB_PORT, DB_USER, DB_PASS, DB_NAME env vars " +
    "(see server.js header for examples). Do not use a DATABASE_URL with embedded " +
    "credentials — it is not supported."
  );
}
config = {
  host:     process.env.DB_HOST,
  port:     Number(process.env.DB_PORT || 3306),   // 3306 is the MySQL standard; the old env-var branch defaulted to 4000 (typo, corrected)
  user:     process.env.DB_USER || "root",
  password: process.env.DB_PASS || "",
  database: process.env.DB_NAME || "test",
};
config.charset = "utf8mb4";
config.connectionLimit = Number(process.env.DB_POOL || 10);
config.waitForConnections = true;
// Managed MySQL/TiDB требует TLS — включается через DB_SSL=true.
if (process.env.DB_SSL === "true") config.ssl = { minVersion: "TLSv1.2", rejectUnauthorized: false };

export const pool = mysql.createPool(config);
pool.on("error", (e) => console.error("MySQL pool:", e.message));

export async function query(sql, params) { const [rows] = await pool.query(sql, params); return rows; }
export async function execute(sql, params) { const [res] = await pool.query(sql, params); return res; }

// Ожидание доступности БД с ретраями (контейнер мог ещё подниматься).
export async function waitForDb(retries = 30, delayMs = 1000) {
  for (let i = 0; i < retries; i++) {
    try { await pool.query("SELECT 1"); return; }
    catch (e) {
      console.error("Не удалось подключиться к MySQL:", e.message);
      console.error("Проверьте DB_HOST/DB_USER/DB_PASS/DB_NAME или запустите контейнер dialog-mysql.");
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw new Error("MySQL недоступен");
}

// Создаём таблицы при старте (идемпотентно).
export async function initSchema() {
  await pool.query(`CREATE TABLE IF NOT EXISTS users (
    login VARCHAR(24) PRIMARY KEY, name VARCHAR(64) NOT NULL,
    salt CHAR(32) NOT NULL, hash CHAR(128) NOT NULL,
    avatar LONGTEXT NULL, description VARCHAR(280) NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'online',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  // Email (verification + password recovery) — added via migration so existing DBs upgrade.
  try { await pool.query("ALTER TABLE users ADD COLUMN email VARCHAR(190) NULL"); } catch {}
  try { await pool.query("ALTER TABLE users ADD COLUMN email_verified TINYINT NOT NULL DEFAULT 0"); } catch {}
  try { await pool.query("ALTER TABLE users ADD COLUMN nag_dismissed TINYINT NOT NULL DEFAULT 0"); } catch {}
  try { await pool.query("ALTER TABLE users ADD COLUMN pw_changed_at BIGINT NULL"); } catch {}
  try { await pool.query("ALTER TABLE users ADD COLUMN banned TINYINT NOT NULL DEFAULT 0"); } catch {}
  try { await pool.query("ALTER TABLE users ADD COLUMN last_ip VARCHAR(45) NULL"); } catch {}
  // Notification rules the server needs when the app is closed (mutes, quiet hours, which kinds): see /api/push/prefs.
  try { await pool.query("ALTER TABLE users ADD COLUMN push_prefs TEXT NULL"); } catch {}
  // Report/moderation + account settings.
  try { await pool.query("ALTER TABLE users ADD COLUMN report_ban_until BIGINT NULL"); } catch {}
  try { await pool.query("ALTER TABLE users ADD COLUMN report_reason VARCHAR(190) NULL"); } catch {}
  try { await pool.query("ALTER TABLE users ADD COLUMN report_ban_ms BIGINT NULL"); } catch {} // ban duration for the "unstable" tooltip (0 = life)
  try { await pool.query("ALTER TABLE users ADD COLUMN stream_protect TINYINT NOT NULL DEFAULT 0"); } catch {}
  try { await pool.query("ALTER TABLE users ADD COLUMN email_changed_at BIGINT NULL"); } catch {}
  // Privacy preferences.
  try { await pool.query("ALTER TABLE users ADD COLUMN pref_friend_req VARCHAR(12) NOT NULL DEFAULT 'everyone'"); } catch {} // everyone | fof | nobody
  try { await pool.query("ALTER TABLE users ADD COLUMN pref_group_add TINYINT NOT NULL DEFAULT 1"); } catch {}          // friends can add me to groups
  try { await pool.query("ALTER TABLE users ADD COLUMN pref_read_receipts TINYINT NOT NULL DEFAULT 1"); } catch {}       // send read receipts
  try { await pool.query("ALTER TABLE users ADD COLUMN pref_dm_open TINYINT NOT NULL DEFAULT 0"); } catch {}            // allow DMs from non-friends
  // Profile banner (data URL, same shape as avatar) + a short "activity" status bubble.
  try { await pool.query("ALTER TABLE users ADD COLUMN banner LONGTEXT NULL"); } catch {}
  try { await pool.query("ALTER TABLE users ADD COLUMN activity VARCHAR(80) NULL"); } catch {}
  // Bots — a bot is a normal user with is_bot=1, owned by its creator. Telegram-style.
  try { await pool.query("ALTER TABLE users ADD COLUMN is_bot TINYINT NOT NULL DEFAULT 0"); } catch {}
  try { await pool.query("ALTER TABLE users ADD COLUMN bot_owner VARCHAR(24) NULL"); } catch {}
  try { await pool.query("ALTER TABLE users ADD COLUMN bot_token_hash CHAR(64) NULL"); } catch {}
  try { await pool.query("ALTER TABLE users ADD COLUMN bot_webhook VARCHAR(300) NULL"); } catch {}
  try { await pool.query("ALTER TABLE users ADD COLUMN bot_webhook_secret CHAR(32) NULL"); } catch {}
  try { await pool.query("ALTER TABLE users ADD COLUMN bot_commands TEXT NULL"); } catch {}       // JSON [{command,description}]
  try { await pool.query("ALTER TABLE users ADD COLUMN bot_miniapp VARCHAR(300) NULL"); } catch {} // Telegram-style Mini App (webview) URL
  try { await pool.query("ALTER TABLE users ADD COLUMN bot_privacy TINYINT NOT NULL DEFAULT 1"); } catch {} // 1 = only commands/@mentions in groups
  try { await pool.query("ALTER TABLE users ADD COLUMN bot_public TINYINT NOT NULL DEFAULT 0"); } catch {} // listed in the public directory
  // TOTP two-factor. `totp_secret` is set the moment setup starts; `totp_enabled` only after a
  // code verifies, so an abandoned setup never locks anyone out.
  try { await pool.query("ALTER TABLE users ADD COLUMN totp_secret VARCHAR(64) NULL"); } catch {}
  try { await pool.query("ALTER TABLE users ADD COLUMN totp_enabled TINYINT NOT NULL DEFAULT 0"); } catch {}
  // Why an account was banned — shown to the user on the login screen.
  try { await pool.query("ALTER TABLE users ADD COLUMN ban_reason VARCHAR(300) NULL"); } catch {}
  // Rich presence: the master switch, plus the live activity payload (JSON) we broadcast.
  try { await pool.query("ALTER TABLE users ADD COLUMN pref_rich_presence TINYINT NOT NULL DEFAULT 1"); } catch {}
  try { await pool.query("CREATE INDEX idx_users_bot_token ON users (bot_token_hash)"); } catch {}
  // Pending updates for bots that long-poll getUpdates (id doubles as Telegram update_id).
  await pool.query(`CREATE TABLE IF NOT EXISTS bot_updates (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    bot_login VARCHAR(24) NOT NULL,
    update_json MEDIUMTEXT NOT NULL,
    created_at BIGINT NOT NULL,
    KEY idx_bu_login (bot_login, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  // UNIQUE index still allows multiple NULLs (existing users keep no email).
  try { await pool.query("CREATE UNIQUE INDEX idx_users_email ON users (email)"); } catch {}
  // Single-use, hashed tokens for email verification + password reset.
  await pool.query(`CREATE TABLE IF NOT EXISTS email_tokens (
    token_hash CHAR(64) PRIMARY KEY,
    login VARCHAR(24) NOT NULL,
    email VARCHAR(190) NOT NULL,
    purpose VARCHAR(12) NOT NULL,
    expires BIGINT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_et_login (login)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  await pool.query(`CREATE TABLE IF NOT EXISTS messages (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, room VARCHAR(64) NOT NULL,
    from_login VARCHAR(24), name VARCHAR(64) NOT NULL, ts BIGINT NOT NULL,
    type VARCHAR(16) NOT NULL, text TEXT, media LONGTEXT, media_name VARCHAR(255),
    reactions TEXT NULL, edited TINYINT NOT NULL DEFAULT 0,
    KEY idx_messages_room (room, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  // Inline keyboard (Telegram-style buttons) attached to a bot/webhook message — JSON rows.
  try { await pool.query("ALTER TABLE messages ADD COLUMN buttons TEXT NULL"); } catch {}
  // Reply (quote), forward attribution and in-chat pinning.
  try { await pool.query("ALTER TABLE messages ADD COLUMN reply_to BIGINT NULL"); } catch {}
  try { await pool.query("ALTER TABLE messages ADD COLUMN fwd_from VARCHAR(24) NULL"); } catch {}
  try { await pool.query("ALTER TABLE messages ADD COLUMN fwd_name VARCHAR(64) NULL"); } catch {}
  try { await pool.query("ALTER TABLE messages ADD COLUMN pinned TINYINT NOT NULL DEFAULT 0"); } catch {}
  // Byte size of an offloaded attachment (the row no longer carries the bytes to measure).
  try { await pool.query("ALTER TABLE messages ADD COLUMN media_size BIGINT NULL"); } catch {}
  try { await pool.query("CREATE INDEX idx_messages_media ON messages (media(80))"); } catch {}   // "does anything still use this file?"
  try { await pool.query("CREATE INDEX idx_messages_pinned ON messages (room, pinned)"); } catch {}
  // Written by a webhook bot (servers.js): which one, and who typed it if it was a person. hook_by never leaves the server except to its admins.
  try { await pool.query("ALTER TABLE messages ADD COLUMN hook_id BIGINT NULL"); } catch {}
  try { await pool.query("ALTER TABLE messages ADD COLUMN hook_by VARCHAR(24) NULL"); } catch {}

  // Servers: people, roles, channels. What a role allows is a sum of the numbers in PERM (servers.js). `sees` and `writes`
  // are JSON lists of role ids, NULL = everyone. A channel's messages are in the room "@ch:<server>.<channel>".
  for (const [name, cols] of [
    ["sv_servers", "id BIGINT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(64) NOT NULL, owner VARCHAR(24) NOT NULL, about VARCHAR(300) NULL, avatar LONGTEXT NULL, created_at BIGINT NOT NULL, KEY idx_servers_owner (owner)"],
    ["sv_members", "server_id BIGINT NOT NULL, login VARCHAR(24) NOT NULL, joined_at BIGINT NOT NULL, PRIMARY KEY (server_id, login), KEY idx_sm_login (login)"],
    ["sv_roles", "id BIGINT AUTO_INCREMENT PRIMARY KEY, server_id BIGINT NOT NULL, name VARCHAR(48) NOT NULL, color CHAR(7) NULL, pos INT NOT NULL DEFAULT 0, perms INT NOT NULL DEFAULT 0, everyone TINYINT NOT NULL DEFAULT 0, KEY idx_sr_server (server_id)"],
    ["sv_member_roles", "server_id BIGINT NOT NULL, login VARCHAR(24) NOT NULL, role_id BIGINT NOT NULL, PRIMARY KEY (server_id, login, role_id), KEY idx_smr_role (role_id), KEY idx_smr_login (login)"],
    ["sv_channels", "id BIGINT AUTO_INCREMENT PRIMARY KEY, server_id BIGINT NOT NULL, kind VARCHAR(8) NOT NULL, name VARCHAR(48) NOT NULL, topic VARCHAR(200) NULL, cat VARCHAR(48) NULL, pos INT NOT NULL DEFAULT 0, sees TEXT NULL, writes TEXT NULL, KEY idx_sc_server (server_id)"],
    ["sv_hooks", "id BIGINT AUTO_INCREMENT PRIMARY KEY, server_id BIGINT NOT NULL, channel_id BIGINT NOT NULL, name VARCHAR(64) NOT NULL, avatar LONGTEXT NULL, secret CHAR(32) NOT NULL, creator VARCHAR(24) NULL, created_at BIGINT NOT NULL, KEY idx_sh_server (server_id)"],
    ["sv_invites", "id BIGINT AUTO_INCREMENT PRIMARY KEY, server_id BIGINT NOT NULL, creator VARCHAR(24) NOT NULL, code_hash CHAR(64) NOT NULL UNIQUE, created_at BIGINT NOT NULL, max_uses INT NULL, uses INT NOT NULL DEFAULT 0, expires BIGINT NULL, KEY idx_si_server (server_id)"],
    ["sv_bans", "server_id BIGINT NOT NULL, login VARCHAR(24) NOT NULL, by_login VARCHAR(24) NULL, at BIGINT NOT NULL, PRIMARY KEY (server_id, login), KEY idx_sb_login (login)"],
    ["sv_cats", "id BIGINT AUTO_INCREMENT PRIMARY KEY, server_id BIGINT NOT NULL, name VARCHAR(48) NULL, std VARCHAR(8) NULL, pos INT NOT NULL DEFAULT 0, KEY idx_scat_server (server_id)"],
    ["sv_asks", "server_id BIGINT NOT NULL, login VARCHAR(24) NOT NULL, by_login VARCHAR(24) NOT NULL, at BIGINT NOT NULL, PRIMARY KEY (server_id, login), KEY idx_sa_login (login)"],
    // "Delete for me": this person no longer sees this message; it is still there for the others.
    // To be seen once (once.js): the file and its caption while somebody still may, and who opened it.
    ["once_media", "message_id BIGINT PRIMARY KEY, file CHAR(48) NOT NULL, kind VARCHAR(8) NOT NULL, mime VARCHAR(40) NOT NULL, text VARCHAR(1024) NULL, at BIGINT NOT NULL"],
    ["once_seen", "message_id BIGINT NOT NULL, login VARCHAR(24) NOT NULL, at BIGINT NOT NULL, k VARCHAR(64) NOT NULL, done TINYINT NOT NULL DEFAULT 0, PRIMARY KEY (message_id, login), KEY idx_os_login (login)"],
    ["msg_hidden", "login VARCHAR(24) NOT NULL, message_id BIGINT NOT NULL, room VARCHAR(64) NOT NULL, PRIMARY KEY (login, message_id), KEY idx_mh_msg (message_id), KEY idx_mh_room (room)"],
  ]) await pool.query(`CREATE TABLE IF NOT EXISTS ${name} (${cols}) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  // listed: anyone may find it in Discover and walk in. icon: an emoji, or a picture as a data URL. owner: a voice channel somebody
  // made for themselves; it goes when the last one leaves ('' = its maker deleted their account). seats: how many fit in a voice channel, or
  // may speak at once in an auditorium (kind "stage"); 0 = no limit. speaks: roles that speak there without asking. banner_still: a moving
  // banner's first picture, for lists. uses: roles that may write as a webhook bot besides those who manage them. cat_id: the heading it stands under (sv_cats; `cat` is the old way). A heading's name NULL = the app's own word for `std`.
  for (const c of ["sv_servers ADD COLUMN banner LONGTEXT NULL", "sv_servers ADD COLUMN listed TINYINT NOT NULL DEFAULT 0", "sv_servers ADD COLUMN nsfw TINYINT NOT NULL DEFAULT 0",
    "sv_channels ADD COLUMN icon LONGTEXT NULL", "sv_channels ADD COLUMN nsfw TINYINT NOT NULL DEFAULT 0", "sv_channels ADD COLUMN owner VARCHAR(24) NULL",
    "sv_channels ADD COLUMN cat_id BIGINT NULL", "sv_channels ADD COLUMN seats INT NOT NULL DEFAULT 0", "sv_channels ADD COLUMN speaks TEXT NULL", "sv_servers ADD COLUMN banner_still LONGTEXT NULL", "sv_servers ADD COLUMN cats TINYINT NOT NULL DEFAULT 0", "sv_hooks ADD COLUMN about VARCHAR(200) NULL", "sv_hooks ADD COLUMN uses TEXT NULL",
    "users ADD COLUMN born DATE NULL", "users ADD COLUMN pref_group_auto TINYINT NOT NULL DEFAULT 1"]) try { await pool.query("ALTER TABLE " + c); } catch {}
  // Servers from before headings were things of their own: the two the app drew by itself, and each name that was in use.
  for (const { id } of (await pool.query("SELECT id FROM sv_servers WHERE cats=0"))[0]) {
    const put = async (name, std, pos) => (await pool.query("INSERT INTO sv_cats (server_id, name, std, pos) VALUES (?,?,?,?)", [id, name, std, pos]))[0].insertId;
    await pool.query("DELETE FROM sv_cats WHERE server_id=?", [id]);   // half done when the server stopped
    const text = await put(null, "text", 0), voice = await put(null, "voice", 1), made = new Map();
    for (const c of (await pool.query("SELECT id, kind, cat FROM sv_channels WHERE server_id=? ORDER BY pos, id", [id]))[0]) {
      if (c.cat && !made.has(c.cat)) made.set(c.cat, await put(c.cat, null, made.size + 2));
      await pool.query("UPDATE sv_channels SET cat_id=? WHERE id=?", [c.cat ? made.get(c.cat) : c.kind === "text" ? text : voice, c.id]);
    }
    await pool.query("UPDATE sv_servers SET cats=1 WHERE id=?", [id]);
  }

  await pool.query(`CREATE TABLE IF NOT EXISTS sessions (
    token VARCHAR(64) PRIMARY KEY, login VARCHAR(24) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, KEY idx_sessions_login (login)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  // Device metadata so "where am I signed in" can show something meaningful before you revoke it.
  try { await pool.query("ALTER TABLE sessions ADD COLUMN ua VARCHAR(255) NULL"); } catch {}
  try { await pool.query("ALTER TABLE sessions ADD COLUMN ip VARCHAR(45) NULL"); } catch {}
  try { await pool.query("ALTER TABLE sessions ADD COLUMN last_seen BIGINT NULL"); } catch {}
  // Self-destruct: after this the token stops resolving and the row is swept.
  try { await pool.query("ALTER TABLE sessions ADD COLUMN expires_at BIGINT NULL"); } catch {}
  // The public half of the key this sign-in is tied to (device-key.js).
  try { await pool.query("ALTER TABLE sessions ADD COLUMN dkey VARCHAR(100) NULL"); } catch {}

  await pool.query(`CREATE TABLE IF NOT EXISTS chat_groups (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(64) NOT NULL,
    owner VARCHAR(24) NOT NULL, avatar LONGTEXT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  try { await pool.query("ALTER TABLE chat_groups ADD COLUMN avatar LONGTEXT NULL"); } catch {}
  // Channel (broadcast) groups: only the owner + bots + the incoming webhook may post; members read.
  try { await pool.query("ALTER TABLE chat_groups ADD COLUMN channel TINYINT NOT NULL DEFAULT 0"); } catch {}
  try { await pool.query("ALTER TABLE chat_groups ADD COLUMN hook_secret CHAR(32) NULL"); } catch {}
  // Public directory listing (opt-in, owner-controlled). `is_public` — PUBLIC is reserved in
  // enough SQL dialects that naming a column it is asking for trouble later.
  try { await pool.query("ALTER TABLE chat_groups ADD COLUMN is_public TINYINT NOT NULL DEFAULT 0"); } catch {}
  try { await pool.query("ALTER TABLE chat_groups ADD COLUMN about VARCHAR(190) NULL"); } catch {}
  // Group / channel banner (data URL, like the avatar). NULL = none; the client draws a gradient.
  try { await pool.query("ALTER TABLE chat_groups ADD COLUMN banner LONGTEXT NULL"); } catch {}
  try { await pool.query("ALTER TABLE chat_groups ADD COLUMN nsfw TINYINT NOT NULL DEFAULT 0"); } catch {}

  await pool.query(`CREATE TABLE IF NOT EXISTS group_members (
    group_id BIGINT NOT NULL, login VARCHAR(24) NOT NULL,
    PRIMARY KEY (group_id, login), KEY idx_gm_login (login)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  await pool.query(`CREATE TABLE IF NOT EXISTS relations (
    login VARCHAR(24) NOT NULL, target VARCHAR(24) NOT NULL, type VARCHAR(8) NOT NULL,
    PRIMARY KEY (login, target, type), KEY idx_rel_login (login)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  await pool.query(`CREATE TABLE IF NOT EXISTS push_subs (
    endpoint VARCHAR(512) PRIMARY KEY, login VARCHAR(24) NOT NULL, sub TEXT NOT NULL,
    KEY idx_push_login (login)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // FCM device tokens (native Android app) — parallel to push_subs for the WebView,
  // which can't receive Web Push. A device is one token; re-registering updates the owner.
  await pool.query(`CREATE TABLE IF NOT EXISTS fcm_tokens (
    token VARCHAR(255) PRIMARY KEY, login VARCHAR(24) NOT NULL, updated_at BIGINT,
    KEY idx_fcm_login (login)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // Курсоры доставки/просмотра для каждого участника каждой комнаты.
  // Запись идемпотентна: «доставлено до id X» / «просмотрено до id Y».
  // Это масштабируется лучше JSON-массивов per-message и не вызывает write amplification.
  await pool.query(`CREATE TABLE IF NOT EXISTS watermarks (
    room VARCHAR(64) NOT NULL, login VARCHAR(24) NOT NULL,
    delivered_max BIGINT NOT NULL DEFAULT 0, seen_max BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (room, login), KEY idx_wm_login (login)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // Шарабельные коды приглашений в группу. Сервер хранит только SHA-256 хеш кода — plaintext
  // показывается клиенту ОДИН РАЗ при создании, как пароль. Хеш уникален, поэтому поиск при
  // /api/groups/redeem — точечный по индексу UNIQUE, без скана таблицы.
  await pool.query(`CREATE TABLE IF NOT EXISTS group_invites (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    group_id BIGINT NOT NULL,
    creator_login VARCHAR(24) NOT NULL,
    code_hash CHAR(64) NOT NULL UNIQUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_invites_group (group_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  // Invite-link limits: max_uses (null = unlimited), uses counter, expires (null = never).
  try { await pool.query("ALTER TABLE group_invites ADD COLUMN max_uses INT NULL"); } catch {}
  try { await pool.query("ALTER TABLE group_invites ADD COLUMN uses INT NOT NULL DEFAULT 0"); } catch {}
  try { await pool.query("ALTER TABLE group_invites ADD COLUMN expires BIGINT NULL"); } catch {}

  // Очередь ожидающих заявок на вступление (от in-app suggestions и от redemption кодов).
  // UNIQUE KEY на паре (group_id, login) — запрещает дубли: повторный suggest/redeem одного и того
  // юзера не плодит очереди. revoked/approved/declined строки удаляются (а не помечаются) — таблица
  // и так мала, и проще логика, чем чистить старые флаги.
  await pool.query(`CREATE TABLE IF NOT EXISTS group_pending (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    group_id BIGINT NOT NULL,
    login VARCHAR(24) NOT NULL,
    invited_by VARCHAR(24) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY idx_pending_group_login (group_id, login),
    KEY idx_pending_group (group_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  await pool.query(`CREATE TABLE IF NOT EXISTS user_dms (
    login VARCHAR(24) NOT NULL,
    chat_key VARCHAR(64) NOT NULL,
    target_login VARCHAR(24) NOT NULL,
    name VARCHAR(64) NOT NULL,
    ts BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (login, chat_key),
    KEY idx_dms_login (login)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // Pinned chats (DMs and groups) — server-sided so pins follow the account across devices.
  await pool.query(`CREATE TABLE IF NOT EXISTS pinned_chats (
    login VARCHAR(24) NOT NULL,
    chat_key VARCHAR(64) NOT NULL,
    PRIMARY KEY (login, chat_key),
    KEY idx_pins_login (login)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // Plugins (plugins.js). They run on people's own devices; here is the workshop: every version somebody sent in, and which
  // one an admin let through. live = the published version. Code and pictures of replaced versions are dropped.
  await pool.query(`CREATE TABLE IF NOT EXISTS plugins (
    id INT AUTO_INCREMENT PRIMARY KEY,
    owner VARCHAR(24) NOT NULL,
    live INT NULL,
    removed TINYINT NOT NULL DEFAULT 0,
    installs INT NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    KEY idx_plugins_owner (owner),
    KEY idx_plugins_live (live)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  await pool.query(`CREATE TABLE IF NOT EXISTS plugin_versions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    plugin_id INT NOT NULL,
    v INT NOT NULL,
    status VARCHAR(10) NOT NULL,
    name VARCHAR(40) NOT NULL,
    about TEXT NOT NULL,
    news VARCHAR(500) NOT NULL DEFAULT '',
    tags VARCHAR(120) NOT NULL,
    rights TEXT NOT NULL,
    shots TEXT NOT NULL,
    files MEDIUMTEXT NOT NULL,
    size INT NOT NULL,
    level TINYINT NOT NULL,
    mobile TINYINT NOT NULL,
    note VARCHAR(1000) NOT NULL DEFAULT '',
    by_login VARCHAR(24) NULL,
    created_at BIGINT NOT NULL,
    decided_at BIGINT NULL,
    KEY idx_pv_plugin (plugin_id, status),
    KEY idx_pv_status (status, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // User-created themes (theme studio + workshop). tokens = JSON of the editor values.
  await pool.query(`CREATE TABLE IF NOT EXISTS themes (
    id INT AUTO_INCREMENT PRIMARY KEY,
    owner VARCHAR(24) NOT NULL,
    name VARCHAR(48) NOT NULL,
    tokens TEXT NOT NULL,
    published TINYINT NOT NULL DEFAULT 0,
    installs INT NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    KEY idx_themes_owner (owner),
    KEY idx_themes_pub (published, installs)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // People who must not see what you're playing/listening to — the per-person opt-out that
  // sits next to the master Rich Presence switch.
  await pool.query(`CREATE TABLE IF NOT EXISTS presence_hidden (
    login VARCHAR(24) NOT NULL, target VARCHAR(24) NOT NULL,
    PRIMARY KEY (login, target), KEY idx_ph_login (login)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // Group add requests: being added to a group is now an INVITATION the target accepts. A row
  // lives here until they answer (the popup is just a live view of it), so a missed popup
  // becomes a pending item in Settings → Group instead of vanishing.
  await pool.query(`CREATE TABLE IF NOT EXISTS group_add_requests (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    group_id BIGINT NOT NULL, from_login VARCHAR(24) NOT NULL, to_login VARCHAR(24) NOT NULL,
    ts BIGINT NOT NULL,
    UNIQUE KEY uniq_gar (group_id, to_login), KEY idx_gar_to (to_login)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // ── Awards: badges on a profile. `auto` ones are granted by a rule (see AUTO_AWARDS in
  // server.js); the rest are handed out by an admin to one person or a whole batch. ──
  await pool.query(`CREATE TABLE IF NOT EXISTS awards (
    id INT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(32) NOT NULL UNIQUE,
    name VARCHAR(48) NOT NULL, icon VARCHAR(8) NOT NULL DEFAULT '🏅',
    color VARCHAR(9) NOT NULL DEFAULT '#00ff5a',
    description VARCHAR(190) NULL,
    auto TINYINT NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  await pool.query(`CREATE TABLE IF NOT EXISTS user_awards (
    login VARCHAR(24) NOT NULL, award_id INT NOT NULL,
    granted_at BIGINT NOT NULL, granted_by VARCHAR(24) NULL,
    PRIMARY KEY (login, award_id), KEY idx_ua_login (login)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  // What a medal is worth: 1 bronze, 2 silver, 3 gold, 4 diamond, 5 legendary (0 = not set yet).
  try { await pool.query("ALTER TABLE awards ADD COLUMN tier TINYINT NOT NULL DEFAULT 0"); } catch {}
  await pool.query("UPDATE awards SET tier=4 WHERE tier=0 AND auto=0");
  // The medals someone chose to show, main one first. No row = the most valuable ones.
  await pool.query(`CREATE TABLE IF NOT EXISTS award_show (
    login VARCHAR(24) NOT NULL PRIMARY KEY, ids VARCHAR(190) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  await pool.query(`CREATE TABLE IF NOT EXISTS award_codes (
    code VARCHAR(32) NOT NULL PRIMARY KEY, award_id INT NOT NULL,
    uses_left INT NOT NULL DEFAULT 1, used INT NOT NULL DEFAULT 0,
    expires BIGINT NOT NULL DEFAULT 0, created_by VARCHAR(24) NULL, created_at BIGINT NOT NULL,
    KEY idx_ac_award (award_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // Per-user DM settings. Auto-clear HIDES messages older than the window for the person who
  // set it — one side of a conversation must not be able to wipe the other's history.
  await pool.query(`CREATE TABLE IF NOT EXISTS dm_settings (
    login VARCHAR(24) NOT NULL, room VARCHAR(64) NOT NULL,
    auto_clear_ms BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (login, room)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // Scheduled channel posts — the sweeper in server.js publishes rows whose `due` has passed.
  await pool.query(`CREATE TABLE IF NOT EXISTS scheduled_posts (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    room VARCHAR(64) NOT NULL, from_login VARCHAR(24) NOT NULL, name VARCHAR(64) NOT NULL,
    text TEXT NOT NULL, due BIGINT NOT NULL, sent TINYINT NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL,
    KEY idx_sched_due (sent, due), KEY idx_sched_room (room, sent)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // ── News pages: each user's personal feed of posts, each with a comment thread. ──
  await pool.query(`CREATE TABLE IF NOT EXISTS news_posts (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    author_login VARCHAR(24) NOT NULL,
    text TEXT, media LONGTEXT,
    created_at BIGINT NOT NULL,
    KEY idx_news_author (author_login, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  await pool.query(`CREATE TABLE IF NOT EXISTS news_comments (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    post_id BIGINT NOT NULL,
    author_login VARCHAR(24) NOT NULL,
    text TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    KEY idx_news_comments_post (post_id, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // IP bans (admin panel). Any request/socket from a listed IP is refused.
  await pool.query(`CREATE TABLE IF NOT EXISTS banned_ips (
    ip VARCHAR(45) NOT NULL PRIMARY KEY,
    reason VARCHAR(190) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  try { await pool.query("ALTER TABLE banned_ips ADD COLUMN expires BIGINT NULL"); } catch {} // null = permanent

  // User reports (moderation queue). Each report links a specific message.
  await pool.query(`CREATE TABLE IF NOT EXISTS reports (
    id INT AUTO_INCREMENT PRIMARY KEY,
    reporter VARCHAR(24) NOT NULL,
    target VARCHAR(24) NOT NULL,
    room VARCHAR(64) NULL,
    message_id BIGINT NULL,
    msg_preview VARCHAR(400) NULL,
    reason VARCHAR(40) NOT NULL,
    description VARCHAR(1000) NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'pending',
    resolution VARCHAR(24) NULL,
    ban_until BIGINT NULL,
    resolved_by VARCHAR(24) NULL,
    created_at BIGINT NOT NULL,
    resolved_at BIGINT NULL,
    KEY idx_reports_status (status),
    KEY idx_reports_target (target),
    KEY idx_reports_created (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // Favourited (starred) messages. Private per user — nobody is told you starred
  // theirs. Distinct from `pinned`, which is one message per room and visible to
  // everyone in it.
  await pool.query(`CREATE TABLE IF NOT EXISTS msg_favs (
    login VARCHAR(24) NOT NULL,
    message_id BIGINT NOT NULL,
    room VARCHAR(64) NOT NULL,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (login, message_id),
    KEY idx_mfav_room (login, room, created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // E2E device key directory — one public key per (user, device) for Secret DMs.
  await pool.query(`CREATE TABLE IF NOT EXISTS e2e_devices (
    login VARCHAR(24) NOT NULL,
    device_id VARCHAR(40) NOT NULL,
    pubkey VARCHAR(400) NOT NULL,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (login, device_id),
    KEY idx_e2e_login (login)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // Admin warnings. Kept as rows rather than a transient socket push so a warning
  // still lands if the user is offline, and so there is an attributable record of
  // who sent what — a warning nobody can trace is not a moderation tool.
  await pool.query(`CREATE TABLE IF NOT EXISTS warnings (
    id INT AUTO_INCREMENT PRIMARY KEY,
    login VARCHAR(24) NOT NULL,
    text VARCHAR(2000) NOT NULL,
    issued_by VARCHAR(24) NOT NULL,
    report_id INT NULL,
    created_at BIGINT NOT NULL,
    ack_at BIGINT NULL,
    KEY idx_warn_login (login, ack_at),
    KEY idx_warn_created (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // Stickers a user made. `media` is a /uploads/<hash>.<ext> URL, so the bytes are
  // content-addressed and shared with every message that sends the sticker.
  await pool.query(`CREATE TABLE IF NOT EXISTS stickers (
    id INT AUTO_INCREMENT PRIMARY KEY,
    owner VARCHAR(24) NOT NULL,
    name VARCHAR(40) NOT NULL,
    media VARCHAR(512) NOT NULL,
    created_at BIGINT NOT NULL,
    KEY idx_stickers_owner (owner),
    KEY idx_stickers_media (media(191))
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // pack: the name of the set it belongs to, "" = none. Whoever gets a sticker out of a set may add the whole set.
  try { await pool.query("ALTER TABLE stickers ADD COLUMN pack VARCHAR(40) NOT NULL DEFAULT ''"); } catch {}

  // Favourites are keyed by the media URL, not the sticker row: you can favourite a
  // sticker someone sent you without owning it, and it survives the creator deleting
  // theirs. name is denormalised so a favourite still renders after that.
  await pool.query(`CREATE TABLE IF NOT EXISTS sticker_favs (
    login VARCHAR(24) NOT NULL,
    media VARCHAR(512) NOT NULL,
    name VARCHAR(40) NULL,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (login, media(191)),
    KEY idx_fav_login (login)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

  // Private read cursor. seen_max is what OTHERS are shown and stops moving when someone turns
  // read receipts off; read_max always moves, so unread counts stay right on every device.
  try { await pool.query("ALTER TABLE watermarks ADD COLUMN read_max BIGINT NOT NULL DEFAULT 0"); } catch {}

  // Stored notifications (mentions, replies, missed calls, friend requests, invitations). Plain
  // messages aren't rows here: unread counts already cover them. `link` is always a /go/… path.
  await pool.query(`CREATE TABLE IF NOT EXISTS notifications (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    login VARCHAR(24) NOT NULL,
    kind VARCHAR(16) NOT NULL,
    actor VARCHAR(24) NULL,
    room VARCHAR(64) NULL,
    message_id BIGINT NULL,
    title VARCHAR(80) NOT NULL,
    body VARCHAR(200) NOT NULL DEFAULT '',
    link VARCHAR(190) NOT NULL,
    created_at BIGINT NOT NULL,
    read_at BIGINT NULL,
    KEY idx_notif_login (login, id),
    KEY idx_notif_unread (login, read_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  // Files that go straight between people's devices (shares.js): what they are, never what's in them.
  await pool.query(`CREATE TABLE IF NOT EXISTS shares (
    id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY, owner VARCHAR(24) NOT NULL, name VARCHAR(255) NOT NULL, size BIGINT NOT NULL,
    mime VARCHAR(100) NOT NULL DEFAULT '', piece INT NOT NULL, hashes MEDIUMBLOB NOT NULL, at BIGINT NOT NULL, KEY idx_shares_owner (owner, at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  await pool.query(`CREATE TABLE IF NOT EXISTS share_msgs (
    share CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, msg BIGINT NOT NULL, PRIMARY KEY (share, msg)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  // Usernames of deleted accounts, as a hash: nobody can take one over and pose as that person.
  await pool.query(`CREATE TABLE IF NOT EXISTS gone_logins (
    h CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY, at BIGINT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  // Ideas, problems and questions people send from Settings → Feedback.
  await pool.query(`CREATE TABLE IF NOT EXISTS feedback (
    id INT AUTO_INCREMENT PRIMARY KEY,
    login VARCHAR(24) NOT NULL,
    kind VARCHAR(12) NOT NULL,
    text VARCHAR(4000) NOT NULL,
    media VARCHAR(190) NULL,
    client VARCHAR(300) NOT NULL DEFAULT '',
    status VARCHAR(12) NOT NULL DEFAULT 'new',
    reply VARCHAR(2000) NULL,
    handled_by VARCHAR(24) NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    KEY idx_feedback_status (status, id),
    KEY idx_feedback_login (login, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  try { await pool.query("CREATE INDEX idx_messages_ts ON messages (ts)"); } catch {}   // messages per day, admin overview
}

// ---------- Пользователи / профиль ----------
export async function createUser(login, name, salt, hash, email = null) {
  await execute("INSERT INTO users (login, name, salt, hash, email) VALUES (?,?,?,?,?)", [login, name, salt, hash, email]);
}

// ---------- Bots (a bot is a user with is_bot=1, owned by bot_owner) ----------
export async function createBot(login, name, ownerLogin, tokenHash, salt, hash) {
  await execute(
    "INSERT INTO users (login, name, salt, hash, email, is_bot, bot_owner, bot_token_hash) VALUES (?,?,?,?,NULL,1,?,?)",
    [login, name, salt, hash, ownerLogin, tokenHash]
  );
}
export async function isBot(login) {
  const r = await query("SELECT is_bot FROM users WHERE login=?", [login]);
  return !!(r[0] && r[0].is_bot);
}
export async function getBotByTokenHash(hash) {
  const r = await query("SELECT login, name, description, bot_owner, bot_webhook, bot_webhook_secret, bot_commands, bot_privacy, bot_miniapp FROM users WHERE bot_token_hash=? AND is_bot=1", [hash]);
  return r[0] || null;
}
export async function getBot(login) {
  const r = await query("SELECT login, name, description, bot_owner, bot_webhook, bot_webhook_secret, bot_commands, bot_privacy, bot_miniapp, created_at FROM users WHERE login=? AND is_bot=1", [login]);
  return r[0] || null;
}
export async function listBotsByOwner(owner) {
  return await query("SELECT login, name, description, bot_webhook, bot_webhook_secret, bot_commands, bot_privacy, bot_public, bot_miniapp, created_at FROM users WHERE is_bot=1 AND bot_owner=? ORDER BY created_at DESC", [owner]);
}
export async function countBotsByOwner(owner) {
  const r = await query("SELECT COUNT(*) n FROM users WHERE is_bot=1 AND bot_owner=?", [owner]);
  return Number(r[0] ? r[0].n : 0);
}
export async function updateBot(login, patch) {
  const map = { name: "name", description: "description", webhook: "bot_webhook", webhookSecret: "bot_webhook_secret", commands: "bot_commands", privacy: "bot_privacy", miniapp: "bot_miniapp" };
  const sets = [], vals = [];
  for (const [k, col] of Object.entries(map)) if (patch[k] !== undefined) { sets.push(col + "=?"); vals.push(patch[k]); }
  if (!sets.length) return;
  vals.push(login);
  await execute(`UPDATE users SET ${sets.join(", ")} WHERE login=? AND is_bot=1`, vals);
}
export async function setBotTokenHash(login, hash) {
  await execute("UPDATE users SET bot_token_hash=? WHERE login=? AND is_bot=1", [hash, login]);
}
export async function deleteBot(login, owner) {
  const r = await execute("DELETE FROM users WHERE login=? AND is_bot=1 AND bot_owner=?", [login, owner]);
  await execute("DELETE FROM bot_updates WHERE bot_login=?", [login]);
  if (r.affectedRows) for (const t of ["sv_members", "sv_member_roles", "sv_bans"]) await execute(`DELETE FROM ${t} WHERE login=?`, [login]);
  return r.affectedRows > 0;
}
export async function queueBotUpdate(botLogin, updateJson) {
  const r = await execute("INSERT INTO bot_updates (bot_login, update_json, created_at) VALUES (?,?,?)", [botLogin, updateJson, Date.now()]);
  return r.insertId;
}
export async function getBotUpdates(botLogin, offset, limit = 100) {
  return await query("SELECT id, update_json FROM bot_updates WHERE bot_login=? AND id>=? ORDER BY id ASC LIMIT ?", [botLogin, Number(offset) || 0, Math.min(100, (limit | 0) || 100)]);
}
export async function deleteBotUpdatesBelow(botLogin, offset) {
  await execute("DELETE FROM bot_updates WHERE bot_login=? AND id<?", [botLogin, Number(offset) || 0]);
}
export async function pruneBotUpdates(maxAgeMs = 86400000) {
  await execute("DELETE FROM bot_updates WHERE created_at < ?", [Date.now() - maxAgeMs]);
}
export async function getUser(login) {
  const r = await query("SELECT login, name, salt, hash, description, status, created_at, email, email_verified, nag_dismissed, pw_changed_at, banned, last_ip, report_ban_until, report_reason, report_ban_ms, stream_protect, email_changed_at, pref_friend_req, pref_group_add, pref_read_receipts FROM users WHERE login=?", [login]);
  return r[0] || null;
}
export async function getUserByEmail(email) {
  const r = await query("SELECT login, name, email, email_verified FROM users WHERE email=?", [String(email || "").toLowerCase()]);
  return r[0] || null;
}
// Public "find anyone" search: match login/name, prefix hits first. Excludes bots and
// banned accounts. Used by the chat-search suggestions so any user can be DMed.
export async function searchUsers(q, limit = 8) {
  const s = String(q || "").trim().toLowerCase();
  if (s.length < 2) return [];
  const contains = "%" + s + "%", prefix = s + "%";
  const r = await query(
    "SELECT login, name FROM users WHERE banned=0 AND is_bot=0 AND (LOWER(login) LIKE ? OR LOWER(name) LIKE ?) " +
    "ORDER BY (LOWER(login) LIKE ?) DESC, (LOWER(name) LIKE ?) DESC, LOWER(login) LIMIT ?",
    [contains, contains, prefix, prefix, Math.min(20, (limit | 0) || 8)]
  );
  return r.map((u) => ({ login: u.login, name: u.name }));
}
export async function setUserEmail(login, email) {
  await execute("UPDATE users SET email=?, email_verified=0 WHERE login=?", [email, login]);
}
export async function markEmailVerified(login) {
  await execute("UPDATE users SET email_verified=1 WHERE login=?", [login]);
}
export async function setNagDismissed(login, val) {
  await execute("UPDATE users SET nag_dismissed=? WHERE login=?", [val ? 1 : 0, login]);
}
export async function setUserPassword(login, salt, hash, ts = null) {
  await execute("UPDATE users SET salt=?, hash=?, pw_changed_at=? WHERE login=?", [salt, hash, ts, login]);
}
// ---------- Email tokens (verify / reset) — single-use, stored hashed ----------
export async function createEmailToken(tokenHash, login, email, purpose, expires) {
  await execute("DELETE FROM email_tokens WHERE login=? AND purpose=?", [login, purpose]); // one live token per purpose
  await execute("INSERT INTO email_tokens (token_hash, login, email, purpose, expires) VALUES (?,?,?,?,?)", [tokenHash, login, email, purpose, expires]);
}
export async function getEmailToken(tokenHash) {
  const r = await query("SELECT token_hash, login, email, purpose, expires FROM email_tokens WHERE token_hash=?", [tokenHash]);
  return r[0] || null;
}
export async function deleteEmailToken(tokenHash) { await execute("DELETE FROM email_tokens WHERE token_hash=?", [tokenHash]); }
export async function updateProfile(login, { name, avatar, banner, description, status, activity }) {
  const sets = [], vals = [];
  if (name !== undefined) { sets.push("name=?"); vals.push(name); }
  if (avatar !== undefined) { sets.push("avatar=?"); vals.push(avatar); }
  if (banner !== undefined) { sets.push("banner=?"); vals.push(banner); }
  if (description !== undefined) { sets.push("description=?"); vals.push(description); }
  if (status !== undefined) { sets.push("status=?"); vals.push(status); }
  if (activity !== undefined) { sets.push("activity=?"); vals.push(activity); }
  if (!sets.length) return;
  vals.push(login);
  await execute(`UPDATE users SET ${sets.join(", ")} WHERE login=?`, vals);
}
export async function getAvatar(login) {
  const r = await query("SELECT avatar FROM users WHERE login=?", [login]);
  return r[0] ? r[0].avatar : null;
}
export async function getBanner(login) {
  const r = await query("SELECT banner FROM users WHERE login=?", [login]);
  return r[0] ? r[0].banner : null;
}
export async function getProfileCard(login) {
  const r = await query("SELECT login, name, description, status, activity, created_at, email_verified, report_reason, report_ban_until, report_ban_ms, is_bot, bot_commands, bot_miniapp, pref_dm_open FROM users WHERE login=?", [login]);
  const u = r[0];
  if (!u) return null;
  // "unstable" is a persistent guilty mark (report_reason set), independent of whether
  // the ban window has elapsed. Others see the red tag + reason/duration on hover.
  const unstable = !!u.report_reason;
  let commands = [];
  if (u.is_bot && u.bot_commands) { try { commands = JSON.parse(u.bot_commands) || []; } catch {} }
  return {
    login: u.login, name: u.name, description: u.description, status: u.status, activity: u.activity || "", created_at: u.created_at,
    isBot: !!u.is_bot, commands, miniApp: (u.is_bot && u.bot_miniapp) ? u.bot_miniapp : "", dmOpen: !!u.pref_dm_open,
    accountStatus: unstable ? "unstable" : (u.email_verified ? "stable" : "unverified"),
    reportReason: unstable ? u.report_reason : null,
    reportBanMs: unstable ? (u.report_ban_ms == null ? null : Number(u.report_ban_ms)) : null,
  };
}
export async function getStatus(login) {
  const r = await query("SELECT status FROM users WHERE login=?", [login]);
  return r[0] ? r[0].status : "offline";
}

// ---------- Сессии ----------
export async function saveSession(token, login, ua = null, ip = null) {
  await execute("INSERT INTO sessions (token, login, ua, ip, last_seen) VALUES (?,?,?,?,?)",
    [token, login, (ua || "").slice(0, 255) || null, (ip || "").slice(0, 45) || null, Date.now()]);
}
// Signed-in devices, newest first. The caller marks which row is the current token.
export async function listSessions(login) {
  return await query(
    "SELECT token, ua, ip, last_seen AS lastSeen, expires_at AS expiresAt, UNIX_TIMESTAMP(created_at)*1000 AS createdAt FROM sessions WHERE login=? ORDER BY created_at DESC",
    [login]
  );
}
export async function deleteSessionOf(login, token) {
  const r = await execute("DELETE FROM sessions WHERE login=? AND token=?", [login, token]);
  return r.affectedRows > 0;
}
export async function deleteOtherSessions(login, keepToken) {
  const r = await execute("DELETE FROM sessions WHERE login=? AND token<>?", [login, keepToken]);
  return r.affectedRows;
}
export async function touchSession(token) { await execute("UPDATE sessions SET last_seen=? WHERE token=?", [Date.now(), token]); }
export async function sessionLogin(token) {
  const r = await query("SELECT login, expires_at AS expiresAt FROM sessions WHERE token=?", [token]);
  if (!r[0]) return null;
  // Expired sessions are deleted on sight, not merely refused — no trace left behind.
  if (r[0].expiresAt && Date.now() > Number(r[0].expiresAt)) {
    await execute("DELETE FROM sessions WHERE token=?", [token]);
    return null;
  }
  return r[0].login;
}
export async function setSessionExpiry(token, at) {
  await execute("UPDATE sessions SET expires_at=? WHERE token=?", [at ? Number(at) : null, token]);
}
export async function getSessionExpiry(token) {
  const r = await query("SELECT expires_at AS expiresAt FROM sessions WHERE token=?", [token]);
  return r[0] && r[0].expiresAt ? Number(r[0].expiresAt) : 0;
}
// Housekeeping so dead rows don't linger.
export async function sweepExpiredSessions() {
  const r = await execute("DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at < ?", [Date.now()]);
  // Never tied to a browser and unused for 90 days: a forgotten cookie that would work anywhere.
  await execute("DELETE FROM sessions WHERE dkey IS NULL AND GREATEST(COALESCE(last_seen,0), UNIX_TIMESTAMP(created_at)*1000) < ?", [Date.now() - 90 * 864e5]);
  return r.affectedRows || 0;
}
// "" = not tied yet, null = there is no such session.
export async function deviceKey(token) { const r = await query("SELECT dkey FROM sessions WHERE token=?", [token]); return r[0] ? r[0].dkey || "" : null; }
export async function setDeviceKey(token, k) { return (await execute("UPDATE sessions SET dkey=? WHERE token=? AND dkey IS NULL", [k, token])).affectedRows > 0; }
export async function sessionInfo(token) { return (await query("SELECT login, ua, ip, last_seen AS lastSeen FROM sessions WHERE token=?", [token]))[0] || null; }
export async function deleteSession(token) { await execute("DELETE FROM sessions WHERE token=?", [token]); }
export async function tokensForLogin(login) { const r = await query("SELECT token FROM sessions WHERE login=?", [login]); return r.map((x) => x.token); }

// ---------- Сообщения ----------
export async function saveMessage(m) {
  const res = await execute(
    `INSERT INTO messages (room, from_login, name, ts, type, text, media, media_name, media_size, buttons, reply_to, fwd_from, fwd_name, hook_id, hook_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [m.room, m.fromLogin, m.name, m.ts, m.type, m.text, m.media, m.mediaName, m.mediaSize || null,
     m.buttons ? JSON.stringify(m.buttons) : null, m.replyTo || null, m.fwdFrom || null, m.fwdName || null, m.hook || null, m.hookBy || null]
  );
  await cacheDel("hist:" + m.room);
  return res.insertId;
}
// One column list for every message read. The self-join resolves a reply's quoted snippet at
// read time, so the client never has to fetch a parent that scrolled out of its loaded window.
const MSG_COLS = `m.id, m.from_login AS fromLogin, m.name, m.ts, m.type, m.text, m.media,
  m.media_name AS mediaName, m.media_size AS mediaSize, m.reactions, m.edited, m.buttons, m.pinned,
  m.fwd_from AS fwdFrom, m.fwd_name AS fwdName, m.hook_id AS hook,
  m.reply_to AS replyTo, r.name AS replyName, r.type AS replyType, LEFT(COALESCE(r.text, ''), 140) AS replyText`;
const MSG_FROM = `FROM messages m LEFT JOIN messages r ON r.id = m.reply_to`;
const NOT_HIDDEN = (id) => ` AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.login=? AND h.message_id=${id})`;   // `login` deleted it for themselves
function hydrateRow(r) {
  try { r.reactions = r.reactions ? JSON.parse(r.reactions) : {}; } catch { r.reactions = {}; }
  try { r.buttons = r.buttons ? JSON.parse(r.buttons) : null; } catch { r.buttons = null; }
  r.edited = !!r.edited;
  r.pinned = !!r.pinned;
  // A reply whose parent was deleted keeps replyTo (so "quoted message gone" can render) but
  // has no snippet to show.
  if (!r.replyTo) { delete r.replyTo; delete r.replyName; delete r.replyType; delete r.replyText; }
  if (!r.fwdFrom) delete r.fwdFrom; if (!r.fwdName) delete r.fwdName;   // a webhook bot has a name but no login
  if (!r.hook) delete r.hook;
  return r;
}
export async function recentMessages(room, limit = 100) {
  const cached = await cacheGet("hist:" + room);
  if (cached) { try { return JSON.parse(cached); } catch {} }
  const lim = Math.max(1, Math.min(500, parseInt(limit, 10) || 100));
  const rows = await query(
    `SELECT ${MSG_COLS} ${MSG_FROM} WHERE m.room=? ORDER BY m.id DESC LIMIT ${lim}`, [room]
  );
  rows.reverse();
  rows.forEach(hydrateRow);
  const json = JSON.stringify(rows);
  if (json.length < HIST_MAX_CACHE) await cacheSet("hist:" + room, json, HIST_TTL);
  return rows;
}
// Pictures, GIFs and films of many chats, newest first (the app's "Pictures and videos").
export async function mediaIn(login, rooms, beforeId, limit = 60) {
  if (!rooms.length) return [];
  return await query(`SELECT id, room, type, name, media, media_name AS mediaName, media_size AS mediaSize, ts FROM messages WHERE room IN (${rooms.map(() => "?").join(",")}) AND type IN ('image','gif','video') AND media LIKE '/uploads/%' AND id<?${NOT_HIDDEN("messages.id")} ORDER BY id DESC LIMIT ${Number(limit)}`, [...rooms, beforeId, login]);
}
export async function messagesBefore(room, beforeId, limit = 50, login = "") {
  const lim = Math.max(1, Math.min(500, parseInt(limit, 10) || 50));
  const rows = await query(
    `SELECT ${MSG_COLS} ${MSG_FROM} WHERE m.room=? AND m.id<?${NOT_HIDDEN("m.id")} ORDER BY m.id DESC LIMIT ${lim}`, [room, beforeId, login]
  );
  rows.reverse();
  rows.forEach(hydrateRow);
  return rows;
}
// Messages at/after an id, oldest-first — the "jump to date / jump to message" landing window.
export async function messagesFrom(room, fromId, limit = 50, login = "") {
  const lim = Math.max(1, Math.min(500, parseInt(limit, 10) || 50));
  const rows = await query(
    `SELECT ${MSG_COLS} ${MSG_FROM} WHERE m.room=? AND m.id>=?${NOT_HIDDEN("m.id")} ORDER BY m.id ASC LIMIT ${lim}`, [room, fromId, login]
  );
  rows.forEach(hydrateRow);
  return rows;
}
// First message id at/after a timestamp — what "jump to date" resolves a picked day into.
export async function firstMessageIdAtOrAfter(room, ts) {
  const r = await query("SELECT id FROM messages WHERE room=? AND ts>=? ORDER BY id ASC LIMIT 1", [room, ts]);
  return r.length ? r[0].id : null;
}
// In-chat text search. LIKE, not FULLTEXT: min-token-size and word-boundary rules make FULLTEXT
// unreliable for Russian, and a room-scoped LIKE over one chat's rows is fine at this size.
export async function searchMessages(room, q, limit = 40, login = "") {
  const lim = Math.max(1, Math.min(100, parseInt(limit, 10) || 40));
  const like = "%" + String(q).replace(/[%_\\]/g, (c) => "\\" + c) + "%";
  const rows = await query(
    `SELECT id, from_login AS fromLogin, hook_id AS hook, name, ts, type, LEFT(COALESCE(text, ''), 200) AS text
     FROM messages WHERE room=? AND text LIKE ? ESCAPE '\\\\'${NOT_HIDDEN("messages.id")} ORDER BY id DESC LIMIT ${lim}`, [room, like, login]
  );
  return rows;
}
// ---------- Pinned message (one per room — pinning a new one replaces it) ----------
export async function pinMessage(room, id) {
  await execute("UPDATE messages SET pinned=0 WHERE room=? AND pinned=1", [room]);
  if (id) await execute("UPDATE messages SET pinned=1 WHERE id=? AND room=?", [id, room]);
  await cacheDel("hist:" + room);
}
export async function getPinned(room, login = "") {
  const r = await query(
    `SELECT id, from_login AS fromLogin, name, ts, type, LEFT(COALESCE(text, ''), 200) AS text, media_name AS mediaName
     FROM messages WHERE room=? AND pinned=1${NOT_HIDDEN("messages.id")} LIMIT 1`, [room, login]
  );
  return r[0] || null;
}
// ---------- to be seen once (once.js) ----------
export const addOnce = (id, o) => execute("INSERT INTO once_media (message_id, file, kind, mime, text, at) VALUES (?,?,?,?,?,?)", [id, o.file, o.kind, o.mime, o.text || null, Date.now()]);
export async function getOnce(id) { const many = Array.isArray(id), r = await query("SELECT message_id AS id, file, kind, mime, text FROM once_media WHERE message_id IN (?)", [many ? id : [id]]); return many ? r : r[0] || null; }
export const dropOnce = (id) => execute("DELETE FROM once_media WHERE message_id=?", [id]);
export const onceSeen = (ids) => query("SELECT s.message_id AS id, s.login, u.name, s.at, s.k, s.done FROM once_seen s LEFT JOIN users u ON u.login=s.login WHERE s.message_id IN (?) ORDER BY s.at", [ids]);
// The first window that asks gets it: the row is written once per person.
export async function openOnce(id, login, k) {
  const fresh = (await execute("INSERT IGNORE INTO once_seen (message_id, login, at, k) VALUES (?,?,?,?)", [id, login, Date.now(), k])).affectedRows > 0;
  return { ...(await query("SELECT at, k, done FROM once_seen WHERE message_id=? AND login=?", [id, login]))[0], fresh };
}
export const endOnce = (id, login, k) => execute("UPDATE once_seen SET done=1 WHERE message_id=? AND login=? AND k=?", [id, login, k]);
export async function runOutOnce(before) { const r = await query("SELECT DISTINCT message_id AS id FROM once_seen WHERE done=0 AND at<?", [before]); if (r.length) await execute("UPDATE once_seen SET done=1 WHERE done=0 AND at<?", [before]); return r.map((x) => Number(x.id)); }
// Older than that, or without a message. Infinity: all of them.
export async function lostOnce(before) {
  if (before === Infinity) return query("SELECT message_id AS id, file FROM once_media");
  await execute("DELETE s FROM once_seen s LEFT JOIN messages m ON m.id=s.message_id WHERE m.id IS NULL");
  return query("SELECT o.message_id AS id, o.file FROM once_media o LEFT JOIN messages m ON m.id=o.message_id WHERE m.id IS NULL OR o.at<?", [before]);
}
// "Delete for me". Only messages of that room; the star and the alert about it go too. → the ids it worked for
export async function hideMessages(login, room, list) {
  if (!list.length) return []; const ids = (await query("SELECT id FROM messages WHERE room=? AND id IN (?)", [room, list])).map((r) => Number(r.id)); if (!ids.length) return [];
  await query("INSERT IGNORE INTO msg_hidden (login, message_id, room) VALUES ?", [ids.map((id) => [login, id, room])]);
  await query("DELETE FROM msg_favs WHERE login=? AND message_id IN (?)", [login, ids]); await query("DELETE FROM notifications WHERE login=? AND message_id IN (?)", [login, ids]); return ids;
}
export const hiddenIn = async (login, ids) => new Set(ids.length ? (await query("SELECT message_id AS id FROM msg_hidden WHERE login=? AND message_id IN (?)", [login, ids])).map((r) => Number(r.id)) : []);
export async function deleteMessage(id, login) {
  const r = await query("SELECT room, IF(media LIKE '/uploads/%', media, NULL) AS media FROM messages WHERE id=? AND from_login=?", [id, login]);
  if (!r.length) return null;
  await execute("DELETE FROM messages WHERE id=?", [id]); await execute("DELETE FROM msg_hidden WHERE message_id=?", [id]);
  await cacheDel("hist:" + r[0].room);
  mediaFreed(r.map((x) => x.media));
  return r[0].room;
}
// Any message of a room, whoever wrote it: for people who keep a server's channels in order (servers.js decides who).
export async function removeMessage(id, room) {
  const r = await query("SELECT IF(media LIKE '/uploads/%', media, NULL) AS media FROM messages WHERE id=? AND room=?", [id, room]);
  if (!r.length) return false;
  await execute("DELETE FROM messages WHERE id=?", [id]); await execute("DELETE FROM msg_hidden WHERE message_id=?", [id]);
  await cacheDel("hist:" + room); mediaFreed(r.map((x) => x.media));
  return true;
}
export async function editHookMessage(id, room, text) {
  const ok = (await execute("UPDATE messages SET text=?, edited=1 WHERE id=? AND room=? AND hook_id IS NOT NULL AND type='text'", [text, id, room])).affectedRows > 0;
  if (ok) await cacheDel("hist:" + room); return ok;
}
export const messageHook = async (id) => (await query("SELECT room, name, hook_id AS hook, hook_by AS hookBy FROM messages WHERE id=?", [Number(id) || 0]))[0] || null;
export async function deleteRoomMessages(room) {
  const media = await query("SELECT DISTINCT media FROM messages WHERE room=? AND media LIKE '/uploads/%'", [room]);
  await execute("DELETE FROM messages WHERE room=?", [room]); await execute("DELETE FROM msg_hidden WHERE room=?", [room]);
  await cacheDel("hist:" + room);
  mediaFreed(media.map((x) => x.media));
}
// Files are shared by content (a forward, a sticker), so deleting a message only says "maybe free".
// server.js checks and removes them (see sweepFiles).
let mediaFreed = () => {};
export const onMediaFreed = (f) => { mediaFreed = (l) => { l = [...new Set(l.filter(Boolean))]; if (l.length) f(l); }; };
export async function mediaInUse(media) {
  const file = media.slice(9);   // without /uploads/
  for (const [sql, v] of [
    ["SELECT 1 FROM messages WHERE media=? LIMIT 1", media], ["SELECT 1 FROM stickers WHERE media=? LIMIT 1", media], ["SELECT 1 FROM sticker_favs WHERE media=? LIMIT 1", media],
    ["SELECT 1 FROM feedback WHERE media=? LIMIT 1", media], ["SELECT 1 FROM news_posts WHERE media=? LIMIT 1", media], ["SELECT 1 FROM themes WHERE LOCATE(?, tokens) LIMIT 1", file], ["SELECT 1 FROM plugin_versions WHERE LOCATE(?, shots) LIMIT 1", file],
  ]) if ((await query(sql, [v])).length) return true;
  return false;
}
export async function editMessage(id, login, text) {
  const r = await query("SELECT room FROM messages WHERE id=? AND from_login=? AND type='text'", [id, login]);
  if (!r.length) return null;
  await execute("UPDATE messages SET text=?, edited=1 WHERE id=?", [text, id]);
  await cacheDel("hist:" + r[0].room);
  return r[0].room;
}
// Replace the inline keyboard of a message the caller (bot) authored. `buttons` = array|null.
export async function editMessageMarkup(id, login, buttons) {
  const r = await query("SELECT room FROM messages WHERE id=? AND from_login=?", [id, login]);
  if (!r.length) return null;
  await execute("UPDATE messages SET buttons=? WHERE id=?", [buttons ? JSON.stringify(buttons) : null, id]);
  await cacheDel("hist:" + r[0].room);
  return r[0].room;
}
// Lightweight lookup used to validate a callback-button press (no media payload fetched).
export async function getMessageMeta(id) {
  const r = await query("SELECT id, room, from_login AS fromLogin, name, type, buttons FROM messages WHERE id=?", [id]);
  if (!r.length) return null;
  const m = r[0];
  try { m.buttons = m.buttons ? JSON.parse(m.buttons) : null; } catch { m.buttons = null; }
  return m;
}
// The quoted line a live reply carries with it (history rows get this from the self-join).
export async function replySnippet(id) {
  const r = await query("SELECT id, room, from_login AS fromLogin, name, type, LEFT(COALESCE(text, ''), 140) AS text FROM messages WHERE id=?", [id]);
  return r[0] || null;
}
export async function toggleReaction(id, login, emoji, room) {
  const r = await query("SELECT room, reactions FROM messages WHERE id=?", [id]);
  if (!r.length || r[0].room !== room) return null;
  let map = {}; try { map = JSON.parse(r[0].reactions || "{}"); } catch {}
  const arr = map[emoji] || [];
  const i = arr.indexOf(login);
  if (i === -1) arr.push(login); else arr.splice(i, 1);
  if (arr.length) map[emoji] = arr; else delete map[emoji];
  await execute("UPDATE messages SET reactions=? WHERE id=?", [JSON.stringify(map), id]);
  await cacheDel("hist:" + r[0].room);
  return { room: r[0].room, reactions: map };
}

// ---------- Группы ----------
export async function createGroup(name, owner, memberLogins, channel = false, hookSecret = null) {
  const res = await execute("INSERT INTO chat_groups (name, owner, channel, hook_secret) VALUES (?,?,?,?)", [name, owner, channel ? 1 : 0, channel ? hookSecret : null]);
  const id = res.insertId;
  const members = [...new Set([owner, ...memberLogins])];
  for (const login of members) await execute("INSERT IGNORE INTO group_members (group_id, login) VALUES (?,?)", [id, login]);
  return id;
}
export async function regenGroupHook(id, secret) { await execute("UPDATE chat_groups SET hook_secret=? WHERE id=?", [secret, id]); }
// Latest message of each room, for the chat-list previews. MAX(id) per room comes straight off
// idx_messages_room (room, id); only a short slice of the text is read.
export async function lastMessagesFor(rooms, login = "") {
  if (!rooms.length) return [];
  const l = await query(
    `SELECT m.id, m.room, m.type, m.from_login AS fromLogin, m.name, LEFT(m.text, 120) AS text, m.media_name AS mediaName, m.ts FROM messages m
     JOIN (SELECT room, MAX(id) AS id FROM messages WHERE room IN (${rooms.map(() => "?").join(",")}) GROUP BY room) x ON x.id = m.id`,
    rooms
  );
  // Rarely: the newest one is something this person deleted for themselves. Then the one before it.
  const gone = login ? await hiddenIn(login, l.map((m) => m.id)) : new Set(); if (!gone.size) return l;
  return (await Promise.all(l.map(async (m) => { if (!gone.has(Number(m.id))) return m; const [x] = await messagesBefore(m.room, m.id, 1, login); return x && { room: m.room, type: x.type, fromLogin: x.fromLogin, name: x.name, text: String(x.text || "").slice(0, 120), mediaName: x.mediaName, ts: x.ts }; }))).filter(Boolean);
}
// Newest message id per room (one indexed query) — used to catch up "delivered" on reconnect.
export async function lastMessageIds(rooms) {
  if (!rooms.length) return [];
  return await query(`SELECT room, MAX(id) AS id FROM messages WHERE room IN (${rooms.map(() => "?").join(",")}) GROUP BY room`, rooms);
}
export async function getUserGroups(login) {
  return await query(
    `SELECT g.id, g.name, g.owner, g.nsfw FROM chat_groups g
     JOIN group_members m ON m.group_id=g.id WHERE m.login=? ORDER BY g.id DESC`, [login]
  );
}
export async function isGroupMember(groupId, login) {
  const r = await query("SELECT 1 FROM group_members WHERE group_id=? AND login=?", [groupId, login]);
  return r.length > 0;
}
export async function getGroupMembers(groupId) {
  const r = await query("SELECT login FROM group_members WHERE group_id=?", [groupId]);
  return r.map((x) => x.login);
}
// Who gets this group's messages and calls: in an 18+ group only people who said they are adults.
export async function groupPeople(id) {
  const r = await query("SELECT m.login, g.nsfw, IF(u.is_bot, '1970-01-01', u.born) AS born FROM group_members m JOIN chat_groups g ON g.id=m.group_id LEFT JOIN users u ON u.login=m.login WHERE m.group_id=?", [id]);
  return r.filter((x) => !x.nsfw || adultOf(x.born) === true).map((x) => x.login);
}
export async function getGroup(id) { const r = await query("SELECT id, name, owner, channel, hook_secret, is_public, about, nsfw FROM chat_groups WHERE id=?", [id]); return r[0] || null; }
export async function leaveGroup(id, login) { await execute("DELETE FROM group_members WHERE group_id=? AND login=?", [id, login]); }
export async function isGroupOwner(id, login) { const r = await query("SELECT 1 FROM chat_groups WHERE id=? AND owner=?", [id, login]); return r.length > 0; }
export async function getGroupAvatar(id) { const r = await query("SELECT avatar FROM chat_groups WHERE id=?", [id]); return r[0] ? r[0].avatar : null; }
// Участники с именами/статусами (для боковой панели и настроек)
export async function getGroupMembersDetailed(id) {
  return await query(
    `SELECT u.login, u.name, u.status, u.is_bot FROM group_members m JOIN users u ON u.login=m.login WHERE m.group_id=? ORDER BY u.name`, [id]
  );
}
export async function addGroupMembers(id, logins) {
  for (const login of logins) {
    if (!(await getUser(login))) continue;
    await execute("INSERT IGNORE INTO group_members (group_id, login) VALUES (?,?)", [id, login]);
    // History from before you joined isn't "unread".
    const last = await lastMessageIds(["@grp:" + id]);
    if (last[0]) await markRead("@grp:" + id, login, last[0].id);
  }
}
export async function removeGroupMember(id, login) { await execute("DELETE FROM group_members WHERE group_id=? AND login=?", [id, login]); }
export async function renameGroup(id, name) { await execute("UPDATE chat_groups SET name=? WHERE id=?", [name, id]); }
export async function setGroupAvatar(id, avatar) { await execute("UPDATE chat_groups SET avatar=? WHERE id=?", [avatar, id]); }
export async function getGroupBanner(id) { const r = await query("SELECT banner FROM chat_groups WHERE id=?", [id]); return r[0] ? r[0].banner : null; }
export async function setGroupBanner(id, banner) { await execute("UPDATE chat_groups SET banner=? WHERE id=?", [banner || null, id]); }
export async function isGroupPublic(id) { const r = await query("SELECT 1 FROM chat_groups WHERE id=? AND is_public=1", [id]); return r.length > 0; }
// Смена владельца (используется при /api/groups/:id/leave, когда уходит овнер с другими участниками).
// chat_groups.owner — единственный VARCHAR, поэтому при уходе овнера надо явно передать владение
// кому-то из оставшихся, иначе все owner-only маршруты начнут возвращать 403.
export async function setGroupOwner(id, owner) { await execute("UPDATE chat_groups SET owner=? WHERE id=?", [owner, id]); }
export async function deleteGroup(id) {
  await deleteRoomMessages("@grp:" + id);
  await execute("DELETE FROM group_members WHERE group_id=?", [id]);
  await execute("DELETE FROM chat_groups WHERE id=?", [id]);
  // Каскадно чистим заявки и активные коды удалённой группы.
  try { await execute("DELETE FROM group_pending WHERE group_id=?", [id]); } catch {}
  try { await execute("DELETE FROM group_invites WHERE group_id=?", [id]); } catch {}
}

// ---------- Приглашения в группу (invite-codes + suggestion queue) ----------
// server.js хранит SHA-256 хеш кода; здесь просто INSERT/SELECT/DELETE хеша.
// UNIQUE KEY на code_hash в group_invites даёт O(log n) lookup при redeem.
export async function createGroupInvite(groupId, creatorLogin, hash, maxUses = null, expires = null) {
  const res = await execute("INSERT INTO group_invites (group_id, creator_login, code_hash, max_uses, expires) VALUES (?,?,?,?,?)",
    [groupId, creatorLogin, hash, maxUses, expires]);
  return res.insertId;
}
export async function getGroupInvites(groupId) {
  const r = await query("SELECT id, creator_login, created_at, max_uses, uses, expires FROM group_invites WHERE group_id=? ORDER BY id DESC", [groupId]);
  return r.map((x) => ({ ...x, max_uses: x.max_uses == null ? null : Number(x.max_uses), uses: Number(x.uses) || 0, expires: x.expires == null ? null : Number(x.expires) }));
}
export async function revokeGroupInvite(invId) {
  const r = await query("SELECT group_id FROM group_invites WHERE id=?", [invId]);
  if (!r.length) return null;
  await execute("DELETE FROM group_invites WHERE id=?", [invId]);
  return r[0].group_id;
}
// Поиск по хешу — использует UNIQUE(code_hash), ровно одна строка. Без хеша функция бесполезна.
export async function getInviteByHash(hash) {
  const r = await query("SELECT id, group_id, creator_login, max_uses, uses, expires FROM group_invites WHERE code_hash=?", [hash]);
  if (!r.length) return null;
  const x = r[0];
  return { ...x, max_uses: x.max_uses == null ? null : Number(x.max_uses), uses: Number(x.uses) || 0, expires: x.expires == null ? null : Number(x.expires) };
}
// Count a redemption; auto-delete the invite once it's exhausted so it stops resolving.
export async function bumpInviteUse(invId) {
  await execute("UPDATE group_invites SET uses = uses + 1 WHERE id=?", [invId]);
  await execute("DELETE FROM group_invites WHERE id=? AND max_uses IS NOT NULL AND uses >= max_uses", [invId]);
}
// Создать заявку на вступление. INSERT IGNORE: повторный вызов (suggest/redeem для того же логина)
// не плодит дубликатов. Возвращает {duplicate: bool}, чтобы вызывающий мог выбрать ответ.
export async function createPendingInvite(groupId, targetLogin, invitedBy) {
  const r = await execute("INSERT IGNORE INTO group_pending (group_id, login, invited_by) VALUES (?,?,?)", [groupId, targetLogin, invitedBy]);
  return { duplicate: r.affectedRows === 0 };
}
// Возвращает pending-заявки с именами/аватарами для UI овнера — ровно то, что нужно в #gsPendingList.
export async function getGroupPending(groupId) {
  return await query(
    `SELECT p.id, p.login, p.invited_by, p.created_at, u.name, u.avatar IS NOT NULL AS has_avatar
     FROM group_pending p JOIN users u ON u.login=p.login WHERE p.group_id=? ORDER BY p.id ASC`,
    [groupId]
  );
}
export async function deletePendingInvite(pid) {
  const r = await query("SELECT group_id, login FROM group_pending WHERE id=?", [pid]);
  if (!r.length) return null;
  await execute("DELETE FROM group_pending WHERE id=?", [pid]);
  return r[0]; // {group_id, login}
}

// ---------- Друзья / блокировки (relations: friend|block|request) ----------
export async function setRelation(login, target, type) { await execute("INSERT IGNORE INTO relations (login, target, type) VALUES (?,?,?)", [login, target, type]); }
export async function removeRelation(login, target, type) { await execute("DELETE FROM relations WHERE login=? AND target=? AND type=?", [login, target, type]); }
export async function getRelationsFull(login) {
  const out = await query("SELECT target, type FROM relations WHERE login=?", [login]);
  const inc = await query("SELECT login AS src FROM relations WHERE target=? AND type='request'", [login]);
  const blockedBy = await query("SELECT login FROM relations WHERE target=? AND type='block'", [login]);
  return {
    friends: out.filter((r) => r.type === "friend").map((r) => r.target),
    blocked: out.filter((r) => r.type === "block").map((r) => r.target),
    sent: out.filter((r) => r.type === "request").map((r) => r.target),
    incoming: inc.map((r) => r.src),
    blockedBy: blockedBy.map((r) => r.login),
  };
}
export async function getFriendLogins(login) {
  const r = await query("SELECT target FROM relations WHERE login=? AND type='friend'", [login]);
  return r.map((x) => x.target);
}
export async function areFriends(a, b) {
  const r = await query("SELECT 1 FROM relations WHERE login=? AND target=? AND type='friend'", [a, b]);
  return r.length > 0;
}
export async function shareGroup(a, b) {
  const r = await query(
    `SELECT 1 FROM group_members m1 JOIN group_members m2 ON m1.group_id=m2.group_id
     WHERE m1.login=? AND m2.login=? LIMIT 1`, [a, b]
  );
  return r.length > 0;
}
export async function isBlockedBy(a, b) { // a заблокирован пользователем b?
  const r = await query("SELECT 1 FROM relations WHERE login=? AND target=? AND type='block'", [b, a]);
  return r.length > 0;
}
export async function sendFriendRequest(from, to) {
  if (await areFriends(from, to)) return "friend";
  // Bots auto-accept friend requests — no pending state, they befriend instantly.
  if (await isBot(to)) { await setRelation(from, to, "friend"); await setRelation(to, from, "friend"); return "friend"; }
  await execute("INSERT IGNORE INTO relations (login, target, type) VALUES (?,?, 'request')", [from, to]);
  return "request";
}
export async function acceptFriend(me, other) { // me принимает заявку от other
  await execute("DELETE FROM relations WHERE login=? AND target=? AND type='request'", [other, me]);
  await execute("DELETE FROM relations WHERE login=? AND target=? AND type='request'", [me, other]);
  await setRelation(me, other, "friend");
  await setRelation(other, me, "friend");
}
export async function declineFriend(me, other) { await execute("DELETE FROM relations WHERE login=? AND target=? AND type='request'", [other, me]); }
// Withdraw a request YOU sent: same table, opposite direction from declineFriend.
export async function cancelFriendRequest(me, other) { await execute("DELETE FROM relations WHERE login=? AND target=? AND type='request'", [me, other]); }
export async function removeFriend(me, other) {
  await execute("DELETE FROM relations WHERE login=? AND target=? AND type='friend'", [me, other]);
  await execute("DELETE FROM relations WHERE login=? AND target=? AND type='friend'", [other, me]);
}
// Do a and b share at least one mutual friend? (used for the "friends of friends" pref)
export async function haveMutualFriend(a, b) {
  const r = await query(
    "SELECT 1 FROM relations ra JOIN relations rb ON ra.target = rb.target WHERE ra.login=? AND ra.type='friend' AND rb.login=? AND rb.type='friend' LIMIT 1",
    [a, b]
  );
  return !!r.length;
}
// Logins that are friends of BOTH a and b (the actual mutual-friend list).
export async function mutualFriends(a, b) {
  const r = await query(
    "SELECT ra.target FROM relations ra JOIN relations rb ON ra.target = rb.target " +
    "WHERE ra.login=? AND ra.type='friend' AND rb.login=? AND rb.type='friend' ORDER BY ra.target",
    [a, b]
  );
  return r.map((x) => x.target);
}
// Groups/channels both people are in (the asker is a member, so nothing private leaks).
export async function mutualGroups(a, b) {
  return await query(
    "SELECT g.id, g.name, g.channel FROM group_members ma JOIN group_members mb ON ma.group_id = mb.group_id " +
    "JOIN chat_groups g ON g.id = ma.group_id WHERE ma.login=? AND mb.login=? ORDER BY g.name LIMIT 50",
    [a, b]
  );
}
// One query → { friendLogin: mutualCount } for every friend of `me`. Counts how many
// of me's friends each of my friends also has as a friend (excluding me/them).
export async function mutualCounts(me) {
  const r = await query(
    "SELECT rb.login AS friend, COUNT(*) AS n " +
    "FROM relations ra " +                                   // ra: me -> my friends (the mutuals)
    "JOIN relations rb ON rb.target = ra.target " +          // rb: someone -> that mutual
    "JOIN relations rme ON rme.login=? AND rme.type='friend' AND rme.target = rb.login " + // rb.login must also be my friend
    "WHERE ra.login=? AND ra.type='friend' AND rb.type='friend' AND rb.login <> ? AND ra.target <> rb.login " +
    "GROUP BY rb.login",
    [me, me, me]
  );
  const out = {}; for (const row of r) out[row.friend] = Number(row.n);
  return out;
}

// ---------- Privacy preferences ----------
export async function getPrefs(login) {
  const r = await query("SELECT pref_friend_req, pref_group_add, pref_group_auto, pref_read_receipts, pref_dm_open FROM users WHERE login=?", [login]);
  const u = r[0] || {};
  return {
    friendReq: u.pref_friend_req || "everyone",
    groupAdd: u.pref_group_add == null ? true : !!u.pref_group_add,
    groupAuto: u.pref_group_auto == null ? true : !!u.pref_group_auto,   // an invitation into a group is accepted by itself
    readReceipts: u.pref_read_receipts == null ? true : !!u.pref_read_receipts,
    dmOpen: !!u.pref_dm_open,
  };
}
// Does `login` accept DMs from non-friends?
export async function dmOpen(login) {
  const r = await query("SELECT pref_dm_open FROM users WHERE login=?", [login]);
  return !!(r[0] && r[0].pref_dm_open);
}
export async function setPrefs(login, patch) {
  const sets = [], vals = [];
  if (patch.friendReq !== undefined) { sets.push("pref_friend_req=?"); vals.push(patch.friendReq); }
  if (patch.groupAuto !== undefined) { sets.push("pref_group_auto=?"); vals.push(patch.groupAuto ? 1 : 0); }
  if (patch.groupAdd !== undefined) { sets.push("pref_group_add=?"); vals.push(patch.groupAdd ? 1 : 0); }
  if (patch.readReceipts !== undefined) { sets.push("pref_read_receipts=?"); vals.push(patch.readReceipts ? 1 : 0); }
  if (patch.dmOpen !== undefined) { sets.push("pref_dm_open=?"); vals.push(patch.dmOpen ? 1 : 0); }
  if (!sets.length) return;
  vals.push(login);
  await execute("UPDATE users SET " + sets.join(", ") + " WHERE login=?", vals);
}

// ---------- Themes (studio + workshop) ----------
const MAX_THEMES_PER_USER = 12;
const MAX_PUBLISHED_PER_USER = 3;
const rowToTheme = (t) => ({ id: t.id, owner: t.owner, name: t.name, tokens: safeJson(t.tokens), published: !!t.published, installs: Number(t.installs) || 0, updated_at: Number(t.updated_at) || 0 });
function safeJson(s) { try { return JSON.parse(s); } catch { return {}; } }

export async function getUserThemes(owner) {
  const r = await query("SELECT * FROM themes WHERE owner=? ORDER BY updated_at DESC", [owner]);
  return r.map(rowToTheme);
}
export async function getTheme(id) { const r = await query("SELECT * FROM themes WHERE id=?", [id]); return r[0] ? rowToTheme(r[0]) : null; }
export async function countUserThemes(owner) { const r = await query("SELECT COUNT(*) n FROM themes WHERE owner=?", [owner]); return Number(r[0].n); }
export async function countPublished(owner) { const r = await query("SELECT COUNT(*) n FROM themes WHERE owner=? AND published=1", [owner]); return Number(r[0].n); }
export async function saveTheme(owner, { id, name, tokens }) {
  const now = Date.now();
  const json = JSON.stringify(tokens || {});
  if (json.length > 60000) return { error: "theme_too_big" };   // cutting it short would save a broken theme
  name = String(name || "Untitled").slice(0, 48);
  if (id) {
    const cur = await getTheme(id);
    if (!cur || cur.owner !== owner) return { error: "not_found" };
    await execute("UPDATE themes SET name=?, tokens=?, updated_at=? WHERE id=? AND owner=?", [name, json, now, id, owner]);
    return { id };
  }
  if (await countUserThemes(owner) >= MAX_THEMES_PER_USER) return { error: "too_many" };
  const res = await execute("INSERT INTO themes (owner, name, tokens, created_at, updated_at) VALUES (?,?,?,?,?)", [owner, name, json, now, now]);
  return { id: res.insertId };
}
export async function deleteTheme(owner, id) { await execute("DELETE FROM themes WHERE id=? AND owner=?", [id, owner]); }
export async function setThemePublished(owner, id, published) {
  await execute("UPDATE themes SET published=?, updated_at=? WHERE id=? AND owner=?", [published ? 1 : 0, Date.now(), id, owner]);
}
export async function listWorkshop(q = "", sort = "popular", limit = 60) {
  const like = "%" + String(q || "").toLowerCase() + "%";
  const order = sort === "new" ? "updated_at DESC" : "installs DESC, updated_at DESC";
  const r = await query(
    "SELECT * FROM themes WHERE published=1 AND (?='%%' OR LOWER(name) LIKE ? OR LOWER(owner) LIKE ?) ORDER BY " + order + " LIMIT ?",
    [like, like, like, Math.min(200, limit | 0 || 60)]
  );
  return r.map(rowToTheme);
}
export async function incThemeInstalls(id) { await execute("UPDATE themes SET installs = installs + 1 WHERE id=?", [id]); }
export const THEME_LIMITS = { max: MAX_THEMES_PER_USER, published: MAX_PUBLISHED_PER_USER };

// ---------- Push preferences ----------
export async function getPushPrefs(login) {
  const r = await query("SELECT push_prefs FROM users WHERE login=?", [login]);
  try { return (r[0] && r[0].push_prefs && JSON.parse(r[0].push_prefs)) || {}; } catch { return {}; }
}
export async function setPushPrefs(login, prefs) { await execute("UPDATE users SET push_prefs=? WHERE login=?", [JSON.stringify(prefs).slice(0, 20000), login]); }

// ---------- Web Push подписки ----------
export async function savePushSub(login, sub) {
  await execute(
    "INSERT INTO push_subs (endpoint, login, sub) VALUES (?,?,?) ON DUPLICATE KEY UPDATE login=VALUES(login), sub=VALUES(sub)",
    [sub.endpoint.slice(0, 512), login, JSON.stringify(sub)]
  );
}
export async function getPushSubs(login) {
  const r = await query("SELECT sub FROM push_subs WHERE login=?", [login]);
  return r.map((x) => { try { return JSON.parse(x.sub); } catch { return null; } }).filter(Boolean);
}
export async function deletePushSub(endpoint) { await execute("DELETE FROM push_subs WHERE endpoint=?", [endpoint.slice(0, 512)]); }

// ---------- FCM device tokens (native Android push) ----------
export async function saveFcmToken(login, token) {
  await execute(
    "INSERT INTO fcm_tokens (token, login, updated_at) VALUES (?,?,?) ON DUPLICATE KEY UPDATE login=VALUES(login), updated_at=VALUES(updated_at)",
    [String(token).slice(0, 255), login, Date.now()]
  );
}
export async function getFcmTokens(login) {
  const r = await query("SELECT token FROM fcm_tokens WHERE login=?", [login]);
  return r.map((x) => x.token);
}
export async function deleteFcmToken(token) { await execute("DELETE FROM fcm_tokens WHERE token=?", [String(token).slice(0, 255)]); }

// ---------- DM список (серверная синхронизация) ----------
export async function getUserDMs(login) {
  const r = await query("SELECT chat_key, target_login, name, ts FROM user_dms WHERE login=? ORDER BY ts DESC", [login]);
  return r.map((x) => ({ key: x.chat_key, type: "dm", login: x.target_login, name: x.name, ts: Number(x.ts), last: "", unread: 0, pinned: false }));
}
export async function saveUserDMs(login, dms) {
  await execute("DELETE FROM user_dms WHERE login=?", [login]);
  if (!dms || !dms.length) return;
  // Dedupe by chat_key — a duplicate key blows up the bulk INSERT (ER_DUP_ENTRY); last write wins.
  const seen = new Map();
  for (const d of dms) if (d && d.key) seen.set(d.key, d);
  const vals = [...seen.values()].map((d) => [login, d.key, d.login, d.name || "", d.ts || 0]);
  if (!vals.length) return;
  // ON DUPLICATE KEY UPDATE also makes this safe against two concurrent saves racing the
  // DELETE→INSERT (which previously crashed the whole server on the collision).
  await execute(
    "INSERT INTO user_dms (login, chat_key, target_login, name, ts) VALUES ? " +
    "ON DUPLICATE KEY UPDATE target_login=VALUES(target_login), name=VALUES(name), ts=VALUES(ts)",
    [vals]
  );
}

// ---------- Закреплённые чаты (серверная синхронизация) ----------
export async function getPinnedChats(login) {
  const r = await query("SELECT chat_key FROM pinned_chats WHERE login=?", [login]);
  return r.map((x) => x.chat_key);
}
export async function savePinnedChats(login, keys) {
  await execute("DELETE FROM pinned_chats WHERE login=?", [login]);
  if (!keys || !keys.length) return;
  const vals = keys.slice(0, 200).map((k) => [login, String(k)]);
  await execute("INSERT INTO pinned_chats (login, chat_key) VALUES ?", [vals]);
}

// ---------- News pages (personal feed + comment threads) ----------
export async function createNewsPost(author, text, media) {
  const r = await execute("INSERT INTO news_posts (author_login, text, media, created_at) VALUES (?,?,?,?)", [author, (text || "").slice(0, 4000), media || null, Date.now()]);
  return r.insertId;
}
export async function getNewsPosts(pageLogin, before, limit = 20) {
  const lim = Math.min(50, Math.max(1, limit | 0));
  const params = [pageLogin];
  let sql = "SELECT p.id, p.author_login, p.text, p.media, p.created_at, u.name FROM news_posts p LEFT JOIN users u ON u.login=p.author_login WHERE p.author_login=?";
  if (before) { sql += " AND p.id < ?"; params.push(before); }
  sql += " ORDER BY p.id DESC LIMIT " + lim;
  return query(sql, params);
}
export async function getNewsPost(id) { const r = await query("SELECT id, author_login, text, media, created_at FROM news_posts WHERE id=?", [id]); return r[0] || null; }
export async function deleteNewsPost(id) { await execute("DELETE FROM news_posts WHERE id=?", [id]); await execute("DELETE FROM news_comments WHERE post_id=?", [id]); }
export async function newsCommentCounts(postIds) {
  if (!postIds || !postIds.length) return {};
  const r = await query("SELECT post_id, COUNT(*) c FROM news_comments WHERE post_id IN (?) GROUP BY post_id", [postIds]);
  const out = {}; for (const row of r) out[row.post_id] = row.c; return out;
}
export async function addNewsComment(postId, author, text) {
  const ts = Date.now();
  const r = await execute("INSERT INTO news_comments (post_id, author_login, text, created_at) VALUES (?,?,?,?)", [postId, author, text.slice(0, 2000), ts]);
  return { id: r.insertId, post_id: postId, author_login: author, text: text.slice(0, 2000), created_at: ts };
}
export async function getNewsComments(postId, limit = 300) {
  return query("SELECT c.id, c.post_id, c.author_login, c.text, c.created_at, u.name FROM news_comments c LEFT JOIN users u ON u.login=c.author_login WHERE c.post_id=? ORDER BY c.id ASC LIMIT " + Math.min(500, limit | 0), [postId]);
}
export async function getNewsComment(id) { const r = await query("SELECT id, post_id, author_login, text, created_at FROM news_comments WHERE id=?", [id]); return r[0] || null; }
export async function deleteNewsComment(id) { await execute("DELETE FROM news_comments WHERE id=?", [id]); }

// ---------- Админка ----------
export async function adminListUsers(q = "", limit = 100) {
  const like = "%" + String(q || "").toLowerCase() + "%";
  const r = await query(
    "SELECT login, name, email, email_verified, banned, last_ip, created_at, report_reason FROM users WHERE (?='%%' OR LOWER(login) LIKE ? OR LOWER(name) LIKE ? OR LOWER(COALESCE(email,'')) LIKE ?) ORDER BY created_at DESC LIMIT ?",
    [like, like, like, like, Math.min(500, limit | 0 || 100)]
  );
  return r.map((u) => ({ ...u, banned: !!u.banned, email_verified: !!u.email_verified, unstable: !!u.report_reason }));
}
export async function adminStats() {
  const one = async (sql) => { const r = await query(sql); return Number(r[0] ? r[0].n : 0); };
  return {
    // is_bot=0 everywhere: a bot is an account, but it is not a user and shouldn't inflate
    // the numbers people read as "how many humans are here".
    users: await one("SELECT COUNT(*) n FROM users WHERE is_bot=0"),
    bots: await one("SELECT COUNT(*) n FROM users WHERE is_bot=1"),
    banned: await one("SELECT COUNT(*) n FROM users WHERE banned=1 AND is_bot=0"),
    verified: await one("SELECT COUNT(*) n FROM users WHERE email_verified=1 AND is_bot=0"),
    messages: await one("SELECT COUNT(*) n FROM messages"),
    groups: await one("SELECT COUNT(*) n FROM chat_groups"),
    sessions: await one("SELECT COUNT(*) n FROM sessions"),
    banned_ips: await one("SELECT COUNT(*) n FROM banned_ips"),
  };
}
export async function setUserBanned(login, banned) {
  await execute("UPDATE users SET banned=? WHERE login=?", [banned ? 1 : 0, login]);
}
export async function setUserName(login, name) {
  await execute("UPDATE users SET name=? WHERE login=?", [String(name).slice(0, 64), login]);
}
export async function setUserLastIp(login, ip) {
  if (!login || !ip) return;
  try { await execute("UPDATE users SET last_ip=? WHERE login=?", [String(ip).slice(0, 45), login]); } catch {}
}
export async function isIpBanned(ip) {
  if (!ip) return false;
  const r = await query("SELECT expires FROM banned_ips WHERE ip=? LIMIT 1", [String(ip).slice(0, 45)]);
  if (!r.length) return false;
  const exp = r[0].expires == null ? null : Number(r[0].expires);
  if (exp != null && exp < Date.now()) { await unbanIp(ip).catch(() => {}); return false; } // expired → clear
  return true;
}
export async function banIp(ip, reason = null, expires = null) {
  if (!ip) return;
  await execute("INSERT INTO banned_ips (ip, reason, expires) VALUES (?,?,?) ON DUPLICATE KEY UPDATE reason=VALUES(reason), expires=VALUES(expires)", [String(ip).slice(0, 45), reason, expires]);
}
export async function unbanIp(ip) { await execute("DELETE FROM banned_ips WHERE ip=?", [String(ip).slice(0, 45)]); }
export async function listBannedIps() {
  const r = await query("SELECT ip, reason, created_at, expires FROM banned_ips ORDER BY created_at DESC LIMIT 500");
  return r.map((x) => ({ ...x, expires: x.expires == null ? null : Number(x.expires) }));
}

// ---------- Репорты (модерация) ----------
export async function createReport(rep) {
  const r = await execute(
    "INSERT INTO reports (reporter, target, room, message_id, msg_preview, reason, description, status, created_at) VALUES (?,?,?,?,?,?,?, 'pending', ?)",
    [rep.reporter, rep.target, rep.room || null, rep.message_id || null, (rep.msg_preview || "").slice(0, 400), rep.reason, (rep.description || "").slice(0, 1000), Date.now()]
  );
  return r.insertId;
}
export async function listReports({ filter = "pending", q = "", sort = "new", limit = 300 } = {}) {
  const where = [];
  const params = [];
  if (filter === "pending") where.push("status='pending'");
  else if (filter === "false") where.push("status='false'");
  else if (filter === "actioned") where.push("status='actioned'");
  if (q) { const like = "%" + String(q).toLowerCase() + "%"; where.push("(LOWER(target) LIKE ? OR LOWER(reporter) LIKE ? OR LOWER(reason) LIKE ? OR LOWER(COALESCE(description,'')) LIKE ?)"); params.push(like, like, like, like); }
  const sql = "SELECT * FROM reports" + (where.length ? " WHERE " + where.join(" AND ") : "")
    + " ORDER BY created_at " + (sort === "old" ? "ASC" : "DESC") + " LIMIT " + (Math.min(500, limit | 0 || 300));
  const r = await query(sql, params);
  return r.map((x) => ({ ...x, created_at: Number(x.created_at), resolved_at: x.resolved_at == null ? null : Number(x.resolved_at), ban_until: x.ban_until == null ? null : Number(x.ban_until) }));
}
export async function getReport(id) { const r = await query("SELECT * FROM reports WHERE id=?", [id]); return r[0] || null; }

// The media on the reported message, for the admin queue. Text reports carry a
// preview already; images and voice notes were invisible without this.
// Attachments live on disk as /uploads/<hash> and that path is public and
// content-addressed, so it can go straight into the list. Legacy rows still hold
// base64 inline — those would be megabytes each, so they are flagged and fetched
// one at a time through reportMedia() instead.
export async function reportMediaSummary(ids) {
  if (!ids.length) return new Map();
  const rows = await query(
    "SELECT id, type, media_name, media_size, " +
    "CASE WHEN media LIKE '/uploads/%' THEN media ELSE NULL END AS media, " +
    "(media IS NOT NULL AND media NOT LIKE '/uploads/%') AS inline_media " +
    "FROM messages WHERE id IN (" + ids.map(() => "?").join(",") + ")",
    ids
  );
  const out = new Map();
  for (const r of rows) {
    out.set(Number(r.id), {
      msgType: r.type,
      msgMedia: r.media || null,
      msgMediaName: r.media_name || null,
      msgMediaSize: r.media_size == null ? null : Number(r.media_size),
      msgMediaInline: !!Number(r.inline_media),
    });
  }
  return out;
}
// Full media for one message — used for the legacy inline case, on demand.
export async function reportMedia(messageId) {
  const r = await query("SELECT type, media, media_name FROM messages WHERE id=?", [messageId]);
  return r[0] || null;
}

// ---------- Admin warnings ----------
export async function addWarning({ login, text, by, reportId = null }) {
  const r = await execute(
    "INSERT INTO warnings (login, text, issued_by, report_id, created_at) VALUES (?,?,?,?,?)",
    [login, String(text).slice(0, 2000), by, reportId, Date.now()]
  );
  return r.insertId;
}
export async function pendingWarnings(login) {
  return (await query(
    "SELECT id, text, issued_by AS `by`, created_at AS createdAt FROM warnings WHERE login=? AND ack_at IS NULL ORDER BY created_at ASC",
    [login]
  )).map((w) => ({ ...w, id: Number(w.id), createdAt: Number(w.createdAt) }));
}
export async function ackWarning(login, id) {
  const r = await execute("UPDATE warnings SET ack_at=? WHERE id=? AND login=? AND ack_at IS NULL", [Date.now(), Number(id) || 0, login]);
  return r.affectedRows > 0;
}
export async function warningsFor(login, limit = 50) {
  return (await query(
    "SELECT id, text, issued_by AS `by`, created_at AS createdAt, ack_at AS ackAt FROM warnings WHERE login=? ORDER BY created_at DESC LIMIT ?",
    [login, Math.min(200, limit | 0 || 50)]
  )).map((w) => ({ ...w, id: Number(w.id), createdAt: Number(w.createdAt), ackAt: w.ackAt == null ? null : Number(w.ackAt) }));
}
export async function resolveReport(id, { status, resolution, ban_until, by }) {
  await execute("UPDATE reports SET status=?, resolution=?, ban_until=?, resolved_by=?, resolved_at=? WHERE id=?",
    [status, resolution || null, ban_until || null, by || null, Date.now(), id]);
}
export async function countPendingReports() { const r = await query("SELECT COUNT(*) n FROM reports WHERE status='pending'"); return Number(r[0].n); }

// Apply / clear the "unstable" moderation mark on a user.
export async function setUserReportBan(login, { until, reason, durationMs }) {
  await execute("UPDATE users SET report_ban_until=?, report_reason=?, report_ban_ms=? WHERE login=?",
    [until || null, reason || null, durationMs == null ? null : durationMs, login]);
}
export async function clearUserReport(login) {
  await execute("UPDATE users SET report_ban_until=NULL, report_reason=NULL, report_ban_ms=NULL WHERE login=?", [login]);
}
export async function setStreamProtect(login, on) {
  await execute("UPDATE users SET stream_protect=? WHERE login=?", [on ? 1 : 0, login]);
}
export async function setEmailWithStamp(login, email) {
  await execute("UPDATE users SET email=?, email_verified=0, email_changed_at=? WHERE login=?", [email, Date.now(), login]);
}

// ---------- Курсоры доставки / просмотра (per-user, per-room) ----------
// Возвращает {login: {delivered, seen}} для всех членов комнаты (или [] если пусто).
export async function getRoomWatermarks(room) {
  const r = await query("SELECT login, delivered_max AS delivered, seen_max AS seen FROM watermarks WHERE room=?", [room]);
  const out = {};
  for (const row of r) out[row.login] = { delivered: Number(row.delivered), seen: Number(row.seen) };
  return out;
}
// Идемпотентное обновление (GREATEST). «delivered» или «seen» могут быть null, тогда не трогаем.
export async function bumpWatermarks(room, logins, { delivered, seen } = {}) {
  if (!logins.length) return;
  const placeholders = logins.map(() => "(?,?,?,?)").join(",");
  const params = [];
  for (const l of logins) {
    const d = delivered != null ? Number(delivered) : 0;
    const s = seen != null ? Number(seen) : 0;
    params.push(room, l, d, s);
  }
  // GREATEST(x, VALUES(x)) — берём максимум из существующего и нового, идемпотентно.
  await execute(
    `INSERT INTO watermarks (room, login, delivered_max, seen_max) VALUES ${placeholders}
     ON DUPLICATE KEY UPDATE
       delivered_max = GREATEST(delivered_max, VALUES(delivered_max)),
       seen_max      = GREATEST(seen_max,      VALUES(seen_max))`,
    params
  );
}

// ---------- TOTP two-factor ----------
export async function setTotpSecret(login, secret) { await execute("UPDATE users SET totp_secret=?, totp_enabled=0 WHERE login=?", [secret, login]); }
export async function enableTotp(login) { await execute("UPDATE users SET totp_enabled=1 WHERE login=?", [login]); }
export async function disableTotp(login) { await execute("UPDATE users SET totp_secret=NULL, totp_enabled=0 WHERE login=?", [login]); }
export async function getTotp(login) {
  const r = await query("SELECT totp_secret AS secret, totp_enabled AS enabled FROM users WHERE login=?", [login]);
  return r[0] ? { secret: r[0].secret, enabled: !!r[0].enabled } : null;
}

// ---------- Public directory (opt-in channels + bots) ----------
export async function setGroupPublic(id, isPublic, about) {
  await execute("UPDATE chat_groups SET is_public=?, about=? WHERE id=?", [isPublic ? 1 : 0, (about || "").slice(0, 190) || null, id]);
}
export async function setBotPublic(login, owner, isPublic) {
  const r = await execute("UPDATE users SET bot_public=? WHERE login=? AND bot_owner=? AND is_bot=1", [isPublic ? 1 : 0, login, owner]);
  return r.affectedRows > 0;
}
export async function listPublicGroups(limit = 60) {
  const lim = Math.max(1, Math.min(200, parseInt(limit, 10) || 60));
  return await query(
    `SELECT g.id, g.name, g.owner, g.about, g.channel, g.nsfw, (g.banner IS NOT NULL) AS has_banner,
            UNIX_TIMESTAMP(g.created_at) * 1000 AS created,
            (SELECT COUNT(*) FROM group_members m WHERE m.group_id=g.id) AS members,
            (SELECT x.ts FROM messages x WHERE x.room=CONCAT('@grp:', g.id) ORDER BY x.id DESC LIMIT 1) AS last_ts
     FROM chat_groups g WHERE g.is_public=1 ORDER BY members DESC, g.id DESC LIMIT ${lim}`
  );
}
export async function listPublicBots(limit = 60) {
  const lim = Math.max(1, Math.min(200, parseInt(limit, 10) || 60));
  return await query(
    `SELECT login, name, description, bot_miniapp AS miniapp, (banner IS NOT NULL) AS has_banner FROM users
     WHERE is_bot=1 AND bot_public=1 AND banned=0 ORDER BY login ASC LIMIT ${lim}`
  );
}

// ---------- Scheduled posts ----------
export async function createScheduled(room, fromLogin, name, text, due) {
  const r = await execute(
    "INSERT INTO scheduled_posts (room, from_login, name, text, due, created_at) VALUES (?,?,?,?,?,?)",
    [room, fromLogin, name, String(text).slice(0, 4000), due, Date.now()]
  );
  return r.insertId;
}
export async function listScheduled(room) {
  return await query("SELECT id, from_login AS fromLogin, text, due FROM scheduled_posts WHERE room=? AND sent=0 ORDER BY due ASC", [room]);
}
export async function dueScheduled(now, limit = 20) {
  const lim = Math.max(1, Math.min(100, parseInt(limit, 10) || 20));
  return await query(
    `SELECT id, room, from_login AS fromLogin, name, text FROM scheduled_posts
     WHERE sent=0 AND due<=? ORDER BY due ASC LIMIT ${lim}`, [now]
  );
}
export async function markScheduledSent(id) { await execute("UPDATE scheduled_posts SET sent=1 WHERE id=?", [id]); }
export async function deleteScheduled(id, login) {
  const r = await execute("DELETE FROM scheduled_posts WHERE id=? AND from_login=? AND sent=0", [id, login]);
  return r.affectedRows > 0;
}

// ---------- Data export ----------
// Everything the account owns, in one pass. Media is intentionally exported as the stored
// value (a /uploads URL for anything recent) instead of re-inlining megabytes of base64.
export async function exportAccount(login) {
  const [user] = await query(
    "SELECT login, name, email, description, activity, status, born, created_at FROM users WHERE login=?", [login]
  );
  const groups = await query(
    `SELECT g.id, g.name, g.owner, g.channel FROM chat_groups g
     JOIN group_members m ON m.group_id=g.id WHERE m.login=?`, [login]
  );
  const devices = await query("SELECT ua AS browser, ip, last_seen AS lastSeen, UNIX_TIMESTAMP(created_at)*1000 AS signedInAt FROM sessions WHERE login=?", [login]);
  const feedback = await query("SELECT kind, text, status, reply, created_at AS at FROM feedback WHERE login=?", [login]);
  const reports = await query("SELECT target, reason, description, msg_preview AS message, status, created_at AS at FROM reports WHERE reporter=?", [login]);
  const warnings = await query("SELECT text, created_at AS at FROM warnings WHERE login=?", [login]);
  const contacts = await query("SELECT login, target, type FROM relations WHERE login=? OR (target=? AND type<>'block')", [login, login]);
  const messages = await query(
    `SELECT id, room, from_login AS fromLogin, name, ts, type, text, media_name AS mediaName,
            CASE WHEN media LIKE 'data:%' THEN '[inline media omitted]' ELSE media END AS media
     FROM messages WHERE from_login=? OR hook_by=? ORDER BY id ASC LIMIT 20000`, [login, login]
  );
  const servers = await query("SELECT s.id, s.name, s.owner, m.joined_at AS joinedAt FROM sv_servers s JOIN sv_members m ON m.server_id=s.id WHERE m.login=?", [login]);
  const plugins = await query("SELECT p.id, v.v, v.name, v.about, v.status, v.note, v.files AS code, v.created_at AS at FROM plugin_versions v JOIN plugins p ON p.id=v.plugin_id WHERE p.owner=? AND v.status<>'old'", [login]);
  return { exportedAt: Date.now(), user, devices, groups, servers, plugins, contacts, feedback, reports, warnings, messages };
}


// ---------- Deleting an account ----------
const loginHash = (login) => createHash("sha256").update("dialog-gone:" + login).digest("hex");
export async function isGoneLogin(login) { return (await query("SELECT 1 FROM gone_logins WHERE h=?", [loginHash(login)])).length > 0; }

// Removes a person and their bots for good, all or nothing. What goes and what stays is promised in
// public/privacy.html ("Deleting your account"): a new table with a login in it belongs here too.
//   Direct chats: gone for both people, as "delete chat" does. Groups: only their messages go.
//   Groups they own: pass to another person, or go when nobody else is in them.
//   Servers they own: pass to the member with the highest role (then the longest there), or go. What a webhook bot said stays, without who typed it.
//   Stays: reports against them, and a hash of the username so that nobody can take it.
// Returns what the caller has to clean up outside the database.
export async function eraseAccount(login) {
  const c = await pool.getConnection();
  const q = async (sql, params) => (await c.query(sql, params))[0];
  const out = { tokens: [], groups: [], goneGroups: [], servers: [], goneServers: [], partners: [], rooms: [], media: [], bots: [] };
  try {
    await c.beginTransaction();
    if (!(await q("SELECT login FROM users WHERE login=? AND is_bot=0 FOR UPDATE", [login])).length) { await c.rollback(); return null; }
    out.bots = (await q("SELECT login FROM users WHERE is_bot=1 AND bot_owner=?", [login])).map((r) => r.login);
    const all = [login, ...out.bots], media = new Set(), rooms = new Set();
    out.tokens = (await q("SELECT token FROM sessions WHERE login IN (?)", [all])).map((r) => r.token);
    const wipe = async (where, params) => {
      for (const r of await q(`SELECT DISTINCT room FROM messages WHERE ${where}`, params)) rooms.add(r.room);
      for (const r of await q(`SELECT DISTINCT media FROM messages WHERE ${where} AND media LIKE '/uploads/%'`, params)) media.add(r.media);
      await q(`DELETE x FROM share_msgs x JOIN messages ON messages.id = x.msg WHERE ${where}`, params);
      for (const t of ["msg_favs", "msg_hidden"]) await q(`DELETE x FROM ${t} x JOIN messages ON messages.id = x.message_id WHERE ${where}`, params);
      await q(`DELETE FROM messages WHERE ${where}`, params);
    };
    // Groups first: who is left decides whether one goes or passes on.
    const mine = await q("SELECT DISTINCT g.id, g.owner FROM chat_groups g LEFT JOIN group_members m ON m.group_id=g.id WHERE g.owner=? OR m.login IN (?)", [login, all]);
    await q("DELETE FROM group_members WHERE login IN (?)", [all]);
    for (const g of mine) {
      const left = await q("SELECT u.login, u.is_bot FROM group_members m JOIN users u ON u.login=m.login WHERE m.group_id=? ORDER BY u.is_bot, u.name", [g.id]);
      if (!left.some((u) => !u.is_bot)) {
        await wipe("messages.room=?", ["@grp:" + g.id]);
        for (const t of ["group_members", "group_pending", "group_invites", "group_add_requests"]) await q(`DELETE FROM ${t} WHERE group_id=?`, [g.id]);
        for (const t of ["watermarks", "notifications", "scheduled_posts"]) await q(`DELETE FROM ${t} WHERE room=?`, ["@grp:" + g.id]);
        await q("DELETE FROM pinned_chats WHERE chat_key=?", ["@grp:" + g.id]);
        await q("DELETE FROM chat_groups WHERE id=?", [g.id]);
        out.goneGroups.push({ id: g.id, members: left.map((u) => u.login) });
      } else {
        if (g.owner === login) await q("UPDATE chat_groups SET owner=? WHERE id=?", [left[0].login, g.id]);
        out.groups.push({ id: g.id, members: left.map((u) => u.login) });
      }
    }
    const srv = await q("SELECT DISTINCT s.id, s.owner FROM sv_servers s LEFT JOIN sv_members m ON m.server_id=s.id WHERE s.owner=? OR m.login=?", [login, login]);
    if (out.bots.length) for (const r of await q("SELECT DISTINCT server_id AS id FROM sv_members WHERE login IN (?)", [out.bots])) out.servers.push(r.id);   // their bots leave the servers they were in
    for (const t of ["sv_members", "sv_member_roles", "sv_bans"]) await q(`DELETE FROM ${t} WHERE login IN (?)`, [all]);
    await q("UPDATE sv_bans SET by_login=NULL WHERE by_login=?", [login]);
    await q("UPDATE sv_hooks SET creator=NULL WHERE creator=?", [login]);
    await q("UPDATE sv_channels SET owner='' WHERE owner=?", [login]);
    await q("UPDATE messages SET hook_by=NULL WHERE hook_by=?", [login]);
    await q("DELETE FROM sv_invites WHERE creator=?", [login]); await q("DELETE FROM sv_asks WHERE login IN (?) OR by_login=?", [all, login]);
    for (const s of srv) {
      const left = (await q(`SELECT m.login FROM sv_members m LEFT JOIN sv_member_roles x ON x.server_id=m.server_id AND x.login=m.login LEFT JOIN sv_roles r ON r.id=x.role_id JOIN users u ON u.login=m.login
        WHERE m.server_id=? AND u.is_bot=0 GROUP BY m.login, m.joined_at ORDER BY COALESCE(MAX(r.pos), 0) DESC, m.joined_at`, [s.id])).map((x) => x.login);
      if (left.length) { if (s.owner === login) await q("UPDATE sv_servers SET owner=? WHERE id=?", [left[0], s.id]); out.servers.push(s.id); continue; }
      for (const c of await q("SELECT id FROM sv_channels WHERE server_id=?", [s.id])) {
        const room = `@ch:${s.id}.${c.id}`; await wipe("messages.room=?", [room]);
        for (const t of ["watermarks", "notifications", "scheduled_posts"]) await q(`DELETE FROM ${t} WHERE room=?`, [room]);
      }
      for (const t of SERVER_PARTS) await q(`DELETE FROM ${t} WHERE server_id=?`, [s.id]);
      await q("DELETE FROM sv_servers WHERE id=?", [s.id]); out.goneServers.push(s.id);
    }
    for (const l of all) {
      const e = l.replace(/_/g, "\\_"), dm = [`@dm:${e}~%`, `@dm:%~${e}`];
      const inDm = (col) => `(${col} LIKE ? OR ${col} LIKE ?)`;
      for (const r of await q(`SELECT DISTINCT login FROM user_dms WHERE target_login=? UNION SELECT DISTINCT target_login FROM user_dms WHERE login=? UNION SELECT login FROM relations WHERE target=? UNION SELECT target FROM relations WHERE login=?`, [l, l, l, l])) out.partners.push(r.login);
      await wipe("messages.from_login=?", [l]);
      await wipe(inDm("messages.room"), dm);
      await q("UPDATE messages SET fwd_from=NULL, fwd_name='Deleted account' WHERE fwd_from=?", [l]);
      for (const m of await q("SELECT id, room, reactions FROM messages WHERE LOCATE(?, reactions)", [`"${l}"`])) {
        let map; try { map = JSON.parse(m.reactions); } catch { continue; }
        for (const k of Object.keys(map)) { map[k] = [].concat(map[k]).filter((x) => x !== l); if (!map[k].length) delete map[k]; }
        await q("UPDATE messages SET reactions=? WHERE id=?", [JSON.stringify(map), m.id]); rooms.add(m.room);
      }
      for (const [t, col] of [["user_dms", "chat_key"], ["pinned_chats", "chat_key"], ["watermarks", "room"], ["dm_settings", "room"], ["notifications", "room"], ["scheduled_posts", "room"]])
        await q(`DELETE FROM ${t} WHERE login_col=? OR ${inDm(col)}`.replace("login_col", t === "scheduled_posts" ? "from_login" : "login"), [l, ...dm]);
      await q("DELETE FROM user_dms WHERE target_login=?", [l]);
      await q("DELETE FROM notifications WHERE actor=?", [l]);
      for (const t of ["sessions", "email_tokens", "push_subs", "fcm_tokens", "e2e_devices", "user_awards", "award_show", "msg_favs", "msg_hidden", "once_seen", "sticker_favs", "warnings"]) await q(`DELETE FROM ${t} WHERE login=?`, [l]);
      for (const t of ["relations", "presence_hidden"]) await q(`DELETE FROM ${t} WHERE login=? OR target=?`, [l, l]);
      await q("DELETE FROM group_pending WHERE login=? OR invited_by=?", [l, l]);
      await q("DELETE FROM group_add_requests WHERE from_login=? OR to_login=?", [l, l]);
      await q("DELETE FROM group_invites WHERE creator_login=?", [l]);
      for (const [t, col] of [["stickers", "owner"], ["feedback", "login"], ["news_posts", "author_login"]]) {
        for (const r of await q(`SELECT media FROM ${t} WHERE ${col}=? AND media LIKE '/uploads/%'`, [l])) media.add(r.media);
        if (t === "news_posts") await q("DELETE c FROM news_comments c JOIN news_posts p ON p.id=c.post_id WHERE p.author_login=?", [l]);
        await q(`DELETE FROM ${t} WHERE ${col}=?`, [l]);
      }
      await q("DELETE FROM news_comments WHERE author_login=?", [l]);
      for (const r of await q("SELECT tokens FROM themes WHERE owner=?", [l])) for (const u of String(r.tokens).match(/\/uploads\/[a-f0-9]{64}\.[a-z0-9]{1,5}/g) || []) media.add(u);
      await q("DELETE FROM themes WHERE owner=?", [l]);
      for (const r of await q("SELECT v.shots FROM plugin_versions v JOIN plugins p ON p.id=v.plugin_id WHERE p.owner=?", [l])) for (const u of JSON.parse(r.shots)) media.add(u);
      await q("DELETE v FROM plugin_versions v JOIN plugins p ON p.id=v.plugin_id WHERE p.owner=?", [l]); await q("DELETE FROM plugins WHERE owner=?", [l]);
      await q("UPDATE plugin_versions SET by_login=NULL WHERE by_login=?", [l]);
      await q("DELETE x FROM share_msgs x JOIN shares s ON s.id=x.share WHERE s.owner=?", [l]);
      await q("DELETE FROM shares WHERE owner=?", [l]);
      await q("DELETE FROM bot_updates WHERE bot_login=?", [l]);
      await q("UPDATE reports SET reporter='-' WHERE reporter=?", [l]);
      await q("INSERT IGNORE INTO gone_logins (h, at) VALUES (?,?)", [loginHash(l), Date.now()]);
    }
    await q("DELETE FROM users WHERE login IN (?)", [all]);
    await c.commit();
    out.partners = [...new Set(out.partners)].filter((l) => !all.includes(l)); out.rooms = [...rooms]; out.media = [...media];
  } catch (e) { try { await c.rollback(); } catch {} throw e; } finally { c.release(); }
  for (const r of out.rooms) await cacheDel("hist:" + r);
  for (const tk of out.tokens) await cacheDel("sess:" + tk);
  mediaFreed(out.media);
  return out;
}

// ---------- Group add requests (invitation → consent) ----------
export async function createGroupAddRequest(groupId, fromLogin, toLogin) {
  await execute("INSERT IGNORE INTO group_add_requests (group_id, from_login, to_login, ts) VALUES (?,?,?,?)",
    [groupId, fromLogin, toLogin, Date.now()]);
  const r = await query("SELECT id FROM group_add_requests WHERE group_id=? AND to_login=?", [groupId, toLogin]);
  return r[0] ? r[0].id : null;
}
export async function listGroupAddRequests(login) {
  return await query(
    `SELECT r.id, r.group_id AS groupId, r.from_login AS fromLogin, r.ts, g.name AS groupName, g.channel
     FROM group_add_requests r JOIN chat_groups g ON g.id = r.group_id
     WHERE r.to_login=? ORDER BY r.ts DESC`, [login]
  );
}
export async function getGroupAddRequest(id, login) {
  const r = await query("SELECT id, group_id AS groupId, from_login AS fromLogin, to_login AS toLogin FROM group_add_requests WHERE id=? AND to_login=?", [id, login]);
  return r[0] || null;
}
export async function deleteGroupAddRequest(id) { await execute("DELETE FROM group_add_requests WHERE id=?", [id]); }
export async function deleteGroupAddRequestsFor(groupId, login) { await execute("DELETE FROM group_add_requests WHERE group_id=? AND to_login=?", [groupId, login]); }

// ---------- Ban reasons ----------
export async function setUserBannedWithReason(login, banned, reason) {
  await execute("UPDATE users SET banned=?, ban_reason=? WHERE login=?", [banned ? 1 : 0, banned ? (reason || null) : null, login]);
}
export async function getBanReason(login) {
  const r = await query("SELECT ban_reason AS reason FROM users WHERE login=?", [login]);
  return r[0] ? r[0].reason : null;
}


// ---------- Rich presence ----------
export async function getRichPresencePref(login) {
  const r = await query("SELECT pref_rich_presence AS on_ FROM users WHERE login=?", [login]);
  return r[0] ? !!r[0].on_ : true;
}
export async function setRichPresencePref(login, on) {
  await execute("UPDATE users SET pref_rich_presence=? WHERE login=?", [on ? 1 : 0, login]);
}
export async function listPresenceHidden(login) {
  const r = await query("SELECT target FROM presence_hidden WHERE login=?", [login]);
  return r.map((x) => x.target);
}
export async function setPresenceHidden(login, target, hidden) {
  if (hidden) await execute("INSERT IGNORE INTO presence_hidden (login, target) VALUES (?,?)", [login, target]);
  else await execute("DELETE FROM presence_hidden WHERE login=? AND target=?", [login, target]);
}




// ============================ Awards ============================
export async function listAwards() {
  return await query("SELECT id, code, name, icon, color, description, auto, tier FROM awards ORDER BY auto DESC, id ASC");
}
export async function getAwardByCode(code) {
  const r = await query("SELECT id, code, name, icon, color, description, auto, tier FROM awards WHERE code=?", [code]);
  return r[0] || null;
}
export async function createAward({ code, name, icon, color, description, auto, tier }) {
  const r = await execute(
    "INSERT INTO awards (code, name, icon, color, description, auto, created_at, tier) VALUES (?,?,?,?,?,?,?,?)",
    [String(code).slice(0, 32), String(name).slice(0, 48), String(icon || "🏅").slice(0, 8),
     String(color || "#00ff5a").slice(0, 9), (description || "").slice(0, 190) || null, auto ? 1 : 0, Date.now(), Number(tier) || 4]
  );
  return r.insertId;
}
export async function deleteAward(id) {
  await execute("DELETE FROM user_awards WHERE award_id=?", [id]);
  await execute("DELETE FROM award_codes WHERE award_id=?", [id]);
  await execute("DELETE FROM awards WHERE id=?", [id]);
}
export async function grantAward(login, awardId, by) {
  const r = await execute("INSERT IGNORE INTO user_awards (login, award_id, granted_at, granted_by) VALUES (?,?,?,?)",
    [login, awardId, Date.now(), by || null]);
  return r.affectedRows > 0;   // false = had it already
}
export async function revokeAward(login, awardId) {
  await execute("DELETE FROM user_awards WHERE login=? AND award_id=?", [login, awardId]);
}
export async function userAwards(login) {
  return await query(
    `SELECT a.id, a.code, a.name, a.icon, a.color, a.description, a.auto, a.tier, ua.granted_at AS grantedAt
     FROM user_awards ua JOIN awards a ON a.id = ua.award_id WHERE ua.login=? ORDER BY ua.granted_at ASC`, [login]
  );
}
export async function hasAward(login, awardId) {
  const r = await query("SELECT 1 FROM user_awards WHERE login=? AND award_id=?", [login, awardId]);
  return r.length > 0;
}
export async function updateAward(id, a) {
  await execute("UPDATE awards SET name=?, icon=?, color=?, description=?, tier=? WHERE id=?", [a.name, a.icon, a.color, a.description || null, a.tier, id]);
}
export async function awardOwners() {
  const r = await query("SELECT award_id AS id, COUNT(*) AS n FROM user_awards GROUP BY award_id");
  return new Map(r.map((x) => [x.id, Number(x.n)]));
}
export async function shownAwards(login) {
  const r = await query("SELECT ids FROM award_show WHERE login=?", [login]);
  return r[0] ? r[0].ids.split(",").map(Number).filter(Boolean) : null;
}
export async function setShownAwards(login, ids) {
  if (!ids) return void (await execute("DELETE FROM award_show WHERE login=?", [login]));
  await execute("INSERT INTO award_show (login, ids) VALUES (?,?) ON DUPLICATE KEY UPDATE ids=VALUES(ids)", [login, ids.join(",")]);
}
// Codes that hand out a medal.
export async function listAwardCodes() {
  const r = await query("SELECT code, award_id AS awardId, uses_left AS `left`, used, expires, created_at AS at FROM award_codes ORDER BY created_at DESC LIMIT 500");
  return r.map((c) => ({ ...c, expires: Number(c.expires), at: Number(c.at) }));
}
export async function addAwardCode({ code, awardId, uses, expires, by }) {
  const r = await execute("INSERT IGNORE INTO award_codes (code, award_id, uses_left, expires, created_by, created_at) VALUES (?,?,?,?,?,?)", [code, awardId, uses, expires, by, Date.now()]);
  return r.affectedRows > 0;
}
export async function dropAwardCode(code) { await execute("DELETE FROM award_codes WHERE code=?", [code]); }
// → { award } | { error }. Taking a use is one UPDATE, so the last one can't be spent twice.
export async function redeemAwardCode(login, code) {
  const now = Date.now(), r = await query("SELECT award_id AS id FROM award_codes WHERE code=? AND uses_left>0 AND (expires=0 OR expires>?)", [code, now]);
  if (!r[0]) return { error: "medal_code" };
  if (!(await grantAward(login, r[0].id, "code"))) return { error: "medal_have" };
  const u = await execute("UPDATE award_codes SET uses_left=uses_left-1, used=used+1 WHERE code=? AND uses_left>0 AND (expires=0 OR expires>?)", [code, now]);
  if (!u.affectedRows) { await revokeAward(login, r[0].id); return { error: "medal_code" }; }
  return { id: r[0].id };
}
// Inputs the automatic rules are judged against.
export async function awardStats(login) {
  const one = async (sql, params) => { const r = await query(sql, params); return Number(r[0] ? r[0].n : 0); };
  const u = await getUser(login);
  return {
    messages: await one("SELECT COUNT(*) n FROM messages WHERE from_login=?", [login]),
    friends: await one("SELECT COUNT(*) n FROM relations WHERE login=? AND type='friend'", [login]),
    groups: await one("SELECT COUNT(*) n FROM group_members WHERE login=?", [login]),
    themesPublished: await one("SELECT COUNT(*) n FROM themes WHERE owner=? AND published=1", [login]),
    bots: await one("SELECT COUNT(*) n FROM users WHERE bot_owner=?", [login]),
    createdAt: u && u.created_at ? new Date(u.created_at).getTime() : Date.now(),
    emailVerified: !!(u && u.email_verified),
  };
}

// ============================ DM settings ============================
export async function getDmSettings(login, room) {
  const r = await query("SELECT auto_clear_ms AS autoClearMs FROM dm_settings WHERE login=? AND room=?", [login, room]);
  return r[0] ? { autoClearMs: Number(r[0].autoClearMs) || 0 } : { autoClearMs: 0 };
}
export async function setDmAutoClear(login, room, ms) {
  await execute(
    "INSERT INTO dm_settings (login, room, auto_clear_ms) VALUES (?,?,?) ON DUPLICATE KEY UPDATE auto_clear_ms=VALUES(auto_clear_ms)",
    [login, room, Math.max(0, Number(ms) || 0)]
  );
}
export async function allDmAutoClear(login) {
  const rows = await query("SELECT room, auto_clear_ms AS autoClearMs FROM dm_settings WHERE login=? AND auto_clear_ms>0", [login]);
  const out = {};
  for (const r of rows) out[r.room] = Number(r.autoClearMs) || 0;
  return out;
}

// ============================ Stickers ============================
// A sticker is just an image the user saved under a name. Sending one is an
// ordinary message with type "sticker"; these tables only power the picker.
const STICKER_CAP = 300;   // per account — keeps one user from filling the disk

export async function stickerCount(login) {
  const r = await query("SELECT COUNT(*) n FROM stickers WHERE owner=?", [login]);
  return Number(r[0]?.n || 0);
}
export async function createSticker(login, name, media, pack = "") {
  if (await stickerCount(login) >= STICKER_CAP) return { error: "sticker_limit", cap: STICKER_CAP };
  const r = await execute(
    "INSERT INTO stickers (owner, name, media, pack, created_at) VALUES (?,?,?,?,?)",
    [login, String(name || "").slice(0, 40) || "sticker", media, String(pack || "").trim().slice(0, 40), Date.now()]
  );
  return { id: r.insertId, name, media, pack, cap: STICKER_CAP };
}
export async function editSticker(login, id, { name, pack }) {
  const r = await execute("UPDATE stickers SET name=COALESCE(?, name), pack=COALESCE(?, pack) WHERE id=? AND owner=?",
    [name === undefined ? null : String(name).trim().slice(0, 40) || "sticker", pack === undefined ? null : String(pack).trim().slice(0, 40), Number(id) || 0, login]);
  return r.affectedRows > 0;
}
// The set a sticker that somebody sent belongs to, null when it is in none.
export async function stickerSet(owner, media) {
  const [s] = await query("SELECT pack FROM stickers WHERE owner=? AND media=? AND pack<>'' ORDER BY id DESC LIMIT 1", [owner, media]);
  if (!s) return null;
  return { pack: s.pack, items: await query("SELECT name, media FROM stickers WHERE owner=? AND pack=? ORDER BY id", [owner, s.pack]) };
}
// Adds a set to my own; what I have already stays as it is. The answer is how many are new.
export async function addStickerSet(login, set) {
  const mine = new Set((await listStickers(login)).map((s) => s.media)), fresh = set.items.filter((x, i, l) => !mine.has(x.media) && l.findIndex((y) => y.media === x.media) === i);
  if (mine.size + fresh.length > STICKER_CAP) return { error: "sticker_limit", cap: STICKER_CAP };
  const at = Date.now();
  // The newest is shown first, so the order of the set is turned round.
  for (const [i, x] of fresh.entries()) await execute("INSERT INTO stickers (owner, name, media, pack, created_at) VALUES (?,?,?,?,?)", [login, x.name, x.media, set.pack, at + fresh.length - i]);
  return { added: fresh.length };
}
export async function listStickers(login) {
  return (await query(
    "SELECT id, name, media, pack, created_at AS createdAt FROM stickers WHERE owner=? ORDER BY created_at DESC, id DESC",
    [login]
  )).map((s) => ({ ...s, id: Number(s.id), createdAt: Number(s.createdAt) }));
}
export async function deleteSticker(login, id) {
  const r = await execute("DELETE FROM stickers WHERE id=? AND owner=?", [Number(id) || 0, login]);
  return r.affectedRows > 0;
}
export async function listFavStickers(login) {
  return (await query(
    "SELECT media, name, created_at AS createdAt FROM sticker_favs WHERE login=? ORDER BY created_at DESC",
    [login]
  )).map((s) => ({ ...s, createdAt: Number(s.createdAt) }));
}
export async function favSticker(login, media, name) {
  await execute(
    "INSERT INTO sticker_favs (login, media, name, created_at) VALUES (?,?,?,?) " +
    "ON DUPLICATE KEY UPDATE name=VALUES(name)",
    [login, media, String(name || "").slice(0, 40) || null, Date.now()]
  );
}
export async function unfavSticker(login, media) {
  const r = await execute("DELETE FROM sticker_favs WHERE login=? AND media=?", [login, media]);
  return r.affectedRows > 0;
}

// ============================ E2E device key directory ============================
// Public keys only. Each user's devices publish their ECDH P-256 SPKI here so a
// sender can wrap a message key to every device. The server learns nothing it
// couldn't already see (which accounts exist); it never holds a private key.
export async function registerE2eDevice(login, deviceId, pubkey) {
  await execute(
    "INSERT INTO e2e_devices (login, device_id, pubkey, created_at) VALUES (?,?,?,?) " +
    "ON DUPLICATE KEY UPDATE pubkey=VALUES(pubkey)",
    [login, String(deviceId).slice(0, 40), String(pubkey).slice(0, 400), Date.now()]
  );
}
export async function e2eDevices(login) {
  return (await query("SELECT device_id AS deviceId, pubkey AS spki FROM e2e_devices WHERE login=?", [login]))
    .map((r) => ({ deviceId: r.deviceId, spki: r.spki }));
}

// ============================ Favourite messages ============================
// Starred messages are private to the user who starred them: the sender is never
// told. Room is denormalised so the per-chat list is one indexed read.
export async function favMessage(login, id, room) {
  await execute(
    "INSERT INTO msg_favs (login, message_id, room, created_at) VALUES (?,?,?,?) " +
    "ON DUPLICATE KEY UPDATE room=VALUES(room)",
    [login, Number(id) || 0, room, Date.now()]
  );
}
export async function unfavMessage(login, id) {
  const r = await execute("DELETE FROM msg_favs WHERE login=? AND message_id=?", [login, Number(id) || 0]);
  return r.affectedRows > 0;
}
// Which of the messages currently on screen are starred, so the context menu can
// offer the right verb without a round trip per message.
export async function favMessageIds(login, room) {
  const r = await query("SELECT message_id FROM msg_favs WHERE login=? AND room=?", [login, room]);
  return r.map((x) => Number(x.message_id));
}
// The list behind the Favourites panel. Joined against messages so a starred
// message that was later deleted simply drops out.
export async function listFavMessages(login, room, limit = 200) {
  const where = room ? "f.login=? AND f.room=?" : "f.login=?";
  const params = room ? [login, room] : [login];
  return (await query(
    "SELECT m.id, m.room, m.from_login AS fromLogin, m.name, m.ts, m.type, m.media_name AS mediaName, " +
    "LEFT(COALESCE(m.text,''), 200) AS text, f.created_at AS favedAt " +
    "FROM msg_favs f JOIN messages m ON m.id = f.message_id AND m.room = f.room " +
    "WHERE " + where + " ORDER BY f.created_at DESC LIMIT " + (Math.min(500, limit | 0 || 200)),
    params
  )).map((m) => ({ ...m, id: Number(m.id), ts: Number(m.ts), favedAt: Number(m.favedAt) }));
}

// ============================ v2: chat list, unread, notifications ============================
// Message types only the server writes. Never accepted from a client, never counted as unread.
export const SYSTEM_TYPES = ["call_started", "call_ended", "call_missed", "join", "leave"];

// Both sides of a DM get the chat in their list as soon as a message exists. It used to be the
// recipient's own client that added it — so a first message to someone offline never showed up.
export async function touchDm(room, a, aName, b, bName, ts) {
  await execute(
    "INSERT INTO user_dms (login, chat_key, target_login, name, ts) VALUES (?,?,?,?,?),(?,?,?,?,?) " +
    "ON DUPLICATE KEY UPDATE name=VALUES(name), ts=GREATEST(ts, VALUES(ts))",
    [a, room, b, bName, ts, b, room, a, aName, ts]
  );
}
export async function hideDm(login, room) { await execute("DELETE FROM user_dms WHERE login=? AND chat_key=?", [login, room]); }

// ---------- files shared from a device ----------
export const addShare = (s) => execute("INSERT INTO shares (id, owner, name, size, mime, piece, hashes, at) VALUES (?,?,?,?,?,?,?,?)", [s.id, s.owner, s.name, s.size, s.mime, s.piece, s.hashes, Date.now()]);
export async function getShare(id) {
  const [r] = await query("SELECT s.id, s.owner, u.name AS ownerName, s.name, s.size, s.mime, s.piece, s.at FROM shares s LEFT JOIN users u ON u.login = s.owner WHERE s.id=?", [id]);
  return r ? { ...r, size: Number(r.size), at: Number(r.at) } : null;
}
export const getShareHashes = async (id) => ((await query("SELECT hashes FROM shares WHERE id=?", [id]))[0] || {}).hashes || Buffer.alloc(0);
export const linkShare = (id, msg) => execute("INSERT IGNORE INTO share_msgs (share, msg) VALUES (?,?)", [id, msg]);
// Where it was sent and hasn't been deleted: those chats' people may have it.
export const shareRooms = async (id) => (await query("SELECT DISTINCT m.room FROM share_msgs x JOIN messages m ON m.id = x.msg WHERE x.share=?", [id])).map((r) => r.room);
export const sharesSince = async (owner, at) => Number((await query("SELECT COUNT(*) AS n FROM shares WHERE owner=? AND at>?", [owner, at]))[0].n);
export async function namesFor(logins) {
  const list = [...new Set(logins)]; if (!list.length) return new Map();
  const r = await query("SELECT login, name, is_bot AS bot FROM users WHERE login IN (?)", [list]);
  return new Map(r.map((u) => [u.login, { name: u.name, bot: !!u.bot }]));
}
export async function groupsOf(login) {
  return await query(
    `SELECT g.id, g.name, g.owner, g.channel, g.nsfw FROM chat_groups g JOIN group_members m ON m.group_id=g.id
     WHERE m.login=? ORDER BY g.id DESC LIMIT 200`, [login]);
}
// { room: n } — messages from other people past your read cursor. Counting stops at 100 a room.
export async function unreadCounts(login, rooms) {
  const out = {}; if (!rooms.length) return out;
  const marks = await query("SELECT room, GREATEST(seen_max, read_max) AS at FROM watermarks WHERE login=? AND room IN (?)", [login, rooms]);
  const at = new Map(marks.map((m) => [m.room, Number(m.at)]));
  const last = new Map((await lastMessageIds(rooms)).map((x) => [x.room, Number(x.id)]));
  const behind = rooms.filter((r) => (last.get(r) || 0) > (at.get(r) || 0));
  await Promise.all(behind.map(async (r) => {
    const n = await query(
      `SELECT COUNT(*) AS n FROM (SELECT 1 FROM messages WHERE room=? AND id>? AND (from_login IS NULL OR from_login<>?)
       AND type NOT IN (?)${NOT_HIDDEN("messages.id")} LIMIT 100) x`, [r, at.get(r) || 0, login, SYSTEM_TYPES, login]);
    if (Number(n[0].n)) out[r] = Number(n[0].n);
  }));
  return out;
}
// Moves the private read cursor, never past the room's newest message. Returns where it landed.
export async function markRead(room, login, id) {
  const last = await lastMessageIds([room]);
  const to = Math.min(Number(id) || 0, last[0] ? Number(last[0].id) : 0);
  if (to <= 0) return 0;
  await execute("INSERT INTO watermarks (room, login, read_max) VALUES (?,?,?) ON DUPLICATE KEY UPDATE read_max=GREATEST(read_max, VALUES(read_max))", [room, login, to]);
  return to;
}
export async function getMessage(id) {
  const rows = await query(`SELECT m.room, ${MSG_COLS} ${MSG_FROM} WHERE m.id=?`, [Number(id) || 0]);
  return rows[0] ? hydrateRow(rows[0]) : null;
}

const notifRow = (n) => ({ ...n, id: Number(n.id), at: Number(n.at), read: !!n.readAt, readAt: undefined });
const NOTIF_COLS = "id, kind, actor, room, message_id AS messageId, title, body, link, created_at AS at, read_at AS readAt";
// read: stored as already read (the person turned Alerts off; pushes still link to the row)
export async function addNotification(login, n, read = false) {
  const at = Date.now();
  const r = await execute(
    "INSERT INTO notifications (login, kind, actor, room, message_id, title, body, link, created_at, read_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
    [login, n.kind, n.actor || null, n.room || null, n.messageId || null, String(n.title).slice(0, 80), String(n.body || "").slice(0, 200), n.link, at, read ? at : null]);
  return { id: r.insertId, kind: n.kind, actor: n.actor || null, room: n.room || null, messageId: n.messageId || null,
    title: String(n.title).slice(0, 80), body: String(n.body || "").slice(0, 200), link: n.link, at, read };
}
export async function listNotifications(login, before = 0, limit = 40) {
  return (await query(`SELECT ${NOTIF_COLS} FROM notifications WHERE login=? ${before ? "AND id<?" : ""} ORDER BY id DESC LIMIT ?`,
    before ? [login, before, limit] : [login, limit])).map(notifRow);
}
export async function getNotification(login, id) {
  const r = await query(`SELECT ${NOTIF_COLS} FROM notifications WHERE login=? AND id=?`, [login, Number(id) || 0]);
  return r[0] ? notifRow(r[0]) : null;
}
export async function unreadNotifications(login) {
  const r = await query("SELECT COUNT(*) AS n FROM notifications WHERE login=? AND read_at IS NULL", [login]);
  return Number(r[0].n);
}
// what: { id } one · { room, upTo } everything about a chat you just read · { kind, actor } · {} all
export async function readNotifications(login, what = {}) {
  const w = ["login=?", "read_at IS NULL"], p = [Date.now(), login];
  if (what.id) { w.push("id=?"); p.push(Number(what.id) || 0); }
  if (what.room) { w.push("room=?"); p.push(what.room); }
  if (what.upTo) { w.push("(message_id IS NULL OR message_id<=?)"); p.push(what.upTo); }
  if (what.kind) { w.push("kind=?"); p.push(what.kind); }
  if (what.actor) { w.push("actor=?"); p.push(what.actor); }
  return (await execute("UPDATE notifications SET read_at=? WHERE " + w.join(" AND "), p)).affectedRows;
}
// id: one of yours, 0: all of yours
export async function deleteNotifications(login, id = 0) {
  return (await execute("DELETE FROM notifications WHERE login=?" + (id ? " AND id=?" : ""), id ? [login, id] : [login])).affectedRows;
}
export async function pruneNotifications() {
  await execute("DELETE FROM notifications WHERE created_at < ?", [Date.now() - 60 * 86400000]);
}

// ---------- feedback ----------
const FB_COLS = "f.id, f.login, f.kind, f.text, f.media, f.client, f.status, f.reply, f.handled_by AS handledBy, f.created_at AS at, f.updated_at AS updatedAt";
const fbRow = (r) => ({ ...r, id: Number(r.id), at: Number(r.at), updatedAt: Number(r.updatedAt) });
export async function addFeedback({ login, kind, text, media, client }) {
  const at = Date.now();
  return (await execute("INSERT INTO feedback (login, kind, text, media, client, created_at, updated_at) VALUES (?,?,?,?,?,?,?)", [login, kind, text, media || null, client || "", at, at])).insertId;
}
export async function feedbackSince(login, since) { return Number((await query("SELECT COUNT(*) n FROM feedback WHERE login=? AND created_at>?", [login, since]))[0].n); }
export async function feedbackOf(login) { return (await query("SELECT id, kind, text, status, reply, created_at AS at FROM feedback WHERE login=? ORDER BY id DESC LIMIT 20", [login])).map((r) => ({ ...r, id: Number(r.id), at: Number(r.at) })); }
export async function getFeedback(id) { const r = await query(`SELECT ${FB_COLS} FROM feedback f WHERE f.id=?`, [Number(id) || 0]); return r[0] ? fbRow(r[0]) : null; }
export async function setFeedback(id, { status, reply, by }) { await execute("UPDATE feedback SET status=?, reply=?, handled_by=?, updated_at=? WHERE id=?", [status, reply || null, by, Date.now(), id]); }

// ---------- admin panel: lists with filters, search and paging done by the database ----------
const likeOf = (q) => "%" + String(q).toLowerCase().replace(/[\\%_]/g, "\\$&") + "%";
const countsBy = async (table) => Object.fromEntries((await query(`SELECT status, COUNT(*) n FROM ${table} GROUP BY status`)).map((r) => [r.status, Number(r.n)]));
export async function adminFeedback({ status, kind, q, sort, offset = 0, limit = 40 }) {
  const where = [], args = [];
  if (status) { where.push("f.status=?"); args.push(status); }
  if (kind) { where.push("f.kind=?"); args.push(kind); }
  if (q) { const l = likeOf(q); where.push("(LOWER(f.text) LIKE ? OR f.login LIKE ? OR LOWER(u.name) LIKE ? OR CAST(f.id AS CHAR)=?)"); args.push(l, l, l, q); }
  const items = (await query(`SELECT ${FB_COLS}, u.name FROM feedback f LEFT JOIN users u ON u.login=f.login ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY f.id ${sort === "old" ? "ASC" : "DESC"} LIMIT ? OFFSET ?`, [...args, limit + 1, offset])).map(fbRow);
  return { items: items.slice(0, limit), more: items.length > limit, counts: await countsBy("feedback") };
}
export async function adminReports({ status, reason, q, sort, offset = 0, limit = 40 }) {
  const where = [], args = [];
  if (status) { where.push("r.status=?"); args.push(status); }
  if (reason) { where.push("r.reason=?"); args.push(reason); }
  if (q) { const l = likeOf(q); where.push("(r.target LIKE ? OR r.reporter LIKE ? OR LOWER(t.name) LIKE ? OR LOWER(COALESCE(r.description,'')) LIKE ? OR LOWER(COALESCE(r.msg_preview,'')) LIKE ? OR CAST(r.id AS CHAR)=?)"); args.push(l, l, l, l, l, q); }
  const items = (await query(
    `SELECT r.*, t.name AS targetName, t.banned AS targetBanned, p.name AS reporterName, (SELECT COUNT(*) FROM reports x WHERE x.target=r.target) AS total
     FROM reports r LEFT JOIN users t ON t.login=r.target LEFT JOIN users p ON p.login=r.reporter ${where.length ? "WHERE " + where.join(" AND ") : ""}
     ORDER BY ${sort === "most" ? "total DESC, r.id DESC" : sort === "old" ? "r.id ASC" : "r.id DESC"} LIMIT ? OFFSET ?`, [...args, limit + 1, offset]))
    .map((r) => ({ id: Number(r.id), reporter: r.reporter, reporterName: r.reporterName, target: r.target, targetName: r.targetName, targetBanned: !!r.targetBanned, total: Number(r.total), room: r.room, messageId: Number(r.message_id) || 0, preview: r.msg_preview || "",
      reason: r.reason, text: r.description || "", status: r.status, resolution: r.resolution, by: r.resolved_by, at: Number(r.created_at), resolvedAt: Number(r.resolved_at) || 0, banUntil: Number(r.ban_until) || 0 }));
  const reasons = Object.fromEntries((await query("SELECT reason, COUNT(*) n FROM reports WHERE status='pending' GROUP BY reason")).map((r) => [r.reason, Number(r.n)]));
  return { items: items.slice(0, limit), more: items.length > limit, counts: await countsBy("reports"), reasons };
}
export async function adminUsers({ filter, q, online = [], admins = [], offset = 0, limit = 50 }) {
  const where = ["u.is_bot=?"], args = [filter === "bots" ? 1 : 0];
  if (filter === "banned") where.push("u.banned=1");
  if (filter === "unstable") where.push("u.report_reason IS NOT NULL");
  if (filter === "unverified") where.push("u.email_verified=0");
  if (filter === "online" || filter === "admins") { const l = filter === "online" ? online : admins; if (!l.length) return { items: [], more: false }; where.push("u.login IN (?)"); args.push(l); }
  if (q) { const l = likeOf(q); where.push("(u.login LIKE ? OR LOWER(u.name) LIKE ? OR LOWER(COALESCE(u.email,'')) LIKE ? OR u.last_ip LIKE ?)"); args.push(l, l, l, l); }
  const items = (await query(
    `SELECT u.login, u.name, u.email, u.email_verified, u.banned, u.last_ip, u.report_reason, UNIX_TIMESTAMP(u.created_at) AS since,
       (SELECT MAX(last_seen) FROM sessions s WHERE s.login=u.login) AS seen, (SELECT COUNT(*) FROM reports r WHERE r.target=u.login) AS reports
     FROM users u WHERE ${where.join(" AND ")} ORDER BY ${q ? "(u.login=?) DESC, " : ""}u.created_at DESC LIMIT ? OFFSET ?`, [...args, ...(q ? [q] : []), limit + 1, offset]))
    .map((u) => ({ login: u.login, name: u.name, email: u.email || "", verified: !!u.email_verified, banned: !!u.banned, ip: u.last_ip || "", unstable: u.report_reason || "", since: Number(u.since) * 1000, seen: Number(u.seen) || 0, reports: Number(u.reports) }));
  return { items: items.slice(0, limit), more: items.length > limit };
}
// Per-day counts for the last `days` days (UTC), oldest first, zeros included.
export async function adminTrends(days = 14) {
  const DAY = 86400000, first = Math.floor(Date.now() / DAY) - days + 1;
  const [users, msgs, reps] = await Promise.all([
    query("SELECT FLOOR(UNIX_TIMESTAMP(created_at)/86400) d, COUNT(*) n FROM users WHERE is_bot=0 AND created_at>=FROM_UNIXTIME(?) GROUP BY d", [first * 86400]),
    query("SELECT FLOOR(ts/86400000) d, COUNT(*) n FROM messages WHERE ts>=? GROUP BY d", [first * DAY]),
    query("SELECT FLOOR(created_at/86400000) d, COUNT(*) n FROM reports WHERE created_at>=? GROUP BY d", [first * DAY])]);
  const line = (rows) => { const m = new Map(rows.map((r) => [Number(r.d), Number(r.n)])); return Array.from({ length: days }, (_, i) => m.get(first + i) || 0); };
  return { from: first * DAY, users: line(users), messages: line(msgs), reports: line(reps) };
}

// ---------- age (18+ groups and channels) ----------
// true, false, or null when they were never asked.
export function adultOf(born) { if (!born) return null; const b = new Date(born), n = new Date(); return new Date(b.getFullYear() + 18, b.getMonth(), b.getDate()) <= n; }
const ages = new Map();
export async function isAdult(login) { const c = ages.get(login); if (c && c.till > Date.now()) return c.v; const v = adultOf((await query("SELECT IF(is_bot, '1970-01-01', born) AS born FROM users WHERE login=?", [login]))[0]?.born); if (ages.size > 5000) ages.clear(); ages.set(login, { v, till: Date.now() + 600e3 }); return v; }
// Said once. A new date only replaces one that already made them an adult, or nothing.
export async function setBorn(login, born) { const ok = (await isAdult(login)) !== false && (await execute("UPDATE users SET born=? WHERE login=?", [born, login])).affectedRows > 0; ages.delete(login); return ok; }
export const setGroupNsfw = (id, on) => execute("UPDATE chat_groups SET nsfw=? WHERE id=?", [on ? 1 : 0, id]);

// ---------- servers (rules in servers.js) ----------
const SERVER_PARTS = ["sv_members", "sv_roles", "sv_member_roles", "sv_channels", "sv_hooks", "sv_invites", "sv_bans", "sv_cats", "sv_asks"];
const ids = (v) => { try { const l = JSON.parse(v); return Array.isArray(l) ? l.map(Number) : null; } catch { return null; } };
export async function loadServer(id) {
  const [s] = await query("SELECT id, name, owner, about, avatar IS NOT NULL AS pic, banner IS NOT NULL AS banner, banner_still IS NOT NULL AS moving, listed, nsfw, created_at AS made FROM sv_servers WHERE id=?", [id]); if (!s) return null;
  const [roles, channels, members, given, hooks, cats] = await Promise.all([
    query("SELECT id, name, color, pos, perms, everyone FROM sv_roles WHERE server_id=? ORDER BY pos DESC, id", [id]),
    query("SELECT id, kind, name, topic, cat_id AS cat, sees, writes, speaks, seats, nsfw, owner, IF(CHAR_LENGTH(icon)<=32, icon, '') AS emoji, CHAR_LENGTH(icon)>32 AS pic FROM sv_channels WHERE server_id=? ORDER BY pos, id", [id]),
    query("SELECT m.login, u.name, u.is_bot AS bot, IF(u.is_bot, '1970-01-01', u.born) AS born, m.joined_at AS joined FROM sv_members m JOIN users u ON u.login=m.login WHERE m.server_id=?", [id]),
    query("SELECT login, role_id AS role FROM sv_member_roles WHERE server_id=?", [id]),
    query("SELECT id, channel_id AS channel, name, about, uses, avatar IS NOT NULL AS pic, secret, creator, created_at AS at FROM sv_hooks WHERE server_id=? ORDER BY id", [id]),
    query("SELECT id, name, std FROM sv_cats WHERE server_id=? ORDER BY pos, id", [id])]);
  const has = new Map(members.map((m) => [m.login, { name: m.name, bot: !!m.bot, adult: adultOf(m.born), joined: Number(m.joined), roles: new Set() }]));
  for (const g of given) has.get(g.login)?.roles.add(Number(g.role));
  return { id: Number(s.id), name: s.name, owner: s.owner, about: s.about || "", pic: !!s.pic, banner: !!s.banner, moving: !!s.moving, made: Number(s.made), listed: !!s.listed, nsfw: !!s.nsfw, cats: cats.map((c) => ({ id: Number(c.id), name: c.name || "", std: c.std || "" })), roles: roles.map((r) => ({ ...r, id: Number(r.id), everyone: !!r.everyone })),
    channels: channels.map((c) => ({ ...c, id: Number(c.id), topic: c.topic || "", cat: c.cat ? Number(c.cat) : null, sees: ids(c.sees), writes: ids(c.writes), speaks: ids(c.speaks), seats: Number(c.seats), nsfw: !!c.nsfw, emoji: c.emoji || "", pic: !!c.pic })), members: has, hooks: hooks.map((h) => ({ ...h, id: Number(h.id), channel: Number(h.channel), about: h.about || "", uses: ids(h.uses) || [], pic: !!h.pic, at: Number(h.at) })) };
}
export const serverIdsOf = async (login) => (await query("SELECT server_id AS id FROM sv_members WHERE login=? ORDER BY joined_at, server_id", [login])).map((r) => Number(r.id));
export const serversOwned = async (login) => Number((await query("SELECT COUNT(*) AS n FROM sv_servers WHERE owner=?", [login]))[0].n);
export async function createServer({ name, owner, avatar, perms, everyone, text, voice }) {
  const c = await pool.getConnection(), now = Date.now();
  try {
    await c.beginTransaction();
    const id = (await c.query("INSERT INTO sv_servers (name, owner, avatar, created_at, cats) VALUES (?,?,?,?,1)", [name, owner, avatar || null, now]))[0].insertId;
    await c.query("INSERT INTO sv_members (server_id, login, joined_at) VALUES (?,?,?)", [id, owner, now]);
    await c.query("INSERT INTO sv_roles (server_id, name, pos, perms, everyone) VALUES (?,?,0,?,1)", [id, everyone, perms]);
    const cat = async (std, pos) => (await c.query("INSERT INTO sv_cats (server_id, std, pos) VALUES (?,?,?)", [id, std, pos]))[0].insertId;
    const ch = (await c.query("INSERT INTO sv_channels (server_id, kind, name, pos, cat_id) VALUES (?,'text',?,0,?)", [id, text, await cat("text", 0)]))[0].insertId;
    await c.query("INSERT INTO sv_channels (server_id, kind, name, pos, cat_id) VALUES (?,'voice',?,1,?)", [id, voice, await cat("voice", 1)]);
    await c.commit(); return { id: Number(id), channel: Number(ch) };
  } catch (e) { try { await c.rollback(); } catch {} throw e; } finally { c.release(); }
}
export async function updateServer(id, p) { for (const k of ["name", "about", "avatar", "owner", "banner", "banner_still", "listed", "nsfw"]) if (p[k] !== undefined) await execute(`UPDATE sv_servers SET ${k}=? WHERE id=?`, [p[k], id]); }
export async function deleteServer(id) { for (const t of SERVER_PARTS) await execute(`DELETE FROM ${t} WHERE server_id=?`, [id]); await execute("DELETE FROM sv_servers WHERE id=?", [id]); }
// Everything that hangs on a channel's room goes with it.
export async function dropChannelRoom(room) { await deleteRoomMessages(room); for (const t of ["watermarks", "notifications", "scheduled_posts", "dm_settings"]) await execute(`DELETE FROM ${t} WHERE room=?`, [room]); }
export const serverPic = async (id) => ((await query("SELECT avatar FROM sv_servers WHERE id=?", [id]))[0] || {}).avatar || null;
export const serverBanner = async (id) => ((await query("SELECT banner FROM sv_servers WHERE id=?", [id]))[0] || {}).banner || null;
export const serverStill = async (id) => ((await query("SELECT COALESCE(banner_still, banner) AS b FROM sv_servers WHERE id=?", [id]))[0] || {}).b || null;
export const channelPic = async (id) => ((await query("SELECT icon FROM sv_channels WHERE id=? AND CHAR_LENGTH(icon)>32", [id]))[0] || {}).icon || null;
export const listedServers = async () => (await query("SELECT s.id FROM sv_servers s WHERE s.listed=1 ORDER BY (SELECT COUNT(*) FROM sv_members m WHERE m.server_id=s.id) DESC, s.id DESC LIMIT 60")).map((r) => Number(r.id));
export const ownVoiceChannels = () => query("SELECT id, server_id AS server FROM sv_channels WHERE owner IS NOT NULL");
export const serverMessageCount = async (id) => Number((await query("SELECT COUNT(*) AS n FROM messages WHERE room LIKE ?", [`@ch:${Number(id)}.%`]))[0].n);
export const hookPic = async (id) => ((await query("SELECT avatar FROM sv_hooks WHERE id=?", [id]))[0] || {}).avatar || null;
export const addServerMember = async (id, login) => (await execute("INSERT IGNORE INTO sv_members (server_id, login, joined_at) VALUES (?,?,?)", [id, login, Date.now()])).affectedRows > 0;
export async function dropServerMember(id, login) {
  await execute("DELETE FROM sv_member_roles WHERE server_id=? AND login=?", [id, login]); await execute("DELETE FROM sv_members WHERE server_id=? AND login=?", [id, login]);
  const own = `@ch:${id}.%`; await execute("DELETE FROM notifications WHERE login=? AND room LIKE ?", [login, own]); await execute("DELETE FROM scheduled_posts WHERE from_login=? AND room LIKE ?", [login, own]);
}
export const addChannel = async (id, c) => Number((await execute("INSERT INTO sv_channels (server_id, kind, name, topic, cat_id, pos, sees, writes, icon, nsfw, owner, seats, speaks) SELECT ?,?,?,?,?, COALESCE(MAX(pos),0)+1, ?,?,?,?,?,?,? FROM sv_channels WHERE server_id=?",
  [id, c.kind, c.name, c.topic, c.cat, c.sees && JSON.stringify(c.sees), c.writes && JSON.stringify(c.writes), c.icon || null, c.nsfw ? 1 : 0, c.owner || null, c.seats || 0, c.speaks ? JSON.stringify(c.speaks) : null, id])).insertId);
export async function editChannel(id, c) {
  await execute("UPDATE sv_channels SET name=?, topic=?, cat_id=?, sees=?, writes=?, nsfw=?, seats=?, speaks=? WHERE id=?", [c.name, c.topic, c.cat, c.sees && JSON.stringify(c.sees), c.writes && JSON.stringify(c.writes), c.nsfw ? 1 : 0, c.seats || 0, c.speaks ? JSON.stringify(c.speaks) : null, id]);
  if (c.icon !== undefined) await execute("UPDATE sv_channels SET icon=? WHERE id=?", [c.icon, id]);
}
export async function deleteChannel(id) { await execute("DELETE FROM sv_hooks WHERE channel_id=?", [id]); await execute("DELETE FROM sv_channels WHERE id=?", [id]); }
// list: [{ id, cat }] in order
export async function orderChannels(server, list) { for (const [i, c] of list.entries()) await execute("UPDATE sv_channels SET pos=?, cat_id=? WHERE id=? AND server_id=?", [i, c.cat, c.id, server]); }
export const addCat = async (server, name) => Number((await execute("INSERT INTO sv_cats (server_id, name, pos) SELECT ?,?, COALESCE(MAX(pos),0)+1 FROM sv_cats WHERE server_id=?", [server, name, server])).insertId);
export const renameCat = (id, name) => execute("UPDATE sv_cats SET name=? WHERE id=?", [name, id]);
export async function deleteCat(id) { await execute("UPDATE sv_channels SET cat_id=NULL WHERE cat_id=?", [id]); await execute("DELETE FROM sv_cats WHERE id=?", [id]); }
export async function orderCats(server, list) { for (const [i, id] of list.entries()) await execute("UPDATE sv_cats SET pos=? WHERE id=? AND server_id=?", [i, id, server]); }
// Somebody asked into a server by name; it waits under People → Requests until they answer.
export const askIntoServer = async (server, login, by) => (await execute("INSERT IGNORE INTO sv_asks (server_id, login, by_login, at) VALUES (?,?,?,?)", [server, login, by, Date.now()])).affectedRows > 0;
export const serverAsks = async (login) => await query("SELECT a.server_id AS server, s.name, a.by_login AS fromLogin, u.name AS fromName FROM sv_asks a JOIN sv_servers s ON s.id=a.server_id JOIN users u ON u.login=a.by_login WHERE a.login=? ORDER BY a.at DESC LIMIT 100", [login]);
export const serverAsked = async (server) => (await query("SELECT login FROM sv_asks WHERE server_id=?", [server])).map((r) => r.login);
export const dropServerAsk = async (server, login) => (await execute("DELETE FROM sv_asks WHERE server_id=? AND login=?", [server, login])).affectedRows > 0;
export const roomLast = async (rooms) => Object.fromEntries(rooms.length ? (await query("SELECT m.room, m.ts FROM messages m JOIN (SELECT MAX(id) AS id FROM messages WHERE room IN (?) GROUP BY room) x ON x.id=m.id", [rooms])).map((r) => [r.room, Number(r.ts)]) : []);
export const addRole = async (id, r) => Number((await execute("INSERT INTO sv_roles (server_id, name, color, pos, perms) VALUES (?,?,?,?,?)", [id, r.name, r.color, r.pos, r.perms])).insertId);
export const editRole = (id, r) => execute("UPDATE sv_roles SET name=?, color=?, perms=? WHERE id=?", [r.name, r.color, r.perms, id]);
export const placeRole = (id, pos) => execute("UPDATE sv_roles SET pos=? WHERE id=?", [pos, id]);
export async function deleteRole(id) { await execute("DELETE FROM sv_member_roles WHERE role_id=?", [id]); await execute("DELETE FROM sv_roles WHERE id=?", [id]); }
export async function setMemberRoles(server, login, roles) {
  await execute("DELETE FROM sv_member_roles WHERE server_id=? AND login=?", [server, login]);
  for (const r of roles) await execute("INSERT IGNORE INTO sv_member_roles (server_id, login, role_id) VALUES (?,?,?)", [server, login, r]);
}
export const addHook = async (h) => Number((await execute("INSERT INTO sv_hooks (server_id, channel_id, name, avatar, secret, creator, created_at, about, uses) VALUES (?,?,?,?,?,?,?,?,?)", [h.server, h.channel, h.name, h.avatar || null, h.secret, h.creator, Date.now(), h.about || null, JSON.stringify(h.uses || [])])).insertId);
export async function editHook(id, p) { for (const [k, c] of [["name", "name"], ["avatar", "avatar"], ["secret", "secret"], ["channel", "channel_id"], ["about", "about"], ["uses", "uses"]]) if (p[k] !== undefined) await execute(`UPDATE sv_hooks SET ${c}=? WHERE id=?`, [p[k], id]); }
export const deleteHook = (id) => execute("DELETE FROM sv_hooks WHERE id=?", [id]);
export const hookServer = async (id) => ((await query("SELECT server_id AS s FROM sv_hooks WHERE id=?", [id]))[0] || {}).s || 0;
export const addServerInvite = (server, creator, hash, max, expires) => execute("INSERT INTO sv_invites (server_id, creator, code_hash, created_at, max_uses, expires) VALUES (?,?,?,?,?,?)", [server, creator, hash, Date.now(), max, expires]);
export const serverInvites = async (server) => await query("SELECT id, creator, created_at AS at, max_uses AS max, uses, expires FROM sv_invites WHERE server_id=? AND (expires IS NULL OR expires>?) AND (max_uses IS NULL OR uses<max_uses) ORDER BY id DESC LIMIT 100", [server, Date.now()]);
export const serverInvite = async (hash) => (await query("SELECT id, server_id AS server, creator, max_uses AS max, uses, expires FROM sv_invites WHERE code_hash=?", [hash]))[0] || null;
// Counted in the same step as it's checked, so two people can't both take the last place.
export const useServerInvite = async (id) => (await execute("UPDATE sv_invites SET uses=uses+1 WHERE id=? AND (max_uses IS NULL OR uses<max_uses)", [id])).affectedRows > 0;
export const dropServerInvite = (server, id) => execute("DELETE FROM sv_invites WHERE id=? AND server_id=?", [id, server]);
export async function banFromServer(server, login, by) { await execute("INSERT IGNORE INTO sv_bans (server_id, login, by_login, at) VALUES (?,?,?,?)", [server, login, by, Date.now()]); }
export const unbanFromServer = (server, login) => execute("DELETE FROM sv_bans WHERE server_id=? AND login=?", [server, login]);
export const isServerBanned = async (server, login) => (await query("SELECT 1 FROM sv_bans WHERE server_id=? AND login=?", [server, login])).length > 0;
export const serverBans = async (server) => await query("SELECT b.login, u.name, b.by_login AS byLogin, b.at FROM sv_bans b JOIN users u ON u.login=b.login WHERE b.server_id=? ORDER BY b.at DESC LIMIT 500", [server]);
// { room: n } unread alerts (mentions, replies) in servers' channels.
export const channelPings = async (login) => Object.fromEntries((await query("SELECT room, COUNT(*) AS n FROM notifications WHERE login=? AND read_at IS NULL AND kind IN ('mention','reply') AND room LIKE '@ch:%' GROUP BY room", [login])).map((r) => [r.room, Number(r.n)]));

// ---------- Plugins (rules: plugins.js) ----------
const PV = "v.id AS vid, v.v, v.status, v.name, v.about, v.news, v.tags, v.rights, v.shots, v.size, v.level, v.mobile, v.note, v.created_at AS at, v.decided_at AS decidedAt, p.id, p.owner, p.live, p.removed, p.installs, p.created_at AS since, u.name AS ownerName";
const PJ = "plugin_versions v JOIN plugins p ON p.id=v.plugin_id JOIN users u ON u.login=p.owner";
const pvRow = ({ rights, ...r }) => ({ ...r, ...JSON.parse(rights), tags: r.tags.split(","), shots: JSON.parse(r.shots), mobile: !!r.mobile, removed: !!r.removed, at: Number(r.at), decidedAt: Number(r.decidedAt) || 0, since: Number(r.since) });
export async function listPlugins({ q = "", tag = "", sort = "", mobile = false, offset = 0, limit = 24 }) {
  const w = ["v.id=p.live", "p.removed=0", "u.banned=0"], a = [], like = "%" + q.replace(/[\\%_]/g, "\\$&") + "%";
  if (q) { w.push("(v.name LIKE ? OR v.about LIKE ? OR p.owner LIKE ?)"); a.push(like, like, like); } if (tag) { w.push("FIND_IN_SET(?, v.tags)"); a.push(tag); } if (mobile) w.push("v.mobile=1");
  return (await query(`SELECT ${PV} FROM ${PJ} WHERE ${w.join(" AND ")} ORDER BY ${sort === "new" ? "v.decided_at DESC" : "p.installs DESC, v.decided_at DESC"}, p.id DESC LIMIT ? OFFSET ?`, [...a, limit + 1, offset])).map(pvRow);
}
export const getPlugin = async (id) => (await query("SELECT id, owner, live, removed FROM plugins WHERE id=?", [id]))[0] || null;
export const pluginVersion = async (vid) => { const r = await query(`SELECT ${PV} FROM ${PJ} WHERE v.id=?`, [vid]); return r[0] ? pvRow(r[0]) : null; };
export const pluginFiles = async (vid) => { const r = await query("SELECT files FROM plugin_versions WHERE id=?", [vid]); return r[0]?.files ? JSON.parse(r[0].files) : null; };
// The newest versions first; the ones an update replaced are left out.
export const pluginsOf = async (login) => (await query(`SELECT ${PV} FROM ${PJ} WHERE p.owner=? AND v.status<>'old' ORDER BY p.id DESC, v.id DESC`, [login])).map(pvRow);
export const versionsOf = async (id) => (await query(`SELECT ${PV} FROM ${PJ} WHERE p.id=? AND v.status<>'old' ORDER BY v.id DESC`, [id])).map(pvRow);
export const pluginStates = async (ids) => (ids.length ? await query("SELECT p.id, p.live, p.removed, v.v, v.rights FROM plugins p LEFT JOIN plugin_versions v ON v.id=p.live WHERE p.id IN (?)", [ids]) : []).map((r) => ({ id: r.id, v: r.v || 0, removed: !!r.removed, ...(r.rights && JSON.parse(r.rights)) }));
export const pluginCount = async (login) => Number((await query("SELECT COUNT(*) AS n FROM plugins WHERE owner=?", [login]))[0].n);
export const newPlugin = async (login) => Number((await execute("INSERT INTO plugins (owner, created_at, updated_at) VALUES (?,?,?)", [login, Date.now(), Date.now()])).insertId);
// A version nobody needs any more keeps its line (what was decided, and when) but not its code or pictures.
async function shelve(id, status, but = 0) {
  const l = await query("SELECT shots FROM plugin_versions WHERE plugin_id=? AND status=? AND id<>?", [id, status, but]);
  await execute("UPDATE plugin_versions SET status='old', files='', shots='[]' WHERE plugin_id=? AND status=? AND id<>?", [id, status, but]); return l.flatMap((r) => JSON.parse(r.shots));
}
export async function addPluginVersion(id, x) {
  const v = Number((await query("SELECT COALESCE(MAX(v),0)+1 AS n FROM plugin_versions WHERE plugin_id=?", [id]))[0].n), at = Date.now();
  const vid = Number((await execute("INSERT INTO plugin_versions (plugin_id, v, status, name, about, news, tags, rights, shots, files, size, level, mobile, created_at) VALUES (?,?,'pending',?,?,?,?,?,?,?,?,?,?,?)",
    [id, v, x.name, x.about, x.news, x.tags.join(","), JSON.stringify({ perms: x.perms, hosts: x.hosts, ports: x.ports }), JSON.stringify(x.shots), JSON.stringify(x.files), x.size, x.level, x.mobile ? 1 : 0, at])).insertId);
  const free = [...(await shelve(id, "pending", vid)), ...(await shelve(id, "declined", vid))]; await execute("UPDATE plugins SET updated_at=? WHERE id=?", [at, id]); mediaFreed(free); return { vid, v };
}
// Only a version that still waits: two admins, or one double press, decide once.
export async function decidePlugin(vid, id, ok, note, by) {
  if (!(await execute("UPDATE plugin_versions SET status=?, note=?, by_login=?, decided_at=? WHERE id=? AND status='pending'", [ok ? "live" : "declined", note, by, Date.now(), vid])).affectedRows) return false;
  if (ok) { await execute("UPDATE plugins SET live=?, removed=0, updated_at=? WHERE id=?", [vid, Date.now(), id]); mediaFreed(await shelve(id, "live", vid)); } return true;
}
export const removePlugin = async (id, on, note) => { await execute("UPDATE plugins SET removed=?, updated_at=? WHERE id=?", [on ? 1 : 0, Date.now(), id]); await execute("UPDATE plugin_versions v JOIN plugins p ON p.live=v.id SET v.note=? WHERE p.id=?", [note, id]); };
export async function deletePlugin(id) { const l = await query("SELECT shots FROM plugin_versions WHERE plugin_id=?", [id]); await execute("DELETE FROM plugin_versions WHERE plugin_id=?", [id]); await execute("DELETE FROM plugins WHERE id=?", [id]); mediaFreed(l.flatMap((r) => JSON.parse(r.shots))); }
export const countInstall = (id) => execute("UPDATE plugins SET installs=installs+1 WHERE id=?", [id]);
export const pluginsWaiting = async () => Number((await query("SELECT COUNT(*) AS n FROM plugin_versions WHERE status='pending'"))[0].n);
export async function adminPlugins({ status, q = "", offset = 0, limit = 30 }) {
  const w = [status === "live" ? "v.id=p.live AND p.removed=0" : status === "removed" ? "v.id=p.live AND p.removed=1" : "v.status=?"], a = ["pending", "declined"].includes(status) ? [status] : [], like = "%" + q.replace(/[\\%_]/g, "\\$&") + "%";
  if (q) { w.push("(v.name LIKE ? OR p.owner LIKE ?)"); a.push(like, like); }
  const l = (await query(`SELECT ${PV} FROM ${PJ} WHERE ${w.join(" AND ")} ORDER BY v.id ${status === "pending" ? "ASC" : "DESC"} LIMIT ? OFFSET ?`, [...a, limit + 1, offset])).map(pvRow);
  const [c] = await query("SELECT (SELECT COUNT(*) FROM plugin_versions WHERE status='pending') AS pending, (SELECT COUNT(*) FROM plugin_versions WHERE status='declined') AS declined, (SELECT COUNT(*) FROM plugins WHERE live IS NOT NULL AND removed=0) AS live, (SELECT COUNT(*) FROM plugins WHERE removed=1) AS removed");
  return { items: l.slice(0, limit), more: l.length > limit, counts: Object.fromEntries(Object.entries(c).map(([k, n]) => [k, Number(n)])) };
}
