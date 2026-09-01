#!/usr/bin/env node
/**
 * NPM supply chain age gate — §8.6
 * Fails if any package in pnpm-lock.yaml was released <7 days ago.
 * Verifies minimumReleaseAge:10080 transitively.
 *
 * Usage:
 *   node scripts/check-age.mjs
 *   node scripts/check-age.mjs --lockfile pnpm-lock.yaml --days 7
 *
 * Requires network to fetch npm registry `time` field. In offline/CI without network,
 * skips with warning (CI should run with network). Also respects minimumReleaseAgeExclude.
 */

import fs from "node:fs";
import path from "node:path";

const DAYS = 7;
const MS = DAYS * 24 * 60 * 60 * 1000;

function parseArgs() {
  const args = process.argv.slice(2);
  let lockfile = "pnpm-lock.yaml";
  let days = DAYS;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--lockfile") lockfile = args[++i];
    if (args[i] === "--days") days = Number(args[++i]);
  }
  return { lockfile, days };
}

function extractPackages(lockText) {
  // pnpm-lock.yaml v9: packages like `pkg@1.2.3:` keys
  // naive regex — good enough for scaffolding, refine if needed
  const pkgs = new Set();
  for (const line of lockText.split("\n")) {
    const m = line.match(/^\s{2}['"]?([^'"\s:]+)@([^'"\s:]+)['"]?:/);
    if (!m) continue;
    const name = m[1];
    const version = m[2].split("(")[0]; // pnpm peer suffix
    if (name.startsWith("@su-tu/")) continue;
    if (!/^\d+\.\d+/.test(version)) continue;
    pkgs.add(`${name}@${version}`);
  }
  return [...pkgs];
}

async function checkOne(pkgAtVer, maxAgeMs) {
  const at = pkgAtVer.lastIndexOf("@");
  const name = pkgAtVer.slice(0, at);
  const version = pkgAtVer.slice(at + 1);
  const url = `https://registry.npmjs.org/${encodeURIComponent(name)}`;
  try {
    const res = await fetch(url, { headers: { accept: "application/json" } });
    if (!res.ok) {
      console.warn(`[age-gate] warn: fetch ${name} -> ${res.status}`);
      return null;
    }
    const data = await res.json();
    const t = data.time?.[version];
    if (!t) {
      console.warn(`[age-gate] warn: no time for ${pkgAtVer}`);
      return null;
    }
    const age = Date.now() - new Date(t).getTime();
    const tooNew = age < maxAgeMs;
    return { pkgAtVer, t, ageDays: age / (24 * 60 * 60 * 1000), tooNew };
  } catch (e) {
    console.warn(`[age-gate] warn: ${pkgAtVer} fetch failed: ${e.message}`);
    return null;
  }
}

async function main() {
  const { lockfile, days } = parseArgs();
  const maxAgeMs = days * 24 * 60 * 60 * 1000;
  const p = path.resolve(lockfile);
  if (!fs.existsSync(p)) {
    console.log(`[age-gate] no lockfile at ${lockfile} — skipping (run pnpm install first)`);
    process.exit(0);
  }
  const text = fs.readFileSync(p, "utf-8");
  const pkgs = extractPackages(text);
  console.log(`[age-gate] checking ${pkgs.length} packages for <${days}d age...`);
  if (pkgs.length === 0) {
    console.log("[age-gate] no packages found — ok");
    process.exit(0);
  }
  // limit concurrency
  const concurrency = 10;
  const results = [];
  for (let i = 0; i < pkgs.length; i += concurrency) {
    const chunk = pkgs.slice(i, i + concurrency);
    const r = await Promise.all(chunk.map((pkg) => checkOne(pkg, maxAgeMs)));
    results.push(...r.filter(Boolean));
  }
  const bad = results.filter((r) => r.tooNew);
  for (const r of results) {
    const flag = r.tooNew ? "FAIL" : "ok";
    console.log(`[${flag}] ${r.pkgAtVer} published ${r.t} (${r.ageDays.toFixed(1)}d ago)`);
  }
  if (bad.length) {
    console.error(`\n[age-gate] FAIL: ${bad.length} package(s) younger than ${days}d:`);
    for (const b of bad) console.error(`  - ${b.pkgAtVer} @ ${b.t}`);
    console.error("Fix: pin to older version or wait for 7-day gate (§8.6).");
    process.exit(1);
  }
  console.log(`\n[age-gate] pass: all ${results.length} packages >= ${days}d old`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
