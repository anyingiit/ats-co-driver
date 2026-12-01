// Builds the self-contained macOS app bundle:  dist/ATS Co-Driver.app
//
//   Contents/MacOS/ATS Co-Driver              Finder start script -> bundled node -> Resources/app/launcher.mjs
//   Contents/Resources/node/node              Node.js runtime (so users install nothing else)
//   Contents/Resources/app/launcher.mjs       first-start setup + starts the server
//   Contents/Resources/app/server.mjs         the Co-Driver server
//   Contents/Resources/app/tools/{parser,generator}.mjs   map builder (runs once, from the player's own game)
//   Contents/Resources/app/native/*.node      native helpers the map reader needs
//   Contents/Resources/app/web/  maplibre/    the dashboard web app + map library
//   Contents/Resources/app/plugin/ats_codriver.dylib      the game plugin (installed into ATS by the launcher)
//   Contents/Resources/app/piper/             offline voice engine (the voice model is downloaded on first start)
//   Contents/Resources/app/resources/         map-builder reference data
//   Contents/Resources/icon.icns, LICENSE.txt, THIRD-PARTY-NOTICES.txt
//
// Also writes:  dist/Uninstall ATS Co-Driver.command
//               dist/README-macOS.txt
//               dist/ATS-Co-Driver-<version>-macOS.zip
//
// Usage:  PATH="$HOME/.local/node24/bin:$PATH" node build/build-macos.mjs
// Options:
//   --deps <dir>       maps workspace with node_modules (default: ./src)
//   --node <dir>       Node.js 24 distribution to bundle (default: ~/.local/node24)
//   --piper <dir>      Piper runtime directory (default: build/tools/piper-mac)
//   --out <dir>        output directory (default: ./dist)
//   --no-piper         don't bundle Piper (the app then uses the macOS "say" voice)
//   --no-piper-build   don't build Piper from source when build/tools/piper-mac is missing
//   --allow-missing-plugin   put a placeholder in the bundle when build/out/ats_codriver.dylib is missing
//   --no-zip           skip the .zip
//   --keep-app         keep the unpacked dist/ATS Co-Driver.app (default: removed after zipping, so it
//                      never appears as a second copy in Launchpad/Spotlight next to the installed app)
//
// Needs: a maps checkout with "npm install" done (for esbuild and the bundled packages), the built
// native addons (packages/clis/parser/build/Release/*.node), the plugin dylib in build/out, a Node.js
// 24 distribution, and macOS command line tools (sips, iconutil, codesign, ditto).
// The Piper voice engine is built once by build/macos/build-piper.sh (cached in build/tools/piper-mac).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const REL = path.resolve(import.meta.dirname, '..');
const SRC = path.join(REL, 'src');
const TEMPLATES = path.join(REL, 'build', 'macos');
const argv = process.argv.slice(2);
const arg = (name, def) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : def; };
const flag = name => argv.includes('--' + name);

const DEPS = path.resolve(arg('deps', SRC));
const NODE_DIR = path.resolve(arg('node', path.join(os.homedir(), '.local', 'node24')));
const PIPER_DIR = path.resolve(arg('piper', path.join(REL, 'build', 'tools', 'piper-mac')));
const OUT = path.resolve(arg('out', path.join(REL, 'dist')));

const APP_NAME = 'ATS Co-Driver';
const APP = path.join(OUT, APP_NAME + '.app');
const CONTENTS = path.join(APP, 'Contents');
const RESOURCES = path.join(CONTENTS, 'Resources');
const APPDIR = path.join(RESOURCES, 'app');
const EXE = path.join(CONTENTS, 'MacOS', APP_NAME);
const NODE_BIN = path.join(NODE_DIR, 'bin', 'node');
const PLUGIN_SRC = path.join(REL, 'build', 'out', 'ats_codriver.dylib');
const PIPER_SCRIPT = path.join(TEMPLATES, 'build-piper.sh');

