// platform.ts — the places where ATS Co-Driver depends on the operating system.
//
// Everything else (telemetry, routing, map tiles, dashboards) is plain Node.js and runs unchanged.
// This module keeps the Windows behaviour exactly as it was and gives macOS the native equivalent:
//
//   user data     Windows %LOCALAPPDATA%\ATS Co-Driver       macOS ~/Library/Application Support/ATS Co-Driver
//   game docs     Windows Documents\American Truck Simulator macOS ~/Library/Application Support/American Truck Simulator
//   game plugin   Windows <game>\bin\win_x64\plugins\*.dll   macOS <game>/American Truck Simulator.app/Contents/MacOS/plugins/*.dylib
//   plugin        Windows nothing needed                     macOS xattr -d com.apple.quarantine + codesign -f -s -
//   game running  Windows tasklist                           macOS pgrep -x amtrucks
//   browser       Windows cmd /c start                       macOS open <url>
//   PC voice      Windows Piper + System.Speech (PowerShell) macOS Piper + afplay, else the built-in say + afplay
//
// Copyright (C) ATS Co-Driver contributors. GNU GPL v3 or later (see LICENSE).

import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type Log = (...a: unknown[]) => void;

/** No-op logger used as the default for the optional log parameters. */
const noop: Log = () => undefined;

export const isMac = process.platform === 'darwin';
export const isWindows = process.platform === 'win32';
/** How the user's own system voice is called in messages. */
export const nativeVoiceLabel = (): string =>
  isMac ? 'macOS voice' : 'Windows voice';

const ATS_APP_ID = '270880';

// ------------------------------------------------------------------ user folders

/** The user data folder the launcher passes to the server as CODRIVER_HOME. */
export function userDataDir(): string {
  if (process.env.CODRIVER_HOME) return process.env.CODRIVER_HOME;
  if (isMac)
    return path.join(
      os.homedir(),
      'Library',
      'Application Support',
      'ATS Co-Driver',
    );
  return path.join(
    process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'),
    'ATS Co-Driver',
  );
}

/** "Documents" may be redirected (OneDrive, another drive) on Windows: ask Windows where it really is. */
export function documentsDir(): string {
  if (!isWindows) return path.join(os.homedir(), 'Documents');
  try {
    const out = execFileSync(
      'reg',
      [
        'query',
        'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders',
        '/v',
        'Personal',
      ],
      { encoding: 'utf8' },
    );
    const m = /Personal\s+REG_\w+\s+(.+)/.exec(out);
    if (m)
      return m[1]
        .trim()
        .replace(/%([^%]+)%/g, (_x, v: string) => process.env[v] ?? '');
  } catch {
    /* fall back */
  }
  return path.join(os.homedir(), 'Documents');
}

/** The game's own user folder (game.log.txt, profiles, controls files). */
export function defaultGameDocs(): string {
  if (isMac)
    return path.join(
      os.homedir(),
      'Library',
      'Application Support',
      'American Truck Simulator',
    );
  return path.join(documentsDir(), 'American Truck Simulator');
}

// ------------------------------------------------------------------ finding the game

/** A game folder: base_map.scs plus the native game layout (macOS .app bundle / Windows bin\win_x64). */
export function isAtsDir(d?: string): boolean {
  if (!d || !fs.existsSync(path.join(d, 'base_map.scs'))) return false;
  if (isMac)
    return fs.existsSync(
      path.join(
        d,
        'American Truck Simulator.app',
        'Contents',
        'MacOS',
        'amtrucks',
      ),
    );
  return fs.existsSync(path.join(d, 'bin', 'win_x64'));
}

/** Well-known Steam install locations, tried after the Steam library lookup. */
export function steamGameDirGuesses(): string[] {
  if (isMac)
    return [
      path.join(
        os.homedir(),
        'Library',
        'Application Support',
        'Steam',
        'steamapps',
        'common',
        'American Truck Simulator',
      ),
    ];
  return [
    'C:\\Program Files (x86)\\Steam\\steamapps\\common\\American Truck Simulator',
    'C:\\Program Files\\Steam\\steamapps\\common\\American Truck Simulator',
  ];
}

/**
 * Saved folder -> Steam library lookup (steam-locate, which works on macOS too; failures are not
 * fatal) -> well-known locations. Returns null when the game was not found (the setup page lets the
 * player pick the folder by hand).
 */
