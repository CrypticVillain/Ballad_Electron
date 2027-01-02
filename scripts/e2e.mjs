#!/usr/bin/env node
/**
 * e2e.mjs — runs the end-to-end tests (apps/desktop/e2e/*.e2e.ts): builds the
 * app once, then runs the test files side by side (each launches its own copy
 * of the app under its own profile; see e2e/app.ts).
 *
 *   npm run test:e2e                    every file
 *   npm run test:e2e -- tabletop names  the files whose names contain "tabletop" or "names"
 *   npm run test:e2e:changed            the files that cover what you've changed
 *   npm run test:e2e:changed -- --list  …just say which, and why
 *
 * --changed looks at what differs from the last commit (staged, unstaged and
 * new files; --since <ref> compares with another, like origin/main) and maps
 * each changed file to the test files that exercise it (AREAS below). A
 * change to something every screen uses (the vault, the model, the main
 * process, the test launcher) runs everything; docs and unit tests run none.
 *
 * Each file runs in its own process (node --test), the slowest first: by
 * how long each took last time (node_modules/.cache/ballad/e2e-times.json; a
 * file not timed yet counts as slowest), so the long ones never wait for a
 * free slot and a run takes about as long as its longest file. (node --test
 * given several files sorts them by name, so the runner keeps its own pool.)
 * A file's output is printed whole once it's done; the times come last.
 *
 * Files that change something the whole computer shares (SERIAL; none yet,
 * Overture's app icon is one) run on their own, after the rest.
 *
 *   --workers <n>   how many files at once (BALLAD_E2E_WORKERS; default 6)
 *   --no-build      use the last build (out/) as it is
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const E2E = path.join(ROOT, 'apps/desktop/e2e');
const ALL = readdirSync(E2E)
  .filter((f) => f.endsWith('.e2e.ts'))
  .map((f) => f.replace(/\.e2e\.ts$/, ''))
  .sort();

/**
 * What each part of the code is covered by. A path (relative to the repo)
 * matching `when` runs `files` (e2e names without .e2e.ts; '*' is all of
 * them). Every rule that matches counts; a renderer file no rule matches runs
 * SMOKE.
 */
