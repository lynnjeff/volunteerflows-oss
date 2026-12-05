#!/usr/bin/env node
// Proves the production security headers in next.config.ts are unchanged, and that the only
// development-mode difference is 'unsafe-eval' in script-src. No server, database or network needed.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
const SUPABASE = "http://127.0.0.1:54321";

// The production header set exactly as it shipped in commit 63a082a. Do not loosen this.
const PROD_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.googleusercontent.com",
  "font-src 'self' data:",
  `connect-src 'self' ${SUPABASE} ${SUPABASE}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "upgrade-insecure-requests",
].join("; ");
const OTHER = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
];

async function headersFor(nodeEnv) {
  const js = ts.transpileModule(readFileSync(new URL("../next.config.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: SUPABASE };
  if (nodeEnv === undefined) delete env.NODE_ENV; else env.NODE_ENV = nodeEnv;
  const mod = { exports: {} };
  vm.runInNewContext(js, { module: mod, exports: mod.exports, require, process: { env } });
  const cfg = mod.exports.default ?? mod.exports;
  const rules = await cfg.headers();
  return Object.fromEntries(rules[0].headers.map((h) => [h.key, h.value]));
}

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? "PASS" : "FAIL"} ${name}`); if (!ok) failed++; };

for (const mode of ["production", "test", undefined]) {
  const h = await headersFor(mode);
  check(`NODE_ENV=${mode ?? "(unset)"}: CSP is exactly the strict production policy, no 'unsafe-eval'`,
    h["Content-Security-Policy"] === PROD_CSP && !h["Content-Security-Policy"].includes("unsafe-eval"));
  check(`NODE_ENV=${mode ?? "(unset)"}: the other four security headers are unchanged`,
    OTHER.every((o) => h[o.key] === o.value));
}
const dev = await headersFor("development");
check("NODE_ENV=development: the ONLY change is 'unsafe-eval' added to script-src",
  dev["Content-Security-Policy"] === PROD_CSP.replace("script-src 'self' 'unsafe-inline'", "script-src 'self' 'unsafe-inline' 'unsafe-eval'"));

console.log(failed ? `\n${failed} check(s) failed` : "\nSecurity headers OK");
process.exit(failed ? 1 : 0);