export async function findGameDir(
  savedDir?: string,
  log: Log = noop,
): Promise<string | null> {
  if (isAtsDir(savedDir)) return savedDir!;
  try {
    const { findSteamAppSync } = await import('steam-locate');
    const app = findSteamAppSync(ATS_APP_ID);
    if (app.isInstalled && isAtsDir(app.installDir)) return app.installDir!;
  } catch (e) {
    log('steam lookup:', e instanceof Error ? e.message : e);
  }
  for (const guess of steamGameDirGuesses()) if (isAtsDir(guess)) return guess;
  return null;
}

// ------------------------------------------------------------------ the game plugin

export function pluginArtifactName(): string {
  return isWindows ? 'ats_codriver.dll' : 'ats_codriver.dylib';
}

/** Where the game loads plugins from. */
export function pluginInstallDir(gameDir: string): string {
  if (isMac)
    return path.join(
      gameDir,
      'American Truck Simulator.app',
      'Contents',
      'MacOS',
      'plugins',
    );
  return path.join(gameDir, 'bin', 'win_x64', 'plugins');
}

export function pluginInstallPath(gameDir: string): string {
  return path.join(pluginInstallDir(gameDir), pluginArtifactName());
}

/**
 * macOS only: the game refuses unsigned libraries, and a copied file may carry the quarantine flag,
 * so clear it and ad-hoc sign the installed copy. Best-effort: the plugin was written by this
 * program, so there is normally nothing to fix.
 */
export function finalizePluginInstall(dst: string, log: Log = noop): void {
  if (!isMac) return;
  try {
    execFileSync('xattr', ['-d', 'com.apple.quarantine', dst], {
      stdio: 'pipe',
    });
  } catch {
    /* no quarantine attribute: fine */
  }
  try {
    execFileSync('codesign', ['-f', '-s', '-', dst], { stdio: 'pipe' });
  } catch (e) {
    log('codesign failed:', e instanceof Error ? e.message : e);
  }
}

/** Line ending of plugin-paths.txt: the Windows notepad-friendly CRLF, newline elsewhere. */
export function pluginListNewline(): string {
  return isWindows ? '\r\n' : '\n';
}

// ------------------------------------------------------------------ game state & controls files

/** Is the game running? (it rewrites its profile files on exit, so patch them only while it is closed) */
export function gameRunning(): boolean {
  try {
    if (isMac) {
      execFileSync('pgrep', ['-x', 'amtrucks'], { stdio: 'pipe' });
      return true;
    }
    return /amtrucks\.exe/i.test(
      execFileSync('tasklist', ['/FI', 'IMAGENAME eq amtrucks.exe', '/NH'], {
        encoding: 'utf8',
      }),
    );
  } catch {
    return false;
  }
}

/**
 * The game's controls files: local profiles (profiles/<id>/controls.sii) and Steam cloud profiles
 * (steam_profiles/<id>/controls.sii). The native macOS game writes controls_osx.sii; controls.sii
 * may still be there from an imported profile, so both names are patched on macOS.
 */
export function controlsFiles(gameDocs: string): string[] {
  const names = isMac ? ['controls.sii', 'controls_osx.sii'] : ['controls.sii'];
  const files: string[] = [];
  for (const dir of ['profiles', 'steam_profiles']) {
    try {
      for (const p of fs.readdirSync(path.join(gameDocs, dir))) {
        for (const n of names) {
          const f = path.join(gameDocs, dir, p, n);
          if (fs.existsSync(f)) files.push(f);
        }
      }
    } catch {
      /* no such folder */
    }
  }
  return files;
}

// ------------------------------------------------------------------ opening things

/** Open a URL in the default browser (CODRIVER_NO_BROWSER disables it, for tests). */
export function openBrowser(url: string): void {
  if (process.env.CODRIVER_NO_BROWSER) return;
  try {
    if (isMac) {
      spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
      return;
    }
    spawn('cmd.exe', ['/c', 'start', '', url], {
      windowsHide: true,
      detached: true,
      stdio: 'ignore',
    }).unref();
  } catch {
    /* the URL is printed in the log too */
  }
}

