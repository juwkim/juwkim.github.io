#!/usr/bin/env node
// juwkim.github.io: Single Verification Entrypoint (Tier 2 deterministic gates, zero dependencies).
//
//   node scripts/verify-all.mjs --staged   # pre-commit: staged files only (fast)
//   node scripts/verify-all.mjs --full     # pre-push / CI: whole project + typecheck + tests + diff size
//   add --json for machine-readable output
//
// Gates run only when their tool and target files exist; otherwise SKIP. Exit 1 on any FAIL.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const MODE = process.argv.includes('--staged') ? 'staged' : 'full';
const AS_JSON = process.argv.includes('--json');
const ROOT = (() => {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? path.resolve(r.stdout.trim()) : process.cwd();
})();
const IS_WIN = process.platform === 'win32';
const MAX_DIFF_LINES = 400;
const IGNORE = /(^|\/)(node_modules|\.git|dist|build|coverage|\.venv|venv|__pycache__|\.next|\.wrangler)\//;

const SECRET_PATTERNS = [
  ['Anthropic API key', /sk-ant-api03-[A-Za-z0-9_-]{20,}/],
  ['Anthropic user key', /sk-ant-usr-[A-Za-z0-9_-]{20,}/],
  ['OpenAI project key', /sk-proj-[A-Za-z0-9_-]{20,}/],
  ['Private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Bcrypt hash', /\$2[aby]\$1[0-9]\$[./A-Za-z0-9]{53}/],
  ['AWS access key', /AKIA[0-9A-Z]{16}/],
  ['GitHub token', /gh[pousr]_[A-Za-z0-9]{36,}/],
];

// ---------------------------------------------------------------------------
function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', windowsHide: true, timeout: opts.timeout ?? 120000, shell: opts.shell ?? false, maxBuffer: 32 * 1024 * 1024 });
  return { status: r.error ? null : r.status, out: `${r.stdout || ''}${r.stderr || ''}`.trim(), error: r.error };
}

const whichCache = new Map();
function which(cmd) {
  if (whichCache.has(cmd)) return whichCache.get(cmd);
  const r = spawnSync(IS_WIN ? 'where.exe' : 'which', [cmd], { encoding: 'utf8', windowsHide: true });
  const lines = r.status === 0 ? r.stdout.split(/\r?\n/).filter(Boolean) : [];
  const hit = lines.find((l) => /\.(exe|cmd)$/i.test(l)) || lines[0] || null;
  whichCache.set(cmd, hit);
  return hit;
}

// Run a resolved binary; .cmd/.bat shims need a shell on Windows.
function runBin(bin, args, opts) {
  if (/\.(cmd|bat)$/i.test(bin)) return sh([`"${bin}"`, ...args.map((a) => `"${a}"`)].join(' '), [], { ...opts, shell: true });
  return sh(bin, args, opts);
}

function tail(text, n = 6) {
  return text.split(/\r?\n/).filter((l) => l.trim()).slice(0, n).join('\n');
}

function listFiles() {
  if (MODE === 'staged') {
    const r = sh('git', ['-c', 'core.quotepath=false', 'diff', '--cached', '--name-only', '--diff-filter=ACM']);
    return r.status === 0 ? r.out.split(/\r?\n/).filter(Boolean) : [];
  }
  const r = sh('git', ['-c', 'core.quotepath=false', 'ls-files', '--cached', '--others', '--exclude-standard']);
  if (r.status === 0) return r.out.split(/\r?\n/).filter(Boolean);
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const rel = d ? `${d}/${e.name}` : e.name;
      if (IGNORE.test(rel + '/')) continue;
      if (e.isDirectory()) walk(rel); else out.push(rel);
    }
  };
  walk('');
  return out;
}

const files = listFiles().map((f) => f.replace(/\\/g, '/')).filter((f) => !IGNORE.test(f) && fs.existsSync(path.join(ROOT, f)));
const byExt = (re) => files.filter((f) => re.test(f));
const results = [];
const gate = (name, status, detail = '') => results.push({ gate: name, status, detail });

// 1. Secrets -----------------------------------------------------------------
{
  const hits = [];
  for (const f of files) {
    let text;
    try {
      const buf = fs.readFileSync(path.join(ROOT, f));
      if (buf.length > 2 * 1024 * 1024 || buf.includes(0)) continue;
      text = buf.toString('utf8');
    } catch { continue; }
    for (const [name, re] of SECRET_PATTERNS) if (re.test(text)) hits.push(`${f}: ${name}`);
  }
  gate('secrets:builtin', hits.length ? 'FAIL' : 'PASS', hits.length ? hits.slice(0, 10).join('\n') : `${files.length} files`);
  const gl = which('gitleaks');
  if (!gl) gate('secrets:gitleaks', 'SKIP', 'gitleaks not installed');
  else {
    const cfg = fs.existsSync(path.join(ROOT, '.gitleaks.toml')) ? ['-c', '.gitleaks.toml'] : [];
    const args = MODE === 'staged'
      ? ['git', '--staged', ...cfg, '--redact', '-v', '--no-color', '--no-banner', '--exit-code', '1']
      : ['dir', '.', ...cfg, '--redact', '-v', '--no-color', '--no-banner', '--exit-code', '1'];
    const r = runBin(gl, args, { timeout: 120000 });
    gate('secrets:gitleaks', r.status === 0 ? 'PASS' : 'FAIL', r.status === 0 ? '' : tail(r.out, 12));
  }
}