const t0 = Date.now();
const warnings = [];
const step = msg => console.log('\n== ' + msg);
const note = msg => console.log('   ' + msg);
const warn = msg => { warnings.push(msg); console.log('   ! ' + msg); };
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(cmd + ' ' + args.join(' ') + ' failed (' + r.status + '):\n' + String(r.stderr || r.stdout).trim());
  return String(r.stdout || '').trim();
};
const tryRun = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  return { ok: r.status === 0, out: String(r.stdout || '') + String(r.stderr || '') };
};
const copyDir = (from, to) => fs.cpSync(from, to, { recursive: true });
const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
};
const du = dir => walk(dir).reduce((sum, f) => sum + fs.statSync(f).size, 0);
const mb = n => (n / 1e6).toFixed(1) + ' MB';
const fileType = f => tryRun('file', ['-b', f]).out.trim();

// The version shown in the app and used in file names comes from launcher.ts (single source of truth).
function readVersion() {
  const launcher = path.join(SRC, 'packages', 'apps', 'codriver', 'launcher.ts');
  if (fs.existsSync(launcher)) {
    const m = /const VERSION = '([^']+)'/.exec(fs.readFileSync(launcher, 'utf8'));
    if (m) return m[1];
  }
  return '1.0.4';
}
const VERSION = readVersion();
const fillTemplate = file => fs.readFileSync(path.join(TEMPLATES, file), 'utf8').split('__VERSION__').join(VERSION);

// ------------------------------------------------------------------ Piper runtime
// The official macOS Piper archives of 2023.11.14-2 are x86_64-only and miss all their .dylib
// files, so build/macos/build-piper.sh builds Piper from source (arm64, self-contained).
function piperProblem(dir) {
  const exe = path.join(dir, 'piper');
  if (!fs.existsSync(exe)) return 'no piper executable';
  if (!fs.existsSync(path.join(dir, 'espeak-ng-data'))) return 'no espeak-ng-data';
  const type = fileType(exe);
  if (type.indexOf('Mach-O') < 0) return 'piper is not a Mach-O executable';
  if (type.indexOf('arm64') < 0) return 'piper is not arm64 (' + type + ')';
  const otool = tryRun('otool', ['-L', exe]);
  if (!otool.ok) return 'cannot read piper dependencies';
  const deps = [];
  for (const line of otool.out.split('\n').slice(1)) {
    const dep = line.trim().split(' ')[0];
    if (dep.indexOf('@rpath/') === 0) deps.push(dep.slice(7));
  }
  for (const dep of deps) {
    if (!fs.existsSync(path.join(dir, dep))) return 'missing ' + dep;
  }
  return null;
}

function resolvePiper() {
  if (flag('no-piper')) { note('Piper skipped (--no-piper)'); return null; }
  const explicit = argv.indexOf('--piper') >= 0;
  let problem = piperProblem(PIPER_DIR);
  if (!problem) { note('using cached Piper: ' + PIPER_DIR); return PIPER_DIR; }
  if (explicit) throw new Error('--piper ' + PIPER_DIR + ': ' + problem);

  if (!flag('no-piper-build')) {
    note('Piper not usable yet (' + problem + '); building it from source once, this takes a few minutes...');
    const r = spawnSync('bash', [PIPER_SCRIPT], { stdio: 'inherit' });
    if (r.status !== 0) warn('Piper source build failed (exit ' + r.status + ')');
    problem = piperProblem(PIPER_DIR);
    if (!problem) return PIPER_DIR;
  }
  warn('Piper is not available (' + problem + '); the app will use the macOS system voice ("say"). ' +
       'Run bash build/macos/build-piper.sh once to add Piper, then build again.');
  return null;
}

