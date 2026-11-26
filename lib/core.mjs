import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const now = () => new Date().toISOString();
export const hash = value => createHash('sha256').update(value).digest('hex');
export const secret = () => randomBytes(32).toString('base64url');
export const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/i.test(value);
export const slug = value => typeof value === 'string' && /^[a-z\d][a-z\d-]{1,29}$/.test(value);
export const tech = member => ['owner', 'tech'].includes(member?.role);
export const lead = member => ['owner', 'lead'].includes(member?.role);
export const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
export function need(value, condition, message) {
  if (!condition) fail(400, message);
  return value;
}
export function str(value, label, limit = 8000, required = true) {
  if (!required && value == null) return '';
  return need(value, typeof value === 'string' && value.length <= limit && (!required || value.trim()), `Проверьте поле «${label}».`).trim();
}
export function imageContentType(data) {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const hex = bytes.subarray(0, 8).toString('hex');
  if (hex === '89504e470d0a1a0a') return 'image/png';
  if (hex.startsWith('ffd8ff')) return 'image/jpeg';
  const header = bytes.subarray(0, 12).toString('ascii');
  if (header.startsWith('GIF87a') || header.startsWith('GIF89a')) return 'image/gif';
  if (header.startsWith('RIFF') && header.endsWith('WEBP')) return 'image/webp';
  if (header.slice(4,8) === 'ftyp' && ['avif','avis'].includes(header.slice(8))) return 'image/avif';
  return null;
}
export function safeLink(value) {
  const url = str(value, 'Ссылка', 2048);
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) return parsed.href;
  } catch {}
  fail(400, 'Укажите полную ссылку HTTPS.');
}
export const parse = row => row && JSON.parse(row.data);
export function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, github TEXT UNIQUE, password TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, member TEXT NOT NULL REFERENCES members(id), scope TEXT NOT NULL, label TEXT NOT NULL, created TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS links (repo TEXT NOT NULL, pr INTEGER NOT NULL, task INTEGER NOT NULL REFERENCES tasks(id), active INTEGER NOT NULL, PRIMARY KEY(repo,pr));
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_pr ON links(task) WHERE active=1;
    CREATE TABLE IF NOT EXISTS documents (id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS inbox (id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, task INTEGER NOT NULL REFERENCES tasks(id), name TEXT NOT NULL, data BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS proposal_files (id TEXT PRIMARY KEY, entry INTEGER NOT NULL REFERENCES inbox(id) ON DELETE CASCADE, name TEXT NOT NULL, data BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS retries (member TEXT NOT NULL, method TEXT NOT NULL, key TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(member,method,key));
    CREATE TABLE IF NOT EXISTS deliveries (id TEXT PRIMARY KEY, event TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS pending_delivery ON deliveries(status,due);
    CREATE TABLE IF NOT EXISTS orphans (pr INTEGER PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS seen (member TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(member,kind,ref));
  `);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return { db, run, get, all, tx };
}

export function packPassword(password) {
  str(password, 'Пароль', 200);
  need(password.length, password.length >= 10, 'Пароль должен содержать не меньше 10 символов.');
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}
const dummy = packPassword(secret());
export function checkPassword(password, encoded = dummy) {
  if (typeof password !== 'string' || password.length > 200) return false;
  const [salt, expected] = encoded.split(':');
  return timingSafeEqual(scryptSync(password, salt, 64), Buffer.from(expected, 'hex'));
}