// 2. Python ------------------------------------------------------------------
{
  const py = byExt(/\.py$/i);
  const ruff = which('ruff');
  if (!py.length) gate('python:ruff', 'SKIP', 'no .py files');
  else if (!ruff) gate('python:ruff', 'SKIP', 'ruff not installed');
  else {
    const r = runBin(ruff, ['check', '--output-format', 'concise', ...(MODE === 'full' ? ['.'] : py)]);
    gate('python:ruff', r.status === 0 ? 'PASS' : 'FAIL', r.status === 0 ? `${py.length} files` : tail(r.out, 10));
  }
}

// 3. JS / TS -----------------------------------------------------------------
{
  const js = byExt(/\.(mjs|cjs|js)$/i);
  if (!js.length) gate('js:node-check', 'SKIP', 'no .js/.mjs files');
  else {
    const bad = [];
    for (const f of js) {
      const r = sh(process.execPath, ['--check', f], { timeout: 15000 });
      if (r.status !== 0) bad.push(`${f}: ${tail(r.out, 3)}`);
    }
    gate('js:node-check', bad.length ? 'FAIL' : 'PASS', bad.length ? bad.slice(0, 5).join('\n') : `${js.length} files`);
  }
  const biome = which('biome');
  if (!fs.existsSync(path.join(ROOT, 'biome.json')) && !fs.existsSync(path.join(ROOT, 'biome.jsonc'))) gate('js:biome', 'SKIP', 'no biome.json');
  else if (!biome) gate('js:biome', 'SKIP', 'biome not installed');
  else {
    const targets = MODE === 'full' ? ['.'] : byExt(/\.(mjs|cjs|js|ts|tsx|jsx|json)$/i);
    if (!targets.length) gate('js:biome', 'SKIP', 'no staged JS/TS/JSON');
    else {
      const r = runBin(biome, ['check', ...targets]);
      gate('js:biome', r.status === 0 ? 'PASS' : 'FAIL', r.status === 0 ? '' : tail(r.out, 10));
    }
  }
  let pkg = null;
  try { pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')); } catch { /* none */ }
  if (MODE !== 'full') gate('js:typecheck', 'SKIP', '--full only');
  else if (!pkg?.scripts?.typecheck) gate('js:typecheck', 'SKIP', 'no "typecheck" script');
  else {
    const r = sh(IS_WIN ? 'npm.cmd run typecheck' : 'npm run typecheck', [], { shell: true, timeout: 300000 });
    gate('js:typecheck', r.status === 0 ? 'PASS' : 'FAIL', r.status === 0 ? '' : tail(r.out, 10));
  }
}

// 4. PowerShell --------------------------------------------------------------
{
  const ps = byExt(/\.(ps1|psm1)$/i);
  const shell = which('pwsh') || which('powershell');
  if (!ps.length) gate('powershell:ast', 'SKIP', 'no .ps1 files');
  else if (!shell) gate('powershell:ast', 'SKIP', 'no PowerShell');
  else {
    const list = ps.map((f) => `'${path.join(ROOT, f).replace(/'/g, "''")}'`).join(',');
    const script = `$bad=0;foreach($f in @(${list})){$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile($f,[ref]$null,[ref]$e);foreach($x in $e){$bad++;"$f line $($x.Extent.StartLineNumber): $($x.Message)"}};` +
      `if(Get-Module -ListAvailable PSScriptAnalyzer){foreach($f in @(${list})){Invoke-ScriptAnalyzer -Path $f -Severity Error,Warning|%{"PSSA $($_.Severity) $($_.ScriptName):$($_.Line) $($_.RuleName)"}}}else{'PSSA-MISSING'};exit $bad`;
    const r = sh(shell, ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 180000 });
    const lines = r.out.split(/\r?\n/).filter(Boolean);
    const pssa = lines.filter((l) => l.startsWith('PSSA '));
    gate('powershell:ast', r.status === 0 ? 'PASS' : 'FAIL', r.status === 0 ? `${ps.length} files` : tail(lines.filter((l) => !l.startsWith('PSSA')).join('\n'), 8));
    if (lines.includes('PSSA-MISSING')) gate('powershell:PSScriptAnalyzer', 'SKIP', 'module not installed');
    else gate('powershell:PSScriptAnalyzer', pssa.some((l) => l.startsWith('PSSA Error')) ? 'FAIL' : pssa.length ? 'WARN' : 'PASS', tail(pssa.join('\n'), 8));
  }
}

