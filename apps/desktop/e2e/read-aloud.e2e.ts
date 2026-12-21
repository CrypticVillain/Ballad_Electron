/**
 * Read Aloud (Filmmaking's script): played, paused and stopped, each
 * character in a voice of their own, the element being read lit; the voices
 * and what's skipped kept with the production; on to the next scene; stopped
 * by leaving; and plainly said when there are no voices. The speech is a
 * stand-in (installed in the page): no test makes a sound.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { launch, live, rail, section, type Launched } from './app';

describe('read aloud', () => {
  let t: Launched;
  before(async () => {
    t = await launch();
    // The browser's speech, replaced: it notes what it's asked to say and "says" it in a moment (or holds it, with __hold).
    // A string, not a function: the test runner's compiler would add helpers the page doesn't have.
    await t.win.evaluate(`(() => {
      const w = window;
      w.__spoken = [];
      w.__cancels = 0;
      w.__voices = [
        { voiceURI: 'v-zira', name: 'Microsoft Zira - English (United States)', lang: 'en-US', localService: true, default: true },
        { voiceURI: 'v-david', name: 'Microsoft David - English (United States)', lang: 'en-US', localService: true, default: false },
      ];
      let pending;
      const synth = Object.assign(new EventTarget(), {
        getVoices: () => w.__voices,
        speak(u) {
          w.__spoken.push({ text: u.text, voice: u.voice ? u.voice.voiceURI : null });
          if (w.__holdAt && u.text.startsWith(w.__holdAt)) w.__hold = true;
          if (!w.__hold) pending = setTimeout(() => u.onend && u.onend({}), 25);
        },
        cancel() {
          w.__cancels++;
          clearTimeout(pending);
        },
        pause() {},
        resume() {},
      });
      Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
      w.SpeechSynthesisUtterance = function (text) {
        this.text = text;
        this.voice = null;
        this.rate = 1;
        this.lang = '';
      };
    })()`);
    await section(t.win, 'Filmmaking');
    await rail(t.win, 'Script');
    await t.win.locator('aside').first().getByRole('link', { name: /^1 · The Furnace/ }).click();
  });
  after(() => t.close());

  const bar = () => t.win.getByRole('region', { name: 'Read Aloud' });
  const spoken = (): Promise<{ text: string; voice: string | null }[]> => t.win.evaluate(() => (window as any).__spoken);
  const production = () => live<any>(t.vault().worlds).find((w) => w.section === 'film');

  test('from the top: the heading in words, cues not read, each speaker’s voice, the line lit', async () => {
    await t.win.evaluate(() => ((window as any).__hold = true));
    await t.win.getByRole('button', { name: 'Read Aloud' }).click();
    await bar().getByRole('button', { name: 'From The Top' }).click();
    await bar().getByText(/Narrator · 1 \//).waitFor();
    // The heading's block is lit (a background of its own), and only it.
    const lit = await t.win.evaluate(`[...document.querySelectorAll('.ballad-editor .bn-block-outer')].filter((b) => getComputedStyle(b.querySelector(':scope > .bn-block .bn-block-content')).backgroundColor !== 'rgba(0, 0, 0, 0)').map((b) => b.textContent)`);
    assert.deepEqual(lit, ['INT. LUMEN GLASSWORKS - DAY'], 'the element being read is lit');
    assert.deepEqual(await spoken(), [{ text: 'Interior. Lumen Glassworks. Day.', voice: 'v-zira' }]);
    // Then on its own, up to the second scene's first line.
    await t.win.evaluate(() => Object.assign(window, { __hold: false, __holdAt: 'I have bought' }));
    await bar().getByRole('button', { name: 'Next line' }).click();
    await t.win.waitForFunction(() => (window as any).__spoken.some((s: any) => s.text.startsWith('This furnace')));
    const all = await spoken();
    assert.ok(!all.some((s) => /MARA|V\.O\./.test(s.text)), 'the cue isn’t read');
    assert.equal(all.find((s) => s.text.startsWith('This furnace'))!.voice, 'v-david', 'Mara’s voice, not the narrator’s');
  });

  test('it goes on to the next scene, then stops at Stop', async () => {
    const first = live<any>(t.vault().scenes).find((s) => s.title === 'The Furnace');
    await t.win.waitForFunction(() => (window as any).__spoken.some((s: any) => s.text.startsWith('I have bought')), null, { timeout: 10_000 });
    assert.ok(!(await t.win.evaluate(() => location.hash)).includes(first.id), 'the next scene is open');
    await bar().getByRole('button', { name: 'Stop' }).click();
    await bar().getByText(/voices and the narrator/).waitFor();
  });

  test('pause and play on', async () => {
    await bar().getByRole('button', { name: 'Play' }).click();
    await bar().getByRole('button', { name: 'Pause' }).click();
    await bar().getByText(/Paused/).waitFor();
    const before = (await spoken()).length;
    await bar().getByRole('button', { name: 'Play' }).click();
    await bar().getByRole('button', { name: 'Pause' }).waitFor();
    assert.equal((await spoken()).length, before + 1, 'the line starts over');
    await bar().getByRole('button', { name: 'Stop' }).click();
  });

  test('the voices and what’s skipped are kept with the production', async () => {
    await bar().getByRole('button', { name: 'Voices' }).click();
    await t.win.getByRole('combobox', { name: 'Narrator’s voice' }).click();
    await t.win.getByRole('option', { name: 'David', exact: true }).click();
    await t.win.getByRole('checkbox').first().click();
    await t.saved();
    assert.equal(production().film.readAloud.narrator, 'v-david');
    assert.equal(production().film.readAloud.skipAction, true);
    await t.win.keyboard.press('Escape');
  });

  test('leaving the scene stops it', async () => {
    await bar().getByRole('button', { name: 'From The Top' }).click();
    await bar().getByRole('button', { name: 'Pause' }).waitFor();
    const cancels = await t.win.evaluate(() => (window as any).__cancels);
    await rail(t.win, 'Shots');
    await t.win.waitForFunction((n) => (window as any).__cancels > n, cancels);
    assert.equal(await bar().count(), 0);
  });

  test('no voices on the computer: it says so', async () => {
    await t.win.evaluate(() => ((window as any).__voices = []));
    await rail(t.win, 'Script');
    await bar().getByText('No voices are installed on this computer', { exact: false }).waitFor({ timeout: 5000 });
    assert.equal(await bar().getByRole('button', { name: 'Play' }).count(), 0);
  });

  test('no errors', () => {
    assert.deepEqual(t.errors, []);
  });
});
