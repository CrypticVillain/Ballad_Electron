/**
 * sign-windows.mjs — signs the suite's Windows files with your own
 * code-signing certificate (Authenticode), through Azure Artifact Signing.
 * The source is the suite repo's scripts/ folder (Monospace-Suite_Electron);
 * each app's scripts/sign-windows.mjs is a copy, written by `npm run themes`
 * there. Don't edit a copy.
 *
 * Why every file: Windows checks the signature of each program and library
 * as it starts it, not of whatever installed it. Smart App Control
 * (Windows 11) refuses to start one that isn't signed by a certificate
 * Windows trusts, and SmartScreen warns about an installer that isn't.
 * Electron's own files (electron.exe, ffmpeg.dll, …) come unsigned, and
 * packaging changes the executable (its name, icon, fuses) anyway.
 *
 * Four uses:
 *   sign            electron-builder's signer (win.signtoolOptions.sign in each
 *                   app's electron-builder.yml, and in Monospace Setup's).
 *                   `npm run dist` hands it each file it signs, one at a time:
 *                   the app's executable, its libraries (win.signExts), the
 *                   uninstaller and the installer. Where signing is set up, a
 *                   file it can't sign stops the build, so nothing goes out half
 *                   signed; where it isn't, the build is unsigned, as before,
 *                   and says so once.
 *   authenticode    signs what's unsigned among a folder's .exe and .dll files,
 *                   and never stops anything (Nocturne's install-electron.mjs:
 *                   castlabs' Electron, which Smart App Control won't start
 *                   unsigned, in `npm run dev`).
 *   afterExtract    electron-builder's afterExtract hook (each app's
 *                   electron-builder.yml): signs the first build of the
 *                   installer, which writes the uninstaller, before it runs
 *                   (Smart App Control), and takes the signature off the
 *                   executable packaging is about to change where the Electron
 *                   it packages is already signed (Nocturne's); `sign` signs
 *                   it again.
 *   signer          who signed a file, if Windows trusts the signature
 *                   (Monospace Setup's gather.mjs checks the apps' installers).
 *
 * What it needs, all yours to set up once per computer (the suite's README,
 * Code Signing):
 *   - three environment variables, none of them a secret:
 *       ARTIFACT_SIGNING_ENDPOINT   the signing account's URI (https://eus.codesigning.azure.net)
 *       ARTIFACT_SIGNING_ACCOUNT    the signing account's name
 *       ARTIFACT_SIGNING_PROFILE    the certificate profile's name
 *   - Microsoft's signing tools: SignTool (Windows SDK 10.0.22621 or later)
 *     and the Artifact Signing dlib, found where their installers put them,
 *     or where ARTIFACT_SIGNING_SIGNTOOL and ARTIFACT_SIGNING_DLIB say
 *     (winget install -e --id Microsoft.Azure.ArtifactSigningClientTools);
 *   - a sign-in to Azure the tools can use (`az login`). Nothing here sees
 *     or keeps it: the dlib asks Azure's own sign-in for a token.
 *
 * With none of the three variables set, nothing is signed. MONOSPACE_SKIP_SIGN=1
 * builds unsigned where it is set up (a quick build to try something). A file
 * whose signature Windows already trusts is left alone. Signing sends a hash of
 * each file to Azure, never the file.
 */
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readSync, writeFileSync, writeSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const NAMES = { endpoint: 'ARTIFACT_SIGNING_ENDPOINT', account: 'ARTIFACT_SIGNING_ACCOUNT', profile: 'ARTIFACT_SIGNING_PROFILE' };
/** Azure's signing endpoints, one per region. The sign-in's token goes to this address, so nothing else is taken for one. */
const ENDPOINT = /^https:\/\/[a-z0-9]+\.codesigning\.azure\.net\/?$/;
/** Microsoft's timestamp server. The certificates last three days; the timestamp is what keeps a signature good after that. */
const TIMESTAMP = 'http://timestamp.acs.microsoft.com';
/** The first Windows SDK whose SignTool works with the dlib. */
const SDK_BUILD = 22621;
/** Where the file the tools read the account from goes: this repo's node_modules/.cache. */
const CACHE = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'node_modules', '.cache', 'monospace-signing');

/**
 * A variable's value: this process's, or failing that the one saved for the
 * user (`setx`). A terminal only has what was saved before the program that
 * opened it started, so a terminal inside an editor or an app that's been
 * running since before goes without, and nothing would be signed there.
 */