// 5. Korean Markdown ---------------------------------------------------------
// Published Astro blog posts (src/content/posts/) intentionally use Markdown bold/italic for HTML rendering.
// Pre-v3 editorial guides under docs/ are warned in --full mode and strictly checked when staged for edit.
{
  const BLOG_POST = /^src\/content\/posts\//i;
  const LEGACY_EDITORIAL_DOC = /^docs\/(discussion-backlog|editing-guide|orca-handoff|polish-review|writing-guide)\.md$/i;
  const md = byExt(/\.md$/i).filter((f) => !BLOG_POST.test(f));
  const bad = [];
  const legacyWarn = [];
  for (const f of md) {
    let text;
    try { text = fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch { continue; }
    if (!/[가-힣]/.test(text)) continue;
    const body = text.replace(/^﻿?---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, '').replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*$/gm, '').replace(/(`+)[\s\S]*?\1/g, '');
    const issues = [];
    if (/\*\*/.test(body)) issues.push('`**`');
    if (/(^|[^\w*\\])\*(?!\s)[^*\n]+?(?<!\s)\*(?!\*)/m.test(body.replace(/\*\*/g, ''))) issues.push('`*italic*`');
    if (/[—–]/.test(body)) issues.push('em/en dash');
    if (/[①-⑳]/.test(body)) issues.push('circled number');
    if (issues.length) {
      const msg = `${f}: ${issues.join(', ')}`;
      if (MODE === 'full' && LEGACY_EDITORIAL_DOC.test(f)) legacyWarn.push(msg);
      else bad.push(msg);
    }
  }
  const status = !md.length ? 'SKIP' : bad.length ? 'FAIL' : legacyWarn.length ? 'WARN' : 'PASS';
  const detail = bad.length ? bad.join('\n') : legacyWarn.length ? `legacy docs (strict when staged):\n${legacyWarn.join('\n')}` : `${md.length} files (src/content/posts/ excluded)`;
  gate('markdown:korean-style', status, detail);
}

// 6. Tests (--full) ----------------------------------------------------------
if (MODE !== 'full') gate('tests', 'SKIP', '--full only');
else {
  let pkg = null;
  try { pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')); } catch { /* none */ }
  const npmTest = pkg?.scripts?.test && !/no test specified/.test(pkg.scripts.test);
  const hasPytest = (fs.existsSync(path.join(ROOT, 'pytest.ini')) || /\[tool\.pytest/.test((() => { try { return fs.readFileSync(path.join(ROOT, 'pyproject.toml'), 'utf8'); } catch { return ''; } })())) && which('pytest');
  if (!npmTest && !hasPytest) gate('tests', 'SKIP', 'no npm test script or pytest config');
  if (npmTest) {
    const r = sh(IS_WIN ? 'npm.cmd test' : 'npm test', [], { shell: true, timeout: 600000 });
    gate('tests:npm', r.status === 0 ? 'PASS' : 'FAIL', r.status === 0 ? '' : tail(r.out, 12));
  }
  if (hasPytest) {
    const r = runBin(which('pytest'), ['-q'], { timeout: 600000 });
    gate('tests:pytest', r.status === 0 ? 'PASS' : 'FAIL', r.status === 0 ? '' : tail(r.out, 12));
  }
}

// 7. Diff size (observability, warn only) ------------------------------------
if (MODE !== 'full') gate('diff-size', 'SKIP', '--full only');
else {
  const hasHead = sh('git', ['rev-parse', '--verify', '-q', 'HEAD']).status === 0;
  if (!hasHead) gate('diff-size', 'SKIP', 'no commits yet');
  else {
    const r = sh('git', ['diff', '--shortstat', 'HEAD']);
    const n = (r.out.match(/(\d+) insertion/)?.[1] | 0) + (r.out.match(/(\d+) deletion/)?.[1] | 0);
    gate('diff-size', n > MAX_DIFF_LINES ? 'WARN' : 'PASS', `${n} changed lines vs HEAD (warn > ${MAX_DIFF_LINES}: split or justify)`);
  }
}

// Report ---------------------------------------------------------------------
const failed = results.filter((r) => r.status === 'FAIL');
if (AS_JSON) {
  console.log(JSON.stringify({ mode: MODE, root: ROOT, ok: !failed.length, results }, null, 2));
} else {
  console.log(`verify-all (${MODE}) ${ROOT}`);
  console.log('gate                         status  detail');
  for (const r of results) {
    const [first, ...rest] = String(r.detail || '').split('\n');
    console.log(`${r.gate.padEnd(28)} ${r.status.padEnd(6)}  ${first}`);
    for (const l of rest) console.log(`${' '.repeat(37)}${l}`);
  }
  console.log(failed.length ? `\nFAIL: ${failed.map((r) => r.gate).join(', ')}` : '\nALL GATES PASSED');
}
process.exit(failed.length ? 1 : 0);