// ------------------------------------------------------------------ bundling
async function bundle() {
  const libs = Object.fromEntries(['base', 'io', 'map', 'ui'].map(n => ['@truckermudgeon/' + n, path.join(SRC, 'packages', 'libs', n)]));
  const nm = (...dirs) => [...dirs.map(d => path.join(DEPS, 'packages', d, 'node_modules')), path.join(DEPS, 'packages/libs/map/node_modules'), path.join(DEPS, 'node_modules')].filter(d => fs.existsSync(d));
  const common = {
    bundle: true, platform: 'node', format: 'esm', target: 'node24',
    alias: libs,
    nodePaths: [path.join(DEPS, 'node_modules')],
    external: ['bufferutil', 'utf-8-validate', '*.node'],
    // CommonJS packages inside an ES module bundle need a require function
    banner: { js: "import { createRequire as __codriverRequire } from 'node:module'; const require = __codriverRequire(import.meta.url);" },
    legalComments: 'none', logLevel: 'warning', metafile: true, minify: false, sourcemap: false,
  };
  const require = createRequire(path.join(DEPS, 'package.json'));
  const esbuild = require('esbuild');
  const entries = [
    ['launcher', path.join(SRC, 'packages/apps/codriver/launcher.ts'), path.join(APPDIR, 'launcher.mjs'), nm()],
    ['server', path.join(SRC, 'packages/apps/codriver/server.ts'), path.join(APPDIR, 'server.mjs'), nm('apis/navigation')],
    ['parser', path.join(SRC, 'packages/clis/parser/index.ts'), path.join(APPDIR, 'tools', 'parser.mjs'), nm('clis/parser')],
    ['generator', path.join(SRC, 'packages/clis/generator/index.ts'), path.join(APPDIR, 'tools', 'generator.mjs'), nm('clis/generator')],
  ];
  for (const entry of entries) {
    if (!fs.existsSync(entry[1])) throw new Error('missing entry point: ' + entry[1]);
  }
  const bundledPackages = new Map();
  for (const entry of entries) {
    const r = await esbuild.build({ ...common, nodePaths: entry[3], entryPoints: [entry[1]], outfile: entry[2] });
    for (const input of Object.keys(r.metafile.inputs)) {
      const norm = input.split(String.fromCharCode(92)).join('/');
      const m = norm.match(new RegExp('^(.*node_modules)/((?:@[^/]+/)?[^/]+)/'));
      if (m) bundledPackages.set(m[2], path.resolve(process.cwd(), m[1], m[2]));
    }
    note('bundled ' + entry[0] + ': ' + mb(fs.statSync(entry[2]).size));
  }
  return bundledPackages;
}

function copyAssets() {
  const web = path.join(SRC, 'packages/apps/codriver/web');
  if (!fs.existsSync(web)) throw new Error('missing web assets: ' + web);
  copyDir(web, path.join(APPDIR, 'web'));

  const resources = path.join(SRC, 'packages/clis/generator/resources');
  if (!fs.existsSync(resources)) throw new Error('missing generator resources: ' + resources);
  copyDir(resources, path.join(APPDIR, 'resources'));

  fs.mkdirSync(path.join(APPDIR, 'maplibre'), { recursive: true });
  for (const f of ['maplibre-gl.js', 'maplibre-gl.css']) {
    const from = path.join(DEPS, 'node_modules/maplibre-gl/dist', f);
    if (!fs.existsSync(from)) throw new Error('missing MapLibre file: ' + from + ' (run npm install in ' + DEPS + ')');
    fs.copyFileSync(from, path.join(APPDIR, 'maplibre', f));
  }

  fs.mkdirSync(path.join(APPDIR, 'native'), { recursive: true });
  for (const f of ['cityhash.node', 'gdeflate.node']) {
    const from = path.join(DEPS, 'packages/clis/parser/build/Release', f);
    if (!fs.existsSync(from)) throw new Error('missing native addon: ' + from + ' (build the parser addons first)');
    fs.copyFileSync(from, path.join(APPDIR, 'native', f));
  }

  // the game plugin (x86_64, loaded by the x86_64 game under Rosetta)
  fs.mkdirSync(path.join(APPDIR, 'plugin'), { recursive: true });
  const pluginDst = path.join(APPDIR, 'plugin', 'ats_codriver.dylib');
  if (fs.existsSync(PLUGIN_SRC)) {
    fs.copyFileSync(PLUGIN_SRC, pluginDst);
    note('plugin: ' + fileType(PLUGIN_SRC));
  } else if (flag('allow-missing-plugin')) {
    fs.writeFileSync(pluginDst, 'PLACEHOLDER - build src/plugin first (make -C src/plugin)\n');
    warn('build/out/ats_codriver.dylib is missing: using a placeholder (the game plugin will not load).');
  } else {
    throw new Error('missing game plugin: ' + PLUGIN_SRC + '\nBuild it first (make -C src/plugin), or pass --allow-missing-plugin for a build without it.');
  }

  const piper = resolvePiper();
  if (piper) {
    copyDir(piper, path.join(APPDIR, 'piper'));
    note('piper: ' + fileType(path.join(piper, 'piper')));
  }

  // the Node.js runtime the launcher, the server and the tools all run on
  fs.mkdirSync(path.join(RESOURCES, 'node'), { recursive: true });
  if (!fs.existsSync(NODE_BIN)) throw new Error('missing Node.js binary: ' + NODE_BIN + '\nPass --node <node-distribution-dir>.');
  fs.copyFileSync(NODE_BIN, path.join(RESOURCES, 'node', 'node'));
  fs.chmodSync(path.join(RESOURCES, 'node', 'node'), 0o755);
  const nodeLicense = path.join(NODE_DIR, 'LICENSE');
  if (fs.existsSync(nodeLicense)) fs.copyFileSync(nodeLicense, path.join(RESOURCES, 'node', 'LICENSE'));
  const nodeType = fileType(NODE_BIN);
  if (nodeType.indexOf('arm64') < 0) warn('bundled Node.js is not arm64: ' + nodeType);
  note('node: ' + nodeType);
}