/** Show a folder in the file manager (Finder on macOS, Explorer on Windows). */
export function openFolder(dir: string): void {
  try {
    if (isMac) {
      spawn('open', [dir], { stdio: 'ignore', detached: true }).unref();
      return;
    }
    spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' }).unref();
  } catch {
    /* ignore */
  }
}

// ------------------------------------------------------------------ Piper voice engine (both platforms)

/** The Piper executable: shipped with the program, overridable for tests (CODRIVER_PIPER_EXE). */
export function piperExePath(programDir: string): string {
  if (process.env.CODRIVER_PIPER_EXE) return process.env.CODRIVER_PIPER_EXE;
  return path.join(programDir, 'piper', isMac ? 'piper' : 'piper.exe');
}

export interface VoicePrefs {
  /** settings.voice.pcVoice: '' = best available, 'Piper: <model>' or a system voice name */
  pcVoice: string;
  /** settings.voice.rate, -10..10 (0 = normal) */
  rate: number;
  /** settings.voice.volume, 0..100 */
  volume: number;
}

export interface PcTts {
  /** every choice for the Settings UI: Piper voices first ("Piper: <model>"), then the system voices */
  listVoices(): string[];
  /** re-read the system voice list (Windows PowerShell process / macOS say) */
  refreshVoices(): void;
  /** speak; urgent cuts off whatever is being spoken (a turn right now beats an old hint) */
  speak(text: string, urgent: boolean, prefs: VoicePrefs): void;
}

/** Piper's length_scale from the settings rate: 0 = normal, +10 is about 1.7x faster. */
const piperLengthScale = (rate: number) =>
  Math.round((1 - rate * 0.04) * 100) / 100;

/**
 * Piper: a process stays running; each line of text becomes a .wav whose path it prints on stdout.
 * The wav is volume-scaled in place (wavPrepare) and handed to the platform's player; while a wav
 * plays, new ones queue up (an urgent one clears the queue and cuts in).
 */
