// A sign-in belongs to the first browser that uses it (device-key.js), so in the tests every browser gets one of its own; the
// token from the registration stays with the test itself. Written straight into the THROWAWAY database: /api/login has a limit.
import mysql from "mysql2/promise";
import { randomBytes } from "crypto";
const e = process.env, pool = mysql.createPool({ host: "127.0.0.1", port: Number(e.TEST_DB_PORT) || 33316, user: e.TEST_DB_USER || "dialog", password: e.TEST_DB_PASS || "dialog", database: e.TEST_DB_NAME || "dialog", connectionLimit: 2 });
export const sql = async (q, p) => (await pool.query(q, p))[0];
export async function session(login) { const t = randomBytes(32).toString("hex"); await sql("INSERT INTO sessions (token, login, last_seen) VALUES (?, ?, ?)", [t, login, Date.now()]); return t; }
export const cookies = async (login, base, active = true, token) => [{ name: "dlg_sess_" + login, value: token || (await session(login)), url: base, httpOnly: true, secure: true }, ...(active ? [{ name: "dlg_active", value: login, url: base, httpOnly: true, secure: true }] : [])];