function writeIcon() {
  // icon-1024.png is a clean full-bleed square raster of site/assets/icon.svg. raw.png is the
  // Windows-side montage (the real 256 px icon sits in the top-left corner of a 600 px canvas),
  // so it must not be used directly as a macOS icon source.
  const png = path.join(REL, 'build', 'icon', 'icon-1024.png');
  if (!fs.existsSync(png)) { warn('build/icon/icon-1024.png is missing: the app has no icon'); return; }
  const iconsetRoot = path.join(OUT, '.iconset');
  const iconset = path.join(iconsetRoot, 'icon.iconset');
  fs.rmSync(iconsetRoot, { recursive: true, force: true });
  fs.mkdirSync(iconset, { recursive: true });
  for (const size of [16, 32, 128, 256, 512]) {
    for (const variant of [['', 1], ['@2x', 2]]) {
      const px = String(size * variant[1]);
      run('sips', ['-z', px, px, png, '--out', path.join(iconset, 'icon_' + size + 'x' + size + variant[0] + '.png')]);
    }
  }
  const icns = path.join(RESOURCES, 'icon.icns');
  run('iconutil', ['-c', 'icns', iconset, '-o', icns]);
  fs.rmSync(iconsetRoot, { recursive: true, force: true });
  note('icon: ' + mb(fs.statSync(icns).size));
}

