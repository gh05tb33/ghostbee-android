#!/usr/bin/env node
/**
 * Deny-list check of this repository: fails (exit 1) when a tracked file looks like a secret,
 * an internal identifier or personal data. Run by CI on every push and pull request, and before
 * every export from the upstream sources:
 *
 *   node scripts/denylist.mjs [dir]      (default: the repository root, tracked files only)
 *
 * Rules:
 * - forbidden files: env files, keystores, signing configs, private keys, APKs, build output;
 * - secret shapes: private keys, API tokens (Stripe, GitHub, AWS, Google, Telegram, Resend, JWTs),
 *   BIP32 extended keys, Supabase URLs, Cloudflare account ids in Worker configs;
 * - personal data: e-mail addresses other than the public ones, IMEI (15 digits, Luhn), EID
 *   (32 digits from 89) and ICCID (19–20 digits from 89) numbers;
 * - internal names: SHA-256 hashes of normalised tokens (lowercase, runs of a–z0–9, 1–4 adjacent
 *   tokens joined) that must never appear. Only the hashes are published.
 *
 * Findings print the file, line and rule, never the matched value.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** sha256 hex of forbidden normalised tokens (filled by the export; values are never published). */
export const HASHED = [
  "055fc07ee5632ca6ed88054175e9484776acf2f81ebcf392f8c9f3340fe464df",
  "0d8fc9f1d06dd09a8f3d1d8273b18241a0d8ea4a8509db0858c2293ecdb61ea4",
  "535571d0f147b5ea13652e024ea6d74eff975146a1713929ad54d5d6bd8f4756",
  "568c4072663fe82ccc64fd5019dc6442a7963078aa1e1c741edb6e88e18adfb1",
  "e3e44f7edae82c50e7ac956a5684234510df2f99a694db4eccbf97fe7f77354e",
  "ec2a2869e8b9f64d2311da8e84caa19a3187349f01f11ea6f2d60a31355dfae9"
];

/** E-mail addresses that may appear (public contacts, placeholders, third-party licence texts). */
export const ALLOWED_EMAILS = [
  "contact@grapheneos.org",
  "hello@roambee.io",
  "noreply@ghostbee.io",
  "security@roambee.io",
  "support@roambee.io"
];
const ALLOWED_EMAIL_DOMAINS =
  /@([a-z0-9-]+\.)*(example(\.(com|org|net))?|test|invalid|localhost)$/i;

const BINARY = new Set(
  '.png .jpg .jpeg .webp .avif .gif .ico .ttf .otf .woff .woff2 .zip .jar .gz .br .mp4 .mp3 .wav .pdf .bin .img'.split(
    ' ',
  ),
);

export const FILE_RULES = [
  ['secrets dir', /(^|\/)\.secrets(\/|$)/],
  ['dev vars', /(^|\/)\.dev\.vars/],
  ['env file', /(^|\/)\.env($|\.)(?!example$)/],
  ['key or keystore', /\.(keystore|jks|p8|p12|pem|key|mobileprovision)$/i],
  ['signing env', /signing\.env$/i],
  ['package binary', /\.(apk|aab|ipa)$/i],
  ['build output', /(^|\/)(node_modules|dist|\.astro|\.expo|\.wrangler|\.turbo|coverage)(\/|$)/],
  ['native build dir', /^apps\/ghost-android\/(android|ios)(\/|$)/],
  ['wallet export', /(^|\/)crypto-wallet/i],
  ['wrangler config with ids', /(^|\/)wrangler\.jsonc?$/],
];