function variable(name) {
  const here = (process.env[name] ?? '').trim();
  if (here) return here;
  if (process.platform !== 'win32') return '';
  const asked = spawnSync('reg', ['query', 'HKCU\\Environment', '/v', name], { encoding: 'utf8' });
  if (asked.status !== 0) return '';
  const line = (asked.stdout ?? '').split(/\r?\n/).find((text) => text.trim().toLowerCase().startsWith(name.toLowerCase()));
  return line?.match(/REG_(?:EXPAND_)?SZ\s+(.*)$/)?.[1].trim() ?? '';
}

/** The files under a folder (a few levels down) whose names pass. */
function files(dir, wanted, depth = 4) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (depth > 0) found.push(...files(full, wanted, depth - 1));
    } else if (wanted(entry.name.toLowerCase())) found.push(full);
  }
  return found;
}

/** Where Microsoft's Artifact Signing client tools (Trusted Signing's, before the name changed) are installed. */
function toolFolders() {
  const local = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft');
  if (!local) return [];
  try {
    return readdirSync(local)
      .filter((name) => /signingclienttools/i.test(name))
      .map((name) => path.join(local, name));
  } catch {
    return [];
  }
}

/** The 64-bit one of several finds, or the first. */
const x64 = (found) => found.find((file) => /[\\/]x64[\\/]/i.test(file)) ?? found[0] ?? null;

function findSigntool() {
  const given = process.env.ARTIFACT_SIGNING_SIGNTOOL;
  if (given) return existsSync(given) ? given : null;
  const kits = path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin');
  let versions = [];
  try {
    versions = readdirSync(kits).filter((name) => /^10\.\d+\.\d+\.\d+$/.test(name));
  } catch {
    // No Windows SDK: the client tools may have brought a SignTool of their own.
  }
  const parts = (name) => name.split('.').map(Number);
  versions.sort((a, b) => parts(b)[2] - parts(a)[2] || parts(b)[3] - parts(a)[3]);
  for (const version of versions) {
    const tool = path.join(kits, version, 'x64', 'signtool.exe');
    if (parts(version)[2] >= SDK_BUILD && existsSync(tool)) return tool;
  }
  return x64(toolFolders().flatMap((folder) => files(folder, (name) => name === 'signtool.exe')));
}

function findDlib() {
  const given = process.env.ARTIFACT_SIGNING_DLIB;
  if (given) return existsSync(given) ? given : null;
  return x64(toolFolders().flatMap((folder) => files(folder, (name) => name === 'azure.codesigning.dlib.dll')));
}

/**
 * Whether signing is set up on this computer, and with what. `off`: none of
 * the three variables is set (or MONOSPACE_SKIP_SIGN), so nothing is signed
 * and nothing is wrong. Otherwise either the tools and the account, or why
 * they can't be used.
 */
function setup() {
  if (process.platform !== 'win32') return { off: 'Only Windows builds are signed here.' };
  if (process.env.MONOSPACE_SKIP_SIGN === '1') return { off: 'MONOSPACE_SKIP_SIGN is set.' };
  const set = Object.fromEntries(Object.entries(NAMES).map(([key, name]) => [key, variable(name)]));
  const unset = Object.keys(NAMES).filter((key) => !set[key]);
  if (unset.length === Object.keys(NAMES).length) return { off: `Signing isn’t set up on this computer (${Object.values(NAMES).join(', ')}).` };
  if (unset.length) return { problem: `${unset.map((key) => NAMES[key]).join(' and ')} ${unset.length > 1 ? 'aren’t' : 'isn’t'} set.` };
  if (!ENDPOINT.test(set.endpoint)) return { problem: `${NAMES.endpoint} isn’t one of Azure’s signing addresses (https://<region>.codesigning.azure.net).` };
  const signtool = findSigntool();
  const dlib = findDlib();
  if (!signtool || !dlib) {
    const lacking = [!signtool && `SignTool (Windows SDK 10.0.${SDK_BUILD} or later; ARTIFACT_SIGNING_SIGNTOOL says where)`, !dlib && 'the Artifact Signing dlib (ARTIFACT_SIGNING_DLIB says where)'].filter(Boolean);
    return { problem: `${lacking.join(' and ')} ${lacking.length > 1 ? 'weren’t' : 'wasn’t'} found. winget install -e --id Microsoft.Azure.ArtifactSigningClientTools brings them.` };
  }
  return { signtool, dlib, set };
}