function writeLicenses(bundledPackages) {
  fs.copyFileSync(path.join(SRC, 'LICENSE'), path.join(RESOURCES, 'LICENSE.txt'));
  const licenseText = dir => {
    for (const f of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license', 'LICENCE', 'COPYING']) {
      const p = path.join(dir, f);
      if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8').trim();
    }
    return null;
  };
  const notices = [
    'ATS Co-Driver - third-party software notices',
    '=============================================',
    '',
    'ATS Co-Driver is free software under the GNU General Public License v3 or later (LICENSE.txt).',
    'Source code: see the project page. It builds on truckermudgeon/maps (GPL-3.0-or-later).',
    '',
    'Not affiliated with or endorsed by SCS Software. American Truck Simulator is a trademark of SCS Software.',
    'No game data is included: the map is built on your Mac from your own copy of the game.',
    'The voice model (Piper "Amy") is downloaded on first start from the Piper voice library (rhasspy/piper-voices).',
    'app/resources: Natural Earth data (public domain, naturalearthdata.com) and files from truckermudgeon/maps.',
    '',
  ];
  const add = (name, version, license, text) => notices.push('-'.repeat(78), name + (version ? ' ' + version : '') + ' - ' + (license || 'see package'), '', text || '(license text not included in the package)', '');
  const nodeLicense = path.join(RESOURCES, 'node', 'LICENSE');
  if (fs.existsSync(nodeLicense)) add('Node.js', process.version, 'MIT and others', fs.readFileSync(nodeLicense, 'utf8').slice(0, 4000) + '\n[... full text in Resources/node/LICENSE]');
  const piperLicense = path.join(APPDIR, 'piper', 'LICENSE.md');
  if (fs.existsSync(piperLicense)) add('Piper (rhasspy/piper)', '1.2.0, built from source', 'MIT', fs.readFileSync(piperLicense, 'utf8'));
  else notices.push('-'.repeat(78), 'Piper (rhasspy/piper) 1.2.0 - MIT', '', 'https://github.com/rhasspy/piper', '');
  add('piper-phonemize', '1.2.0', 'MIT', 'https://github.com/rhasspy/piper-phonemize');
  add('eSpeak NG', '1.52.0 (bundled with Piper)', 'GPL-3.0-or-later', 'https://github.com/espeak-ng/espeak-ng');
  add('ONNX Runtime', '1.14.1', 'MIT', 'https://github.com/microsoft/onnxruntime');
  try {
    const maplibre = JSON.parse(fs.readFileSync(path.join(DEPS, 'node_modules/maplibre-gl/package.json'), 'utf8'));
    add('MapLibre GL JS', maplibre.version, 'BSD-3-Clause', licenseText(path.join(DEPS, 'node_modules/maplibre-gl')));
  } catch { /* notices are best effort */ }
  for (const entry of [...bundledPackages].sort()) {
    let pkg = {};
    try { pkg = JSON.parse(fs.readFileSync(path.join(entry[1], 'package.json'), 'utf8')); } catch { /* no package.json */ }
    add(entry[0], pkg.version, typeof pkg.license === 'string' ? pkg.license : pkg.license && pkg.license.type, licenseText(entry[1]));
  }
  fs.writeFileSync(path.join(RESOURCES, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n'));
}

function signApp() {
  // Sign the loose Mach-O files first; the bundle signature then covers the app shell.
  const machos = walk(APP).filter(f => !fs.lstatSync(f).isSymbolicLink() && fileType(f).indexOf('Mach-O') >= 0);
  for (const f of machos) {
    const r = tryRun('codesign', ['--force', '--sign', '-', f]);
    if (!r.ok) throw new Error('codesign failed for ' + f + ':\n' + r.out);
  }
  note('signed ' + machos.length + ' Mach-O files');
  run('codesign', ['--force', '--deep', '--sign', '-', APP]);
  run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', APP]);
  note('codesign -v --deep --strict: OK');
}

function makeZip() {
  if (flag('no-zip')) { note('zip skipped (--no-zip)'); return null; }
  const zip = path.join(OUT, 'ATS-Co-Driver-' + VERSION + '-macOS.zip');
  fs.rmSync(zip, { force: true });
  const stageRoot = path.join(OUT, '.zip-stage');
  const stage = path.join(stageRoot, 'ATS Co-Driver ' + VERSION);
  fs.rmSync(stageRoot, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });
  // clonefile (copy-on-write) keeps this instant and space-free on APFS
  const cloned = tryRun('cp', ['-cR', APP, path.join(stage, APP_NAME + '.app')]);
  if (!cloned.ok) copyDir(APP, path.join(stage, APP_NAME + '.app'));
  fs.copyFileSync(path.join(OUT, 'Uninstall ATS Co-Driver.command'), path.join(stage, 'Uninstall ATS Co-Driver.command'));
  fs.chmodSync(path.join(stage, 'Uninstall ATS Co-Driver.command'), 0o755);
  fs.copyFileSync(path.join(OUT, 'README-macOS.txt'), path.join(stage, 'README-macOS.txt'));
  run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', stage, zip]);
  fs.rmSync(stageRoot, { recursive: true, force: true });
  note('zip: ' + path.relative(REL, zip) + ' (' + mb(fs.statSync(zip).size) + ')');
  return zip;
}

function report() {
  step('Done');
  const zip = path.join(OUT, 'ATS-Co-Driver-' + VERSION + '-macOS.zip');
  if (fs.existsSync(APP)) {
    const parts = [
      ['node', path.join(RESOURCES, 'node')],
      ['app', APPDIR],
      ['piper', path.join(APPDIR, 'piper')],
      ['web', path.join(APPDIR, 'web')],
    ].filter(part => fs.existsSync(part[1])).map(part => part[0] + ' ' + mb(du(part[1])));
    console.log('   ' + path.relative(REL, APP) + '  ' + mb(du(APP)) + ' (' + parts.join(', ') + ')');
    console.log('   plugin: ' + fileType(path.join(APPDIR, 'plugin', 'ats_codriver.dylib')));
    console.log('   node:   ' + fileType(path.join(RESOURCES, 'node', 'node')));
  }
  if (fs.existsSync(zip)) console.log('   zip:    ' + path.relative(REL, zip) + '  ' + mb(fs.statSync(zip).size));
  if (warnings.length) {
    console.log('');
    console.log('   Warnings:');
    for (const w of warnings) console.log('   ! ' + w);
  }
  console.log('');
  console.log('   built in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
}

async function main() {
  console.log('ATS Co-Driver ' + VERSION + ' - macOS build');
  console.log('   source: ' + SRC);
  console.log('   node:   ' + NODE_DIR);
  console.log('   output: ' + OUT);
  if (!fs.existsSync(path.join(DEPS, 'node_modules', 'esbuild'))) throw new Error('esbuild not found in ' + DEPS + '/node_modules - run "npm install" in ' + DEPS + ', or pass --deps <maps checkout>');
  if (!fs.existsSync(NODE_BIN)) throw new Error('missing bundled Node.js: ' + NODE_BIN);

  step('Cleaning ' + path.relative(REL, APP));
  fs.rmSync(APP, { recursive: true, force: true });
  fs.rmSync(path.join(OUT, 'ATS-Co-Driver-' + VERSION + '-macOS.zip'), { force: true });
  fs.rmSync(path.join(OUT, 'Uninstall ATS Co-Driver.command'), { force: true });
  fs.mkdirSync(path.join(APPDIR, 'tools'), { recursive: true });
  fs.mkdirSync(path.join(CONTENTS, 'MacOS'), { recursive: true });

  step('Bundling TypeScript entry points');
  const bundledPackages = await bundle();

  step('Copying assets');
  copyAssets();

  step('Writing app bundle');
  fs.writeFileSync(path.join(CONTENTS, 'Info.plist'), fillTemplate('Info.plist'));
  fs.writeFileSync(path.join(CONTENTS, 'PkgInfo'), 'APPL????');
  writeIcon();
  fs.writeFileSync(EXE, fs.readFileSync(path.join(TEMPLATES, 'launcher.sh'), 'utf8'));
  fs.chmodSync(EXE, 0o755);
  writeLicenses(bundledPackages);

  step('Signing (ad-hoc) and verifying');
  signApp();
  run('plutil', ['-lint', path.join(CONTENTS, 'Info.plist')]);
  note('Info.plist: OK');
  if (fs.existsSync(path.join(APPDIR, 'piper', 'piper'))) {
    const piperHelp = tryRun(path.join(APPDIR, 'piper', 'piper'), ['--help']);
    if (piperHelp.ok) note('bundled piper: runs');
    else warn('bundled piper does not run: ' + piperHelp.out.split('\n')[0]);
  }

  step('Writing uninstaller and README');
  const uninstaller = path.join(OUT, 'Uninstall ATS Co-Driver.command');
  fs.writeFileSync(uninstaller, fs.readFileSync(path.join(TEMPLATES, 'uninstall.command'), 'utf8'));
  fs.chmodSync(uninstaller, 0o755);
  const readme = path.join(OUT, 'README-macOS.txt');
  fs.writeFileSync(readme, fillTemplate('README-macOS.txt'));
  note(path.relative(REL, uninstaller));
  note(path.relative(REL, readme));

  step('Zipping');
  makeZip();

  // The unpacked .app is a build product, not an installed application. Remove it by default so a
  // development build never shows up as a second "ATS Co-Driver" next to the copy the user actually
  // installed (the .zip is the deliverable). Use --keep-app when a test needs the bundle in place.
  if (flag('keep-app')) {
    note('kept the unpacked app (--keep-app): ' + path.relative(REL, APP));
  } else {
    fs.rmSync(APP, { recursive: true, force: true });
    note('removed the unpacked app; the .zip is the deliverable (use --keep-app to keep it)');
  }
  fs.writeFileSync(path.join(OUT, '.metadata_never_index'), '');

  report();
}

await main();
