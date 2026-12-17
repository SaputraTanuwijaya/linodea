#!/usr/bin/env node
/**
 * Regenerates THIRD_PARTY_NOTICES.txt at the repo root.
 *
 *   npm run notices
 *
 * Two sources, both limited to what actually ships in the installer:
 * - Rust: the crates compiled into the Windows executable, via `cargo about`
 *   (install once: `cargo +1.88.0 install cargo-about --locked --features cli`).
 *   Config: scripts/notices/about.toml.
 * - npm: the production dependencies of apps/desktop (what Vite bundles into
 *   the interface), walked through node_modules, plus the two build tools
 *   that inject their own code into the bundle (see BUNDLED_TOOLING).
 *
 * Any licence outside ACCEPTED fails the run, so a copyleft or unknown licence
 * is a decision someone makes, never a silent addition. Weak-copyleft
 * components that are accepted are listed in the file's header and printed.
 *
 * Re-run after any dependency change (Cargo.lock or package-lock.json) and
 * commit the result; the installer bundles the committed file.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DESKTOP = join(ROOT, "apps", "desktop");
const OUTPUT = join(ROOT, "THIRD_PARTY_NOTICES.txt");

/** Licences that may ship. Keep in step with scripts/notices/about.toml. */
const ACCEPTED = new Set([
  "MIT",
  "Apache-2.0",
  "Apache-2.0 WITH LLVM-exception",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "Zlib",
  "Unicode-3.0",
  "Unicode-DFS-2016",
  "BSL-1.0",
  "0BSD",
  "CC0-1.0",
  "Unlicense",
  "CDLA-Permissive-2.0",
  "OpenSSL",
  "MPL-2.0",
]);

/** Accepted, but with obligations beyond keeping the notice: named in the header. */
const WEAK_COPYLEFT = new Set(["MPL-2.0"]);

/** Our own packages; covered by LICENSE, not third-party. */
const OWN_RUST_CRATES = new Set(["linodea-desktop"]);
const OWN_NPM_SCOPE = "@linodea/";

/**
 * Dev tools whose code still ends up in the shipped files: Tailwind writes its
 * preflight stylesheet into the CSS, and Vite injects a small module-preload
 * helper into the JS. Vite's LICENSE.md goes on to list its own bundled
 * dependencies, which stay in the build tool, so only its own licence is kept.
 */
const BUNDLED_TOOLING = [
  { name: "tailwindcss", why: "its base stylesheet is part of the app's CSS" },
  { name: "vite", why: "its module-preload helper is part of the app's JS", cut: /^# Licenses of bundled dependencies/m },
];

/**
 * npm packages that ship no licence file of their own (only an SPDX tag), but
 * are built from the same source folder as a Rust crate that does. Tauri's
 * plugin packages are the case: `@tauri-apps/plugin-opener` and the
 * `tauri-plugin-opener` crate come out of one directory, under one licence.
 */
const SHARED_SOURCE_CRATE = (npmName) => {
  const match = /^@tauri-apps\/plugin-(.+)$/.exec(npmName);
  return match ? `tauri-plugin-${match[1]}` : null;
};

const RULE = "=".repeat(78);
const THIN = "-".repeat(78);

// ---------------------------------------------------------------------------
// Rust

function rustComponents() {
  let raw;
  try {
    raw = execFileSync(
      "cargo",
      [
        "about",
        "generate",
        "--manifest-path",
        join(DESKTOP, "src-tauri", "Cargo.toml"),
        "-c",
        join(ROOT, "scripts", "notices", "about.toml"),
        "--format",
        "json",
        "--locked",
      ],
      { cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] },
    );
  } catch (error) {
    fail(
      "`cargo about` failed (see its output above). If it is not installed:\n" +
        "  cargo +1.88.0 install cargo-about --locked --features cli",
    );
  }
  const about = JSON.parse(raw);

  // cargo-about resolves each crate's SPDX expression to the licence it uses
  // and groups crates whose licence text is identical.
  const groups = [];
  for (const licence of about.licenses) {
    const crates = licence.used_by
      .map(({ crate }) => ({ name: crate.name, version: crate.version }))
      .filter((crate) => !OWN_RUST_CRATES.has(crate.name));
    if (crates.length === 0) continue;
    groups.push({ id: licence.id, name: licence.name, text: licence.text, components: crates });
  }

  const crates = about.crates
    .filter((entry) => !OWN_RUST_CRATES.has(entry.package.name))
    .map((entry) => ({
      name: entry.package.name,
      version: entry.package.version,
      expression: entry.license,
    }));
  return { groups, crates };
}