/** Whether Windows trusts the file's signature as it stands. */
const trusted = (signtool, file) => spawnSync(signtool, ['verify', '/pa', '/q', file], { stdio: 'ignore' }).status === 0;

/** Signs the files; returns the ones still not trusted after, and why when there's a why. */
function signFiles(tools, list) {
  mkdirSync(CACHE, { recursive: true });
  const metadata = path.join(CACHE, 'artifact-signing.json');
  writeFileSync(metadata, JSON.stringify({ Endpoint: tools.set.endpoint.replace(/\/$/, ''), CodeSigningAccountName: tools.set.account, CertificateProfileName: tools.set.profile }, null, 2));
  const done = spawnSync(tools.signtool, ['sign', '/v', '/debug', '/fd', 'SHA256', '/tr', TIMESTAMP, '/td', 'SHA256', '/dlib', tools.dlib, '/dmdf', metadata, ...list], { encoding: 'utf8', timeout: 5 * 60_000 });
  const output = `${done.stdout ?? ''}${done.stderr ?? ''}`;
  const left = list.filter((file) => !trusted(tools.signtool, file));
  if (!left.length) return { left };
  const hint = /\b403\b|forbidden/i.test(output)
    ? ' Azure said no (403): the endpoint has to be the one for the region the account and the profile were made in, and your user needs the Artifact Signing Certificate Profile Signer role.'
    : /credential|authenticat|unauthorized|\b401\b|az login/i.test(output)
      ? ' Azure didn’t know who was asking: az login, then try again.'
      : done.error
        ? ` ${done.error.message}.`
        : '';
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /error|fail|status|denied|forbidden|credential|exception/i.test(line))
    .slice(-6);
  return { left, why: `SignTool couldn’t sign ${left.map((file) => path.basename(file)).join(', ')}.${hint}`, lines };
}

/**
 * Signs what's unsigned among Electron's executables and libraries in `dist`.
 * Never throws: when it can't sign it says why, and what called it goes on.
 * `say` prints a line.
 */
export function authenticode(dist, say) {
  const tools = setup();
  if (tools.off) return;
  const not = (why) => say(`Not signed for Windows: ${why} The app runs unless Smart App Control is on.`);
  if (tools.problem) return not(tools.problem);
  const unsigned = files(dist, (name) => name.endsWith('.exe') || name.endsWith('.dll')).filter((file) => !trusted(tools.signtool, file));
  if (!unsigned.length) return say('Signed for Windows already.');
  say(`Signing ${unsigned.length} of Electron’s files for Windows…`);
  const result = signFiles(tools, unsigned);
  if (!result.left.length) return say(`Signed for Windows (${unsigned.map((file) => path.basename(file)).join(', ')}).`);
  not(result.why);
  for (const line of result.lines) say(`  ${line}`);
}

let toldOff = false;

/**
 * electron-builder's signer: `configuration.path` is the file to sign. Throws
 * when signing is set up but the file can't be signed, which stops the build.
 */
export async function sign(configuration) {
  const file = configuration.path;
  const tools = setup();
  if (tools.off) {
    if (!toldOff) console.log(`  • not signed for Windows: ${tools.off}`);
    toldOff = true;
    return;
  }
  if (tools.problem) throw new Error(`Not signed for Windows: ${tools.problem} (MONOSPACE_SKIP_SIGN=1 builds unsigned.)`);
  if (trusted(tools.signtool, file)) return;
  const result = signFiles(tools, [file]);
  if (result.left.length) throw new Error([`Not signed for Windows: ${result.why} (MONOSPACE_SKIP_SIGN=1 builds unsigned.)`, ...result.lines.map((line) => `  ${line}`)].join('\n'));
  console.log(`  • signed for Windows  ${path.basename(file)}`);
}

/** Where the executable's header says its signature is (the certificate table's entry), and the header. */
function certificateEntry(fd) {
  const head = Buffer.alloc(4096);
  readSync(fd, head, 0, head.length, 0);
  const optional = head.readUInt32LE(0x3c) + 24;
  return { head, at: optional + (head.readUInt16LE(optional) === 0x20b ? 112 : 96) + 4 * 8 };
}

/** Whether the executable carries a signature at all, trusted or not. */
function carriesSignature(file) {
  const fd = openSync(file, 'r');
  try {
    const { head, at } = certificateEntry(fd);
    return head.readUInt32LE(at + 4) > 0;
  } finally {
    closeSync(fd);
  }
}

