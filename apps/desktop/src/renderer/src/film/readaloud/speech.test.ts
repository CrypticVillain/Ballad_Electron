import assert from 'node:assert/strict';
import { test } from 'node:test';
import { castVoices, pieces, rankVoices, spokenHeading, startAt, utterances, type Voice } from './speech';

let n = 0;
const block = (type: string, text: string, props: Record<string, unknown> = {}) => ({ id: `b${++n}`, type, props, content: text ? [{ type: 'text', text }] : [], children: [] });

const scene = () => {
  n = 0;
  return [
    block('sceneHeading', 'INT. KITCHEN - NIGHT'),
    block('action', 'Ines lights a lamp.'),
    block('character', "INES (V.O.) (CONT'D)"),
    block('parenthetical', '(quietly)'),
    block('dialogue', 'Is anyone there?'),
    block('character', 'TOMAS'),
    block('dialogue', 'Only me.'),
    block('character', 'INES', { dual: true }),
    block('dialogue', 'Only you.'),
    block('transition', 'CUT TO:'),
  ];
};

test('cues choose the voice and aren’t read; extensions don’t change who it is; dual dialogue in order', () => {
  const said = utterances(scene());
  assert.deepEqual(
    said.map((u) => [u.type, u.speaker, u.text]),
    [
      ['sceneHeading', null, 'Interior. Kitchen. Night.'],
      ['action', null, 'Ines lights a lamp.'],
      ['parenthetical', null, 'quietly'],
      ['dialogue', 'INES', 'Is anyone there?'],
      ['dialogue', 'TOMAS', 'Only me.'],
      ['dialogue', 'INES', 'Only you.'],
      ['transition', null, 'Cut To:'],
    ],
  );
  assert.deepEqual(said.map((u) => u.id).slice(0, 4), ['b1', 'b2', 'b4', 'b5']);
});

test('skipping action and parentheticals; reading the cues', () => {
  const said = utterances(scene(), { skipAction: true, skipParentheticals: true, readCues: true });
  assert.deepEqual(
    said.map((u) => [u.speaker, u.text]),
    [
      [null, 'Interior. Kitchen. Night.'],
      [null, 'Ines'],
      ['INES', 'Is anyone there?'],
      [null, 'Tomas'],
      ['TOMAS', 'Only me.'],
      [null, 'Ines'],
      ['INES', 'Only you.'],
    ],
  );
});

test('dialogue after action has no speaker left over; headings read in words', () => {
  n = 0;
  const said = utterances([block('character', 'INES'), block('dialogue', 'Hi.'), block('action', 'She goes.'), block('dialogue', 'Stray line.')]);
  assert.deepEqual(said.map((u) => u.speaker), ['INES', null, null]);
  assert.equal(spokenHeading('EXT./INT. OLD MILL — DAWN'), 'Interior, exterior. Old Mill. Dawn.');
  assert.equal(spokenHeading('.FLASHBACK'), 'Flashback.');
});

test('starting at the cursor: the element there, or the first thing said after it', () => {
  const blocks = scene();
  const said = utterances(blocks);
  assert.equal(startAt(blocks, said, 'b5'), 3);
  assert.equal(said[startAt(blocks, said, 'b6')]!.text, 'Only me.', 'a cue starts its own lines');
  assert.equal(startAt(blocks, said, 'nowhere'), 0);
  assert.equal(startAt(blocks, said, null), 0);
});

test('long text comes in whole sentences, and a sentence that’s too long on its own at a word', () => {
  const text = 'One two three. Four five six! Seven eight nine?';
  assert.deepEqual(pieces(text, 20), ['One two three.', 'Four five six!', 'Seven eight nine?']);
  assert.deepEqual(pieces(text, 200), [text]);
  const long = pieces('word '.repeat(100), 50);
  assert.ok(long.length > 1 && long.every((p) => p.length <= 50 && !p.endsWith('wor')));
});

const voice = (name: string, lang: string, localService: boolean, isDefault = false): Voice => ({ voiceURI: `uri:${name}`, name, lang, localService, default: isDefault });

test('voices: this language and offline first; each speaker a voice of their own, kept if it’s here', () => {
  const all = [voice('Cloud', 'en-US', false), voice('Hortense', 'fr-FR', true), voice('Zira', 'en-US', true), voice('David', 'en-US', true, true), voice('Hazel', 'en-GB', true)];
  const ranked = rankVoices(all, 'en-US');
  assert.deepEqual(ranked.map((v) => v.name), ['David', 'Zira', 'Hazel', 'Cloud', 'Hortense']);
  const cast = castVoices(['INES', 'TOMAS', 'MARA', 'KAEL'], ranked);
  assert.equal(cast.narrator?.name, 'David');
  assert.deepEqual([...cast.voices.values()].map((v) => v.name), ['Zira', 'Hazel', 'Hortense', 'Zira']);
  const kept = castVoices(['INES', 'TOMAS'], ranked, { narrator: 'uri:Hazel', voices: { TOMAS: 'uri:Cloud', INES: 'uri:Gone' } });
  assert.equal(kept.narrator?.name, 'Hazel');
  assert.equal(kept.voices.get('TOMAS')?.name, 'Cloud', 'an online one you picked is kept');
  assert.equal(kept.voices.get('INES')?.name, 'David', 'one that isn’t here is picked again');
  assert.deepEqual(castVoices(['INES'], []).voices.size, 0);
  // A name that's also an object's own property is just a name.
  assert.equal(castVoices(['CONSTRUCTOR'], ranked, { voices: {} }).voices.get('CONSTRUCTOR')?.name, 'Zira');
});