// ---------------------------------------------------------------------------
// npm

/** Node-style lookup of `name` from a package directory, walking up to ROOT. */
function resolvePackage(name, fromDir) {
  let dir = fromDir;
  for (;;) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) return candidate;
    if (dir === ROOT) return null;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function licenceExpression(pkg) {
  if (typeof pkg.license === "string") return pkg.license;
  if (pkg.license && typeof pkg.license.type === "string") return pkg.license.type;
  if (Array.isArray(pkg.licenses)) return pkg.licenses.map((l) => l.type).join(" OR ");
  return "";
}

function licenceFiles(dir) {
  return readdirSync(dir)
    .filter((file) => /^(licen[sc]e|copying)([-._].*)?$/i.test(file) && !/\.spdx$/i.test(file))
    .sort()
    .map((file) => readFileSync(join(dir, file), "utf8").replace(/\r\n/g, "\n").trim());
}

function npmComponents() {
  const desktopPkg = readJson(join(DESKTOP, "package.json"));
  const seen = new Map(); // "name@version" -> component
  const queue = Object.keys(desktopPkg.dependencies ?? {}).map((name) => [name, DESKTOP]);

  const add = (dir, note, cut) => {
    const pkg = readJson(join(dir, "package.json"));
    const key = `${pkg.name}@${pkg.version}`;
    if (seen.has(key)) return null;
    let texts = licenceFiles(dir);
    if (cut) texts = texts.map((text) => text.split(cut)[0].trim());
    seen.set(key, {
      name: pkg.name,
      version: pkg.version,
      expression: licenceExpression(pkg),
      text: texts.join("\n\n"),
      note,
    });
    return pkg;
  };

  while (queue.length > 0) {
    const [name, fromDir] = queue.shift();
    if (name.startsWith(OWN_NPM_SCOPE)) {
      // Our own workspace packages are not third-party, but what they depend
      // on at runtime ships too.
      const dir = resolvePackage(name, fromDir);
      if (!dir) fail(`cannot find ${name} in node_modules (run npm ci first)`);
      const pkg = readJson(join(dir, "package.json"));
      for (const dep of Object.keys(pkg.dependencies ?? {})) queue.push([dep, dir]);
      continue;
    }
    const dir = resolvePackage(name, fromDir);
    if (!dir) fail(`cannot find ${name} in node_modules (run npm ci first)`);
    const pkg = add(dir);
    if (!pkg) continue;
    for (const dep of Object.keys(pkg.dependencies ?? {})) queue.push([dep, dir]);
  }

  for (const tool of BUNDLED_TOOLING) {
    const dir = resolvePackage(tool.name, DESKTOP);
    if (!dir) fail(`cannot find ${tool.name} in node_modules (run npm ci first)`);
    add(dir, tool.why, tool.cut);
  }

  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Licence checks

/** The accepted alternative an SPDX expression is used under, or null. */
function chosenLicence(expression) {
  const alternatives = expression
    .replace(/[()]/g, "")
    .split(/\s+OR\s+|\//)
    .map((part) => part.trim())
    .filter(Boolean);
  // Prefer a permissive alternative when there is a choice.
  return (
    alternatives.find((id) => ACCEPTED.has(id) && !WEAK_COPYLEFT.has(id)) ??
    alternatives.find((id) => ACCEPTED.has(id)) ??
    null
  );
}

// ---------------------------------------------------------------------------
// Output

function main() {
  const rust = rustComponents();
  const npm = npmComponents();
  const problems = [];

  for (const component of npm) {
    const crateName = component.text ? null : SHARED_SOURCE_CRATE(component.name);
    if (crateName) {
      // Every licence text the crate ships (MIT and Apache-2.0 for Tauri).
      const texts = rust.groups
        .filter((group) => group.components.some((c) => c.name === crateName))
        .map((group) => group.text.replace(/\r\n/g, "\n").trim());
      if (texts.length > 0) {
        component.text = texts.join("\n\n");
        component.note = `licence text from the ${crateName} crate, built from the same source`;
      }
    }
    component.licence = chosenLicence(component.expression);
    if (!component.licence) {
      problems.push(`npm ${component.name}@${component.version}: licence "${component.expression || "none declared"}" is not accepted`);
    }
    if (!component.text) {
      problems.push(`npm ${component.name}@${component.version}: no licence file in the package`);
    }
  }
  if (problems.length > 0) fail(["licence check failed:", ...problems.map((p) => `  - ${p}`)].join("\n"));

  const weakCopyleft = [
    ...rust.groups
      .filter((group) => WEAK_COPYLEFT.has(group.id))
      .flatMap((group) => group.components.map((c) => ({ ...c, id: group.id, source: "crates.io" }))),
    ...npm
      .filter((c) => WEAK_COPYLEFT.has(c.licence))
      .map((c) => ({ ...c, id: c.licence, source: "npmjs.com" })),
  ].sort((a, b) => a.name.localeCompare(b.name));

  const counts = new Map();
  for (const group of rust.groups) counts.set(group.id, (counts.get(group.id) ?? 0) + group.components.length);
  for (const c of npm) counts.set(c.licence, (counts.get(c.licence) ?? 0) + 1);
  const countLine = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id, n]) => `${id} (${n})`)
    .join(", ");

  const out = [];
  out.push("Linodea: third-party software notices", RULE, "");
  out.push(
    wrap(
      "Linodea itself is source-available under the PolyForm Noncommercial " +
        "License 1.0.0 (see LICENSE). It is built on the third-party software " +
        "listed below, which is distributed with Linodea under its own licence " +
        "terms, reproduced in full in this file.",
    ),
    "",
    wrap(
      "Where a component offers a choice of licences (for example \"MIT OR " +
        "Apache-2.0\"), Linodea uses it under the licence named in its section.",
    ),
    "",
  );
  if (weakCopyleft.length > 0) {
    out.push(
      wrap(
        "The following components are used unmodified under the Mozilla Public " +
          "License 2.0. Their source code is available from the registry " +
          "named, at the version given:",
      ),
    );
    for (const c of weakCopyleft) out.push(`  - ${c.name} ${c.version} (${c.source})`);
    out.push("");
  }
  out.push(
    wrap(
      "SQLite, compiled in through the libsqlite3-sys crate, is in the public " +
        "domain and needs no licence notice.",
    ),
    "",
    `Rust crates compiled into Linodea.exe: ${rust.crates.length}`,
    `npm packages bundled into the app's interface: ${npm.length}`,
    wrap(`Licences: ${countLine}`),
    "",
    "This file is generated by scripts/third-party-notices.mjs. Do not edit it by hand.",
    "",
    "",
  );

  out.push(RULE, "PART 1: npm packages bundled into the app's interface", RULE, "");
  for (const group of groupByText(npm)) {
    out.push(THIN);
    for (const c of group.components) {
      out.push(`${c.name} ${c.version} (${c.licence})${c.note ? `: ${c.note}` : ""}`);
    }
    out.push(THIN, "", group.text, "", "");
  }

  out.push(RULE, "PART 2: Rust crates compiled into Linodea.exe", RULE, "");
  for (const group of rust.groups.sort(byFirstComponent)) {
    out.push(THIN, `${group.name} (${group.id}), used by:`);
    for (const c of group.components.sort((a, b) => a.name.localeCompare(b.name))) {
      out.push(`  ${c.name} ${c.version}`);
    }
    out.push(THIN, "", group.text.replace(/\r\n/g, "\n").trim(), "", "");
  }

  // CRLF so the file reads correctly in Notepad on any Windows version.
  writeFileSync(OUTPUT, out.join("\n").trimEnd().replace(/\n/g, "\r\n") + "\r\n", "utf8");

  console.log(`wrote ${OUTPUT}`);
  console.log(`  Rust crates: ${rust.crates.length}, npm packages: ${npm.length}`);
  console.log(`  licences: ${countLine}`);
  if (weakCopyleft.length > 0) {
    console.log("  weak copyleft (accepted, named in the file's header):");
    for (const c of weakCopyleft) console.log(`    ${c.id}  ${c.name} ${c.version}`);
  }
}

function groupByText(components) {
  const groups = new Map();
  for (const c of components) {
    const group = groups.get(c.text) ?? { text: c.text, components: [] };
    group.components.push(c);
    groups.set(c.text, group);
  }
  return [...groups.values()].sort(byFirstComponent);
}

function byFirstComponent(a, b) {
  const first = (group) => group.components.map((c) => c.name).sort()[0];
  return first(a).localeCompare(first(b));
}

function wrap(text, width = 78) {
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines.join("\n");
}

function fail(message) {
  console.error(`third-party-notices: ${message}`);
  process.exit(1);
}

main();