// Character classes like [H] keep each pattern from matching its own source line.
export const CONTENT_RULES = [
  [
    'private key',
    /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVAT[E] KE[Y](?: BLOCK)?-----/,
  ],
  ['openssh key', /BEGIN OPENSS[H]/],
  ['stripe-style secret', /(?<![A-Za-z0-9])(?:s[k]|r[k])_(?:live|test)_[0-9A-Za-z]{8,}/],
  ['sk_ token', /(?<![A-Za-z0-9_])s[k]_[A-Za-z0-9]{16,}/],
  ['sk- token', /(?<![A-Za-z0-9_-])s[k]-(?:proj-|ant-)?[A-Za-z0-9_-]{24,}/],
  ['live publishable key', /(?<![A-Za-z0-9])p[k]_live/],
  ['webhook secret', /(?<![A-Za-z0-9])whse[c]_/],
  ['extended key', /(?<![A-Za-z0-9])[xyztuv]p(?:u[b]|r[v])[1-9A-HJ-NP-Za-km-z]{20,}/],
  ['extended key name', /(?<![A-Za-z0-9])x(?:pr[v]|pu[b])(?![A-Za-z0-9])/i],
  ['service role', /servic[e]_role/i],
  ['jwt', /ey[J][A-Za-z0-9_-]{8,}\.ey[J][A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/],
  [
    'github token',
    /(?<![A-Za-z0-9])(?:gh[p]|gh[o]|gh[u]|gh[s]|gh[r]|github_pa[t])_[A-Za-z0-9_]{20,}/,
  ],
  ['aws key', /(?<![A-Z0-9])AKI[A][0-9A-Z]{16}(?![A-Z0-9])/],
  ['google api key', /(?<![A-Za-z0-9])AIz[a][0-9A-Za-z_-]{35}/],
  ['bot token', /(?<![0-9])\d{8,10}:A[A][0-9A-Za-z_-]{30,}/],
  ['resend key', /(?<![A-Za-z0-9])r[e]_[A-Za-z0-9]{8,}_[A-Za-z0-9]{12,}/],
  ['supabase host', /[a-z0-9]{20}\.supabas[e]\.(?:co|in)\b/i],
  ['cloudflare account id', /account_i[d]["']?\s*[:=]\s*["']?[0-9a-f]{32}/i],
];

const luhn = (s) => {
  let sum = 0;
  for (let i = 0; i < s.length; i++) {
    let d = s.charCodeAt(s.length - 1 - i) - 48;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
};

const DIGIT_RUN = /(?<![0-9A-Za-z.])\d{15,32}(?![0-9A-Za-z])/g;
function personalNumbers(line) {
  const out = [];
  for (const m of line.matchAll(DIGIT_RUN)) {
    const s = m[0];
    if (s.length === 15 && luhn(s)) out.push('IMEI-like number');
    else if (s.length === 32 && s.startsWith('89')) out.push('EID-like number');
    else if ((s.length === 19 || s.length === 20) && s.startsWith('89'))
      out.push('ICCID-like number');
  }
  return out;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,12}(?![A-Za-z0-9(])/g;

const sha = (s) => createHash('sha256').update(s).digest('hex');

/**
 * The hashed-token check over one text: every run of 1–4 adjacent [a-z0-9] tokens, taken exactly
 * as written between them (lowercased, e.g. `foo-bar.baz`), is hashed and compared. Returns the
 * line numbers of hits (never the values).
 */
export function hashedHits(text, hashes, lengths) {
  if (!hashes.size) return [];
  const lines = text.toLowerCase().split('\n');
  const hits = [];
  lines.forEach((line, n) => {
    const toks = [...line.matchAll(/[a-z0-9]+/g)];
    for (let i = 0; i < toks.length; i++) {
      const start = toks[i].index;
      for (let k = 0; k < 4 && i + k < toks.length; k++) {
        const end = toks[i + k].index + toks[i + k][0].length;
        if (end - start > 80) break;
        if (!lengths.has(end - start)) continue;
        if (hashes.has(sha(line.slice(start, end)))) hits.push(n + 1);
      }
    }
  });
  return hits;
}

/** Normalised form of a forbidden value (what HASHED holds the hash of): lowercase, exact. */
export const normalise = (v) => v.toLowerCase();
export const hashOf = (v) => sha(normalise(v));

function listFiles(dir) {
  try {
    const out = execFileSync(
      'git',
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      {
        cwd: dir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );
    const files = out.split('\0').filter(Boolean);
    if (files.length) return files;
  } catch {}
  const files = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === 'node_modules') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else files.push(relative(dir, p).split('\\').join('/'));
    }
  };
  walk(dir);
  return files;
}

/**
 * @param {string} dir
 * @param {{ hashes?: string[], needles?: {label: string, value: string}[], emails?: string[] }} [extra]
 *   needles: exact strings (case-insensitive) that must not occur (export-time only, never written)
 * @returns {{ file: string, line: number, rule: string }[]}
 */
export function scan(dir, extra = {}) {
  const hashes = new Set([...HASHED, ...(extra.hashes ?? [])]);
  const lengths = new Set();
  // Lengths are not stored: derive from the needles' normalised forms at export time, else check all.
  for (const n of extra.lengths ?? []) lengths.add(n);
  if (!lengths.size) for (let i = 3; i <= 80; i++) lengths.add(i);
  const allowed = new Set([...ALLOWED_EMAILS, ...(extra.emails ?? [])].map((e) => e.toLowerCase()));
  const needles = (extra.needles ?? []).map((n) => ({ ...n, lc: n.value.toLowerCase() }));
  // Needles indexed by their first 8 characters: one Map lookup per text position.
  const byPrefix = new Map();
  for (const n of needles) {
    const k = n.lc.slice(0, 8);
    byPrefix.set(k, [...(byPrefix.get(k) ?? []), n]);
  }
  const needleHits = (lc) => {
    const out = [];
    if (!byPrefix.size) return out;
    for (let i = 0; i + 8 <= lc.length; i++) {
      const cands = byPrefix.get(lc.slice(i, i + 8));
      if (cands) for (const n of cands) if (lc.startsWith(n.lc, i)) out.push({ n, i });
    }
    return out;
  };
  const findings = [];
  for (const file of listFiles(dir)) {
    for (const [rule, re] of FILE_RULES) if (re.test(file)) findings.push({ file, line: 0, rule });
    const abs = join(dir, file);
    let st;
    try {
      st = statSync(abs);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;
    const buf = readFileSync(abs);
    if (BINARY.has(extname(file).toLowerCase())) {
      // Binary files: only the exact needles (e.g. a serial number inside image metadata).
      if (needles.length)
        for (const { n } of needleHits(buf.toString('latin1').toLowerCase()))
          findings.push({ file, line: 0, rule: n.label });
      continue;
    }
    const text = buf.toString('utf8');
    const lines = text.split('\n');
    lines.forEach((l, i) => {
      if (l.length > 20000 && !/[A-Za-z]{3}/.test(l.slice(0, 200))) return;
      for (const [rule, re] of CONTENT_RULES)
        if (re.test(l)) findings.push({ file, line: i + 1, rule });
      for (const rule of personalNumbers(l)) findings.push({ file, line: i + 1, rule });
      for (const m of l.matchAll(EMAIL)) {
        if (/\/\/[^\s/]*$/.test(l.slice(0, m.index))) continue; // URL userinfo (https://user@host)
        const e = m[0].toLowerCase();
        if (!allowed.has(e) && !ALLOWED_EMAIL_DOMAINS.test(e))
          findings.push({ file, line: i + 1, rule: 'e-mail address' });
      }
    });
    if (needles.length) {
      const lc = text.toLowerCase();
      for (const { n, i } of needleHits(lc))
        findings.push({ file, line: lc.slice(0, i).split('\n').length, rule: n.label });
    }
    for (const line of hashedHits(text, hashes, lengths))
      findings.push({ file, line, rule: 'internal identifier' });
  }
  return findings;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = resolve(process.argv[2] ?? join(fileURLToPath(import.meta.url), '../..'));
  const findings = scan(dir);
  for (const f of findings) console.log(`${f.file}${f.line ? `:${f.line}` : ''}  ${f.rule}`);
  console.log(`deny-list: ${findings.length} finding(s)`);
  process.exit(findings.length ? 1 : 0);
}