function createPiperEngine(opts: {
  exe: string;
  voiceDir: string;
  outDir: string;
  play: (file: string) => void;
  log: Log;
}) {
  const { exe, voiceDir, outDir, play, log } = opts;
  fs.mkdirSync(outDir, { recursive: true });
  const models = (): string[] => {
    try {
      return fs.existsSync(exe)
        ? fs
            .readdirSync(voiceDir)
            .filter(f => f.endsWith('.onnx'))
            .map(f => f.replace(/\.onnx$/, ''))
        : [];
    } catch {
      return [];
    }
  };
  let piper: {
    proc: ChildProcess;
    model: string;
    lengthScale: number;
    waiting: ((file: string) => void)[];
    buf: string;
  } | null = null;
  function piperProc(model: string, lengthScale: number) {
    if (
      piper?.model === model &&
      piper.lengthScale === lengthScale &&
      piper.proc.exitCode == null
    )
      return piper;
    piper?.proc.kill();
    const proc = spawn(
      exe,
      [
        '--model',
        path.join(voiceDir, model + '.onnx'),
        '--output_dir',
        outDir,
        '--length_scale',
        String(lengthScale),
        '--quiet',
      ],
      {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
        cwd: path.dirname(exe),
      },
    );
    const p = {
      proc,
      model,
      lengthScale,
      waiting: [] as ((file: string) => void)[],
      buf: '',
    };
    // Piper prints the path of every finished .wav on its own line
    proc.stdout?.on('data', (d: Buffer) => {
      p.buf += d.toString('utf8');
      let i: number;
      while ((i = p.buf.indexOf('\n')) >= 0) {
        const file = p.buf.slice(0, i).trim();
        p.buf = p.buf.slice(i + 1);
        if (file.endsWith('.wav')) p.waiting.shift()?.(file);
      }
    });
    proc.stdin?.on('error', () => undefined); // the process died: the exit handler below resolves the waiters
    proc.on('error', (e: Error) => {
      log('piper:', e.message);
      for (const w of p.waiting.splice(0)) w('');
      if (piper === p) piper = null;
    });
    proc.on('exit', () => {
      if (piper === p) piper = null;
      for (const w of p.waiting.splice(0)) w('');
    });
    piper = p;
    return p;
  }
  function synth(
    text: string,
    model: string,
    lengthScale: number,
  ): Promise<string> {
    const p = piperProc(model, lengthScale);
    return new Promise(res => {
      p.waiting.push(res);
      p.proc.stdin?.write(text.replace(/\s+/g, ' ') + '\n');
    });
  }
  // volume: scale the 16-bit samples of the .wav; returns its duration in ms
  function wavPrepare(file: string, volumePct: number) {
    const buf = fs.readFileSync(file);
    let off = 12,
      dataAt = -1,
      dataLen = 0,
      byteRate = 44100;
    while (off + 8 <= buf.length) {
      const id = buf.toString('ascii', off, off + 4),
        len = buf.readUInt32LE(off + 4);
      if (id === 'fmt ') byteRate = buf.readUInt32LE(off + 16);
      if (id === 'data') {
        dataAt = off + 8;
        dataLen = Math.min(len, buf.length - dataAt);
        break;
      }
      off += 8 + len;
    }
    if (dataAt < 0) return 0;
    const k = Math.max(0, Math.min(1.5, volumePct / 100));
    if (k !== 1) {
      for (let i = dataAt; i + 1 < dataAt + dataLen; i += 2)
        buf.writeInt16LE(
          Math.max(-32768, Math.min(32767, Math.round(buf.readInt16LE(i) * k))),
          i,
        );
      fs.writeFileSync(file, buf);
    }
    return (dataLen / byteRate) * 1000;
  }
  // play queue: messages wait for the one being spoken; urgent ones cut in
  let playingUntil = 0,
    playQueue: string[] = [],
    playTimer: NodeJS.Timeout | undefined;
  function playWav(file: string, volume: number) {
    const ms = wavPrepare(file, volume);
    play(file);
    playingUntil = Date.now() + ms;
    clearTimeout(playTimer);
    playTimer = setTimeout(() => {
      const next = playQueue.shift();
      if (next) playWav(next, volume);
    }, ms + 250);
    setTimeout(() => fs.rm(file, { force: true }, () => undefined), ms + 15000);
  }
  let gen = 0;
  function speak(
    text: string,
    urgent: boolean,
    model: string,
    rate: number,
    volume: number,
  ) {
    const g = urgent ? ++gen : gen;
    void synth(text, model, piperLengthScale(rate)).then(file => {
      if (!file) return;
      if (g !== gen) return; // a newer urgent message superseded this one
      if (urgent) {
        playQueue = [];
        playWav(file, volume);
      } else if (Date.now() < playingUntil) playQueue.push(file);
      else playWav(file, volume);
    });
  }
  return { models, speak };
}

// ------------------------------------------------------------------ Windows PC voice

/**
 * A long-running PowerShell owns System.Speech (the voice) and plays Piper's .wav files. Same script
 * and protocol as the Windows-only version of Co-Driver always had: one JSON line per command.
 */
const PC_TTS_SCRIPT = [
  'Add-Type -AssemblyName System.Speech',
  '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  '$sp = New-Object System.Media.SoundPlayer',
  '[Console]::InputEncoding = [Text.Encoding]::UTF8',
  'while (($line = [Console]::In.ReadLine()) -ne $null) {',
  '  try {',
  '    $m = $line | ConvertFrom-Json',
  "    if ($m.cmd -eq 'voices') { ($s.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name }) -join '|' | Write-Output; continue }",
  "    if ($m.cmd -eq 'play') { $s.SpeakAsyncCancelAll(); $sp.Stop(); $sp.SoundLocation = [string]$m.file; $sp.Load(); $sp.Play(); continue }",
  "    if ($m.cmd -eq 'stop') { $s.SpeakAsyncCancelAll(); $sp.Stop(); continue }",
  '    if ($m.voice) { try { $s.SelectVoice($m.voice) } catch {} }',
  '    $s.Rate = [int]$m.rate; $s.Volume = [int]$m.volume',
  '    if ($m.urgent) { $s.SpeakAsyncCancelAll(); $sp.Stop() }',
  '    [void]$s.SpeakAsync([string]$m.text)',
  '  } catch {}',
  '}',
].join('\n');