const SMOKE = ['core', 'modules'];
const SERIAL = [];
const AREAS = [
  // Docs, unit tests and tooling: no end-to-end run.
  { when: /(\.md$|\.test\.ts$|^eslint\.config|^\.claude\/|^\.gitignore$|^scripts\/(?!e2e\.mjs))/, files: [] },
  // Everything goes through these.
  { when: /^(package(-lock)?\.json|apps\/desktop\/package\.json|apps\/desktop\/electron\.vite\.config|apps\/desktop\/e2e\/(app|fixtures)\.ts|scripts\/e2e\.mjs)/, files: ['*'] },
  { when: /^apps\/desktop\/src\/(main|preload|shared)\//, files: ['*'] },
  { when: /src\/renderer\/src\/(stores\/vault|lib\/(model|migrate|actions|hooks|seed|seedSections|seedMap|sections|idle|layout|shared|snapshots)|main\.tsx|app\.tsx|router\.tsx)/, files: ['*'] },
  // A test file covers itself.
  { when: /^apps\/desktop\/e2e\/([\w-]+)\.e2e\.ts$/, files: (m) => [m[1]] },
  // The steps test files share: the Sunken Lantern brought to Play's table; the demo game's records and accounts.
  { when: /^apps\/desktop\/e2e\/lantern\.ts$/, files: ['play', 'play-board'] },
  { when: /^apps\/desktop\/e2e\/demo-game\.ts$/, files: ['demo', 'demo-invites'] },
  // The shell: rail, world menu, status bar, sidebars, dialogs.
  { when: /components\/shell\/(Spaces|layouts)|components\/dialogs\/ManageLayout/, files: ['bible', 'maps', 'sharing', 'settings'] },
  { when: /components\/shell\/|components\/shared\/HistoryArrows/, files: ['core', 'modules', 'settings'] },
  { when: /components\/dialogs\/(Settings|Help|Account)|stores\/(preferences|ui|accounts)|components\/shared\/TimeField|lib\/dates/, files: ['settings'] },
  // The Monospace account: Account Settings, the account menu, signing in (none without a cloud in the build).
  { when: /components\/dialogs\/(Account|MonospaceAccount)|components\/shell\/AccountMenu|stores\/(cloud|accounts)|src\/(main|shared)\/cloud\//, files: ['account'] },
  // A project on two computers: the world menu's Sync…, Settings → Sync, the status bar.
  { when: /components\/dialogs\/SyncDialog|stores\/(sync|typing)|shared\/sync|main\/sync/, files: ['projects-sync', 'sync-safety'] },
  // Settings → Storage: the account's cloud storage and its trash; Trash's Delete Forever.
  { when: /components\/dialogs\/(StorageSettings|TrashDialog|MonospaceAccount)|lib\/trash/, files: ['storage'] },
  { when: /components\/dialogs\/(Search|New|World)/, files: ['core'] },
  // Sharing between the GM and players.
  { when: /components\/tabletop\/Sharing/, files: ['sharing'] },
  // The manuscript and its editor (Writing's manuscript, Tabletop's sessions and journal, film's script); desk: side by side, Find and Replace, right-clicking text.
  { when: /components\/editor\/|screens\/manuscript\/|writing\/manuscript\/|lib\/text/, files: ['manuscript', 'film', 'desk'] },
  // Handwriting (components/ink, Overture's): the editor's block, research notes, Play's marks.
  { when: /components\/ink\/|lib\/ink\.ts/, files: ['manuscript', 'writing', 'play', 'markup'] },
  // Marking up pictures, maps and storyboards; handwriting on entries; Play's scratchpad.
  { when: /tabletop\/battlemap\/marks\/|film\/storyboard\/|film\/locations\/|screens\/(bible|maps)\/|writing\/maps\/|play\/window\//, files: ['markup'] },
  // Entries: characters, places, lore, NPCs, cast, crew, locations.
  { when: /screens\/bible\/|writing\/lore\//, files: ['bible', 'sharing'] },
  { when: /screens\/maps\/|writing\/maps\//, files: ['maps', 'writing'] },
  { when: /names\//, files: ['names'] },
  // Boards (Writing, Filmmaking, Tabletop's GM); Read Aloud (Filmmaking's script); Import A Backup (Settings → Data).
  { when: /writing\/boards\//, files: ['boards'] },
  { when: /film\/readaloud\/|film\/script\/(elements|ScriptTools)/, files: ['read-aloud'] },
  { when: /lib\/backup\/|components\/dialogs\/(ImportBackup|Settings)/, files: ['backup'] },
  { when: /writing\//, files: ['writing'] },
  // Create A Sequel (Writing and Filmmaking), and the pieces it shares with Copy Campaign.
  { when: /src\/renderer\/src\/sequel\/|components\/shared\/CopyPicker|tabletop\/copy\//, files: ['writing', 'film', 'tabletop'] },
  { when: /screens\/(timeline|home)\//, files: ['writing', 'core'] },
  { when: /film\/|lib\/film/, files: ['film'] },
  // Play (play/) has its own files; Copy Campaign carries its scenes, so Tabletop's file too.
  { when: /src\/renderer\/src\/play\//, files: ['play', 'play-board', 'tabletop'] },
  // Play's window laid out at every size: its panels, the Scenes sidebar's rail, the board's toolbars and the turn order over it.
  { when: /play\/(window|scenes\/Workspace|table\/(TurnOrder|TableLog|GameLog)|sheet\/SheetPanel)|tabletop\/battlemap\/board\/Board|components\/tabletop\/DiceTray/, files: ['play-layout', 'effects'] },
  // Play's extras: random tables, macros, a scene's ambience and sound effects; the server's part of who sees what.
  { when: /play\/(macros|table\/(run|commands)|scenes\/sound|window\/music)|tabletop\/(tables|music\/(layers|LayersPicker|TrackChooser))\/?|src\/main\/tableAccess|e2e\/demo-game\.ts$/, files: ['play-extras'] },
  { when: /screens\/(tabletop|library)\/|components\/tabletop\/|tabletop\/|lib\/(tabletop|dice|encounterMath|compendium|library)/, files: ['tabletop'] },
  // Walls, doors and windows: the board, its geometry, and the table's rules for them.
  { when: /src\/shared\/walls|tabletop\/battlemap\/(board|geometry)\/|play\/table\/(apply|rules|describe|history|hooks)/, files: ['doors'] },
  // A character's classes: leveling up, the sheet, Play's sheet and the rules behind them.
  { when: /lib\/(multiclass|tabletop|compendium)|screens\/tabletop\/(LevelUp|ClassesDialog|HitDiceRow|Character|PlayerSheet|Sheet)|play\/sheet\//, files: ['multiclass'] },
  // Each ruleset's classes, level by level, and the warlock's choices (invocations, Pact Boon, Mystic Arcanum, Eldritch Blast's beams).
  { when: /lib\/(rulesets|multiclass|compendium)|screens\/tabletop\/(LevelUp|Character|Sheet)|play\/sheet\//, files: ['classes2024'] },
  // Rulesets: which rules a campaign or character plays by, the dropdowns that pick them, and everything that reads the rules through them.
  { when: /lib\/(rulesets|compendium|multiclass|encounterMath)|components\/shared\/RulesetField|components\/dialogs\/WorldDialogs|components\/shell\/WorldMenu|screens\/tabletop\/(CampaignHome|CharacterCreator)|tabletop\/members\/campaigns/, files: ['rulesets', 'tabletop', 'multiclass'] },
  // The rules of play by ruleset: conditions and exhaustion on rolls, encounter difficulty, Weapon Mastery, the Library by ruleset.
  { when: /lib\/(rulesets|encounterMath|library)|screens\/library\/|play\/sheet\/|play\/table\/(CardActions|apply)|screens\/tabletop\/(CharacterSheet|WeaponMastery|CompendiumScreen)|tabletop\/battlemap\/tokens\//, files: ['rules2024'] },
  // The 2024 rules' character origins and the creator built on them: a character made end to end under each ruleset.
  { when: /lib\/rulesets\/srd52\/origins|lib\/compendium\/classes|screens\/tabletop\/CharacterCreator/, files: ['origins2024'] },
  // Building a class's picks: Expertise, Weapon Mastery, orders, a character made past level 1, set by hand on the sheet.
  { when: /lib\/rulesets\/(building|levelUp|mastery|warlock)|lib\/compendium\/classes|lib\/tabletop|screens\/tabletop\/(CharacterCreator|LevelUp|WeaponMastery|SheetPanels|CharacterSheet|PlayerSheet)/, files: ['building'] },
  // The rules at the table: surprise, refills as Initiative is rolled, Rage, fighting styles, the pact weapon, Devil's Sight; Table Settings → Automation.
  { when: /lib\/rulesets\/(fighting|initiative|rest|srd5[12]\/rules)|play\/sheet\/|play\/table\/(actions|TurnOrder|RulesActions|surprise|rules|TableLog|TableSettings)|tabletop\/battlemap\/board\/Board|screens\/tabletop\/CharacterSheet/, files: ['table-rules'] },
  // Table Settings → Automation: a toggle for each kind, from Edit Campaign, Campaign Home and Play's window.
  { when: /play\/table\/(rules|TableSettings|effects|actions|apply|surprise|TurnOrder|RulesActions|CardActions)|play\/sheet\/(SheetPanel|cards|tableRules)|lib\/rulesets\/(conditions|fighting|initiative|rest)|components\/dialogs\/WorldDialogs|screens\/tabletop\/CampaignHome|screens\/home\/HomeScreen/, files: ['automation'] },
  // Timed effects, pushes and damage defenses: the rules, Play's table, the token panel and what the table holds a player to.
  { when: /lib\/rulesets\/(effects|offers|defenses|conditions|mastery)|play\/table\/(effects|push|defenses|HitOffers|EffectsList|DefensesField|CardActions|apply|actions|TurnOrder|rules)|play\/sheet\/|tabletop\/battlemap\/tokens\/|src\/main\/table(Access)?\.ts/, files: ['effects'] },
  // Play runs on Tabletop's shared board, music and players.
  { when: /src\/renderer\/src\/tabletop\/(battlemap|music|members|encounters)\/|src\/main\/(table|media)\.ts/, files: ['play', 'play-board'] },
];

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const workers = Number(option('--workers') ?? process.env.BALLAD_E2E_WORKERS ?? 6) || 6;
const names = args.filter((a, i) => !a.startsWith('--') && !['--workers', '--since'].includes(args[i - 1] ?? ''));

/** The files changed since `ref` (default: the last commit), with new ones. */
function changedFiles(ref) {
  const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  return [...new Set([...git('diff', '--name-only', ref ?? 'HEAD'), ...git('ls-files', '--others', '--exclude-standard')])];
}

function pick() {
  if (flag('--changed')) {
    const changed = changedFiles(option('--since'));
    const chosen = new Set();
    const why = [];
    for (const file of changed) {
      const hits = AREAS.map((a) => [a, file.match(a.when)]).filter(([, m]) => m);
      let files = hits.flatMap(([a, m]) => (typeof a.files === 'function' ? a.files(m) : a.files));
      if (!hits.length) files = file.startsWith('apps/desktop/src/renderer/') ? SMOKE : [];
      const list = files.includes('*') ? ALL : files.filter((f) => ALL.includes(f));
      list.forEach((f) => chosen.add(f));
      why.push(`  ${file}  →  ${files.includes('*') ? 'everything' : list.join(', ') || 'none'}`);
    }
    console.log(changed.length ? `Changed:\n${why.join('\n')}` : 'Nothing has changed since the last commit.');
    return [...chosen].sort();
  }
  if (!names.length) return ALL;
  const matched = ALL.filter((f) => names.some((n) => f.includes(n)));
  if (!matched.length) {
    console.error(`No e2e files match ${names.join(', ')}. There are: ${ALL.join(', ')}`);
    process.exit(1);
  }
  return matched;
}

const files = pick();
if (!files.length) {
  console.log('No end-to-end tests to run.');
  process.exit(0);
}
console.log(`\nEnd-to-end: ${files.length === ALL.length ? 'every file' : files.join(', ')} (${Math.min(workers, files.length)} at a time)\n`);
if (flag('--list')) process.exit(0);

const run = (cmd, cmdArgs) =>
  new Promise((resolve) => {
    const child = spawn(cmd, cmdArgs, { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
    child.on('exit', (code) => resolve(code ?? 1));
  });

if (!flag('--no-build') || !existsSync(path.join(ROOT, 'apps/desktop/out/main'))) {
  const built = await run('npm', ['run', 'build', '--silent']);
  if (built !== 0) process.exit(built);
}
/** How long each file took last time (ms), by name. */
const TIMES = path.join(ROOT, 'node_modules/.cache/ballad/e2e-times.json');
const readTimes = () => {
  try {
    return JSON.parse(readFileSync(TIMES, 'utf8'));
  } catch {
    return {};
  }
};
const took = readTimes();
const slowestFirst = (list) => [...list].sort((a, b) => (took[b] ?? Infinity) - (took[a] ?? Infinity) || a.localeCompare(b));

/** One file in its own process; its output (spec reporter) printed whole when it ends. */
const runFile = (name) =>
  new Promise((resolve) => {
    const t = Date.now();
    const child = spawn(process.execPath, ['--import', 'tsx', '--test', `apps/desktop/e2e/${name}.e2e.ts`], {
      cwd: ROOT,
      env: { ...process.env, FORCE_COLOR: process.stdout.isTTY ? '1' : '0' },
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => {
      process.stdout.write(out);
      // Colors off, to read the counts.
      // eslint-disable-next-line no-control-regex
      const plain = out.replace(/\u001b\[[0-9;]*m/g, '');
      const count = (what) => Number(new RegExp(`ℹ ${what} (\\d+)`).exec(plain)?.[1] ?? 0);
      resolve({ name, ok: code === 0, ms: Date.now() - t, pass: count('pass'), fail: count('fail') });
    });
  });

/** The files, `at` at a time, slowest first. */
async function runFiles(list, at) {
  const queue = slowestFirst(list);
  const results = [];
  await Promise.all(
    Array.from({ length: Math.min(at, queue.length) }, async () => {
      while (queue.length) results.push(await runFile(queue.shift()));
    }),
  );
  return results;
}

const started = Date.now();
const together = files.filter((f) => !SERIAL.includes(f));
const alone = files.filter((f) => SERIAL.includes(f));
const results = await runFiles(together, workers);
if (alone.length) {
  console.log(`\nOn their own: ${alone.join(', ')}\n`);
  results.push(...(await runFiles(alone, 1)));
}

// The times, for the next run's order (only a file that passed: one that failed early says little).
mkdirSync(path.dirname(TIMES), { recursive: true });
writeFileSync(TIMES, JSON.stringify({ ...readTimes(), ...Object.fromEntries(results.filter((r) => r.ok).map((r) => [r.name, r.ms])) }, null, 2));

const pass = results.reduce((n, r) => n + r.pass, 0);
const fail = results.reduce((n, r) => n + r.fail, 0);
console.log('\nBy file, slowest first:');
for (const r of [...results].sort((a, b) => b.ms - a.ms)) console.log(`  ${r.ok ? '✔' : '✖'} ${r.name.padEnd(12)} ${(r.ms / 1000).toFixed(1).padStart(5)}s`);
const failed = results.filter((r) => !r.ok);
console.log(`\n${pass} passed, ${fail} failed${failed.length ? ` (in ${failed.map((r) => r.name).join(', ')})` : ''}. End-to-end took ${Math.round((Date.now() - started) / 1000)}s.`);
process.exit(failed.length ? 1 : 0);