/** Clears the executable header's entry for a signature, so it reads as unsigned. */
function forgetSignature(file) {
  const fd = openSync(file, 'r+');
  try {
    const { at } = certificateEntry(fd);
    writeSync(fd, Buffer.alloc(8), 0, 8, at);
  } finally {
    closeSync(fd);
  }
}

/**
 * To write the uninstaller, electron-builder builds the installer once and
 * runs that build, which Smart App Control won't start unsigned unless
 * Microsoft already knows it (it didn't know Ballad's). No hook comes between
 * the two, so this wraps the step that runs it: the build is signed first.
 * The installer that ships is built again after, and `sign` signs that one.
 * Where signing isn't set up, the step runs as it was.
 */
function signBeforeRunning(context) {
  const require = createRequire(path.join(context.packager.info.projectDir, 'package.json'));
  let runner;
  try {
    runner = require('app-builder-lib/out/vm/WineVm.js').WineVmManager.prototype;
  } catch {
    return;
  }
  if (runner.exec.signsFirst) return;
  const run = runner.exec;
  const exec = async function (file, ...rest) {
    const tools = setup();
    if (!tools.signtool || !file.toLowerCase().endsWith('.exe') || trusted(tools.signtool, file)) return run.call(this, file, ...rest);
    const result = signFiles(tools, [file]);
    if (result.left.length) throw new Error([`Not signed for Windows: ${result.why} (MONOSPACE_SKIP_SIGN=1 builds unsigned.)`, ...result.lines.map((line) => `  ${line}`)].join('\n'));
    console.log(`  • signed for Windows  ${path.basename(file)} (the build that writes the uninstaller)`);
    const ran = await run.call(this, file, ...rest);
    // The uninstaller it writes has its header, which points to a signature
    // the uninstaller doesn't carry, and SignTool won't sign a file like that.
    const uninstaller = path.join(path.dirname(file), `${path.basename(file, 'exe')}__uninstaller.exe`);
    if (existsSync(uninstaller)) forgetSignature(uninstaller);
    return ran;
  };
  exec.signsFirst = true;
  runner.exec = exec;
}

/**
 * electron-builder's afterExtract hook (every app's electron-builder.yml).
 * It signs the build that writes the uninstaller before it runs (above). And
 * where the Electron it packages is already signed (Nocturne's, which
 * authenticode signs for `npm run dev`), it takes the signature off the
 * packaged executable: packaging changes that file, and electron-builder won't
 * change one that's signed; `sign` signs it again after. The libraries keep
 * theirs: packaging leaves them as they are.
 */
export async function afterExtract(context) {
  if (process.platform !== 'win32' || context.electronPlatformName !== 'win32') return;
  signBeforeRunning(context);
  const signed = readdirSync(context.appOutDir)
    .filter((name) => name.toLowerCase().endsWith('.exe'))
    .map((name) => path.join(context.appOutDir, name))
    .filter(carriesSignature);
  if (!signed.length) return;
  const signtool = findSigntool();
  if (!signtool) throw new Error(`${signed.map((file) => path.basename(file)).join(', ')} is signed, and packaging can’t change it until it isn’t: SignTool (Windows SDK) takes the signature off, and it wasn’t found.`);
  for (const file of signed) {
    const done = spawnSync(signtool, ['remove', '/s', '/q', file], { encoding: 'utf8' });
    if (done.status !== 0) throw new Error(`SignTool couldn’t take the signature off ${path.basename(file)} for packaging. ${(done.stdout ?? '') + (done.stderr ?? '')}`.trim());
  }
}

/** Who signed the file (the certificate's name), if Windows trusts the signature; null if it doesn't, or isn't Windows. */
export function signer(file) {
  if (process.platform !== 'win32') return null;
  const script = `$s = Get-AuthenticodeSignature -LiteralPath $env:SIGNED_FILE; if ($s.Status -eq 'Valid') { $s.SignerCertificate.GetNameInfo('SimpleName', $false) }`;
  const asked = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', env: { ...process.env, SIGNED_FILE: file } });
  const name = (asked.stdout ?? '').trim();
  return asked.status === 0 && name ? name : null;
}

/** Whether signing is set up on this computer (for gather.mjs: then an unsigned installer is a mistake). */
export function signingSetUp() {
  return !setup().off;
}