function createWindowsTts(opts: {
  piperExe: string;
  voiceDir: string;
  outDir: string;
  log: Log;
}): PcTts {
  let pcTts: ChildProcess | null = null;
  let windowsVoices: string[] = [];
  function pcTtsProc() {
    if (pcTts && pcTts.exitCode == null) return pcTts;
    pcTts = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', PC_TTS_SCRIPT],
      { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true },
    );
    pcTts.stdout?.on('data', (d: Buffer) => {
      const t = d.toString('utf8').trim();
      if (t) windowsVoices = t.split('|').filter(Boolean);
    });
    pcTts.on('error', (e: Error) => {
      opts.log('powershell voice:', e.message);
      pcTts = null;
    });
    pcTts.on('exit', () => {
      pcTts = null;
    });
    pcTts.stdin?.write(JSON.stringify({ cmd: 'voices' }) + '\n');
    return pcTts;
  }
  const pcSend = (m: unknown) => {
    try {
      pcTtsProc().stdin?.write(JSON.stringify(m) + '\n');
    } catch {
      /* ignore */
    }
  };
  const piper = createPiperEngine({
    exe: opts.piperExe,
    voiceDir: opts.voiceDir,
    outDir: opts.outDir,
    play: file => pcSend({ cmd: 'play', file }),
    log: opts.log,
  });
  pcTtsProc(); // start now, so the installed voices are known
  // '' = best available: the first Piper voice, else the default Windows voice
  function choice(pcVoice: string): { piper?: string; windows?: string } {
    if (
      pcVoice.startsWith('Piper: ') &&
      piper.models().includes(pcVoice.slice(7))
    )
      return { piper: pcVoice.slice(7) };
    if (pcVoice && !pcVoice.startsWith('Piper: ')) return { windows: pcVoice };
    const first = piper.models()[0];
    return first ? { piper: first } : {};
  }
  return {
    listVoices: () => [
      ...piper.models().map(m => 'Piper: ' + m),
      ...windowsVoices,
    ],
    refreshVoices: () => pcSend({ cmd: 'voices' }),
    speak(text, urgent, prefs) {
      const c = choice(prefs.pcVoice);
      if (c.piper) piper.speak(text, urgent, c.piper, prefs.rate, prefs.volume);
      else
        pcSend({
          text,
          urgent,
          rate: prefs.rate,
          volume: prefs.volume,
          voice: c.windows,
        });
    },
  };
}

// ------------------------------------------------------------------ macOS PC voice

/**
 * "say -v ?" lines look like:  Samantha            en_US    # Hello! My name is Samantha.
 * Long names ("Grandma (English (US))") are not padded, so the locale is simply the last word
 * before the "#" comment.
 */
function parseSayVoices(out: string): string[] {
  const names: string[] = [];
  for (const line of out.split(/\r?\n/)) {
    const m = /^(.*?)\s+([a-z]{2,3}[_-][A-Za-z]{2,4})\s*$/.exec(
      line.replace(/\s*#.*$/, ''),
    );
    if (!m) continue;
    const name = m[1].trim();
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

/**
 * macOS system voice fallback: one "say" at a time, played through afplay (which gives the volume
 * setting); a queue keeps messages in order and urgent ones kill the current line and cut in.
 */
function createMacSayQueue(opts: { outDir: string; log: Log }) {
  const { outDir, log } = opts;
  let queue: { text: string; prefs: VoicePrefs }[] = [];
  let current: ChildProcess | null = null;
  let busy = false;
  let gen = 0;
  let seq = 0;

  function run(
    cmd: string,
    args: string[],
  ): Promise<{ code: number; stderr: string }> {
    return new Promise(resolve => {
      let stderr = '';
      let p: ChildProcess;
      try {
        p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      } catch (e) {
        resolve({ code: -1, stderr: String(e) });
        return;
      }
      current = p;
      p.stderr?.on('data', d => {
        stderr += String(d);
      });
      p.on('error', e => {
        current = null;
        resolve({ code: -1, stderr: stderr + String(e) });
      });
      p.on('exit', code => {
        current = null;
        resolve({ code: code ?? -1, stderr });
      });
    });
  }

  async function utter(text: string, prefs: VoicePrefs, myGen: number) {
    const file = path.join(
      outDir,
      'say-' + process.pid + '-' + seq++ + '.aiff',
    );
    const rate = Math.round(160 + prefs.rate * 15); // settings rate -10..10 -> about 10..310 words per minute
    const voice =
      prefs.pcVoice && !prefs.pcVoice.startsWith('Piper: ')
        ? prefs.pcVoice
        : '';
    let r = await run('say', [
      ...(voice ? ['-v', voice] : []),
      '-r',
      String(rate),
      '-o',
      file,
      '--',
      text,
    ]);
    if (r.code !== 0 && voice) {
      log('voice:', r.stderr.trim().slice(0, 200) || 'say failed');
      r = await run('say', ['-r', String(rate), '-o', file, '--', text]); // the selected voice may be gone
    }
    if (myGen === gen && r.code === 0) {
      const volume = Math.max(0, Math.min(100, prefs.volume)) / 100;
      await run('afplay', ['-v', volume.toFixed(2), file]);
    }
    fs.rm(file, { force: true }, () => undefined);
  }

  async function pump() {
    if (busy) return;
    busy = true;
    try {
      while (queue.length) {
        const item = queue.shift()!;
        await utter(item.text, item.prefs, gen);
      }
    } finally {
      busy = false;
    }
  }

  function speak(text: string, urgent: boolean, prefs: VoicePrefs) {
    if (urgent) {
      gen++;
      queue = [];
      try {
        current?.kill('SIGKILL');
      } catch {
        /* already gone */
      }
    }
    queue.push({ text, prefs });
    void pump();
  }

  return { speak };
}

function createMacTts(opts: {
  piperExe: string;
  voiceDir: string;
  outDir: string;
  log: Log;
}): PcTts {
  let sayVoices: string[] = [];
  // "say -v ?" is fast (~30 ms); run it synchronously so the Settings voice list is complete on the
  // very first /api/voices request, then let refreshVoices() pick up voices installed later.
  const refreshVoices = () => {
    try {
      sayVoices = parseSayVoices(
        execFileSync('say', ['-v', '?'], {
          encoding: 'utf8',
          maxBuffer: 4 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'ignore'],
        }),
      );
    } catch (e) {
      opts.log('voice list:', e instanceof Error ? e.message : e);
    }
  };
  refreshVoices();
  // One afplay at a time: a new wav (an urgent message) stops whatever is playing, like the
  // PowerShell SoundPlayer does on Windows.
  let player: ChildProcess | null = null;
  const piper = createPiperEngine({
    exe: opts.piperExe,
    voiceDir: opts.voiceDir,
    outDir: opts.outDir,
    log: opts.log,
    play: file => {
      try {
        player?.kill('SIGKILL');
      } catch {
        /* already finished */
      }
      try {
        const p = spawn('afplay', [file], { stdio: 'ignore' });
        player = p;
        p.on('exit', () => {
          if (player === p) player = null;
        });
        p.on('error', () => {
          if (player === p) player = null;
        });
      } catch {
        /* ignore */
      }
    },
  });
  const sayQueue = createMacSayQueue({ outDir: opts.outDir, log: opts.log });
  // '' = best available: the first Piper voice, else the default system voice
  function choice(pcVoice: string): { piper?: string; native?: string } {
    if (
      pcVoice.startsWith('Piper: ') &&
      piper.models().includes(pcVoice.slice(7))
    )
      return { piper: pcVoice.slice(7) };
    if (pcVoice && !pcVoice.startsWith('Piper: ')) return { native: pcVoice };
    const first = piper.models()[0];
    return first ? { piper: first } : {};
  }
  return {
    listVoices: () => [...piper.models().map(m => 'Piper: ' + m), ...sayVoices],
    refreshVoices,
    speak(text, urgent, prefs) {
      const c = choice(prefs.pcVoice);
      if (c.piper) piper.speak(text, urgent, c.piper, prefs.rate, prefs.volume);
      else sayQueue.speak(text, urgent, { ...prefs, pcVoice: c.native ?? '' });
    },
  };
}

/** The PC voice: Piper when available (both platforms) and the platform's own voices as the fallback. */
export function createPcTts(opts: {
  programDir: string;
  home: string;
  log?: Log;
}): PcTts {
  const log = opts.log ?? noop;
  const exe = piperExePath(opts.programDir);
  const voiceDir = path.join(opts.home, 'voice');
  const outDir = path.join(os.tmpdir(), 'ats-codriver-voice');
  fs.mkdirSync(outDir, { recursive: true });
  return isMac
    ? createMacTts({ piperExe: exe, voiceDir, outDir, log })
    : createWindowsTts({ piperExe: exe, voiceDir, outDir, log });
}
