import type { Invocation, PactBoon } from '../types';

/**
 * srd51/warlock.ts — the 2014 rules' (SRD 5.1's) Eldritch Invocations and Pact
 * Boons, in our own words (the SRD 5.1 is CC-BY-4.0; see the README's
 * Credits). The data the app's 2014 classes came from (srd-classes.json) has
 * neither list. Levels are warlock levels; `requires` names a Pact Boon (or,
 * in 2024, an invocation); `cantrip` names the cantrip it needs and improves.
 */
export const INVOCATIONS_2014: Invocation[] = [
  { name: 'Agonizing Blast', level: 1, cantrip: 'Eldritch Blast', text: 'When you cast *Eldritch Blast*, add your Charisma modifier to the damage each beam deals on a hit.' },
  { name: 'Armor of Shadows', level: 1, spell: 'Mage Armor', text: 'You can cast *Mage Armor* on yourself at will, without expending a spell slot or material components.' },
  { name: 'Ascendant Step', level: 9, spell: 'Levitate', text: 'You can cast *Levitate* on yourself at will, without expending a spell slot or material components.' },
  { name: 'Beast Speech', level: 1, spell: 'Speak with Animals', text: 'You can cast *Speak with Animals* at will, without expending a spell slot.' },
  { name: 'Beguiling Influence', level: 1, text: 'You gain proficiency in the Deception and Persuasion skills.' },
  { name: 'Bewitching Whispers', level: 7, learns: 'Compulsion', uses: 1, text: 'You can cast *Compulsion* once using a warlock spell slot. You can’t do so again until you finish a long rest.' },
  { name: 'Book of Ancient Secrets', level: 1, requires: 'Pact of the Tome', text: 'You can write rituals in your Book of Shadows. Choose two 1st-level spells with the ritual tag from any class’s spell list; they appear in the book, and you can cast them as rituals while you hold it (and not otherwise, unless you’ve learned them some other way). When you find a ritual spell on your adventures of no more than half your warlock level (rounded up), you can copy it into the book with 2 hours and 50 gp of rare inks per spell level.' },
  { name: 'Chains of Carceri', level: 15, requires: 'Pact of the Chain', spell: 'Hold Monster', text: 'You can cast *Hold Monster* at will, without expending a spell slot or material components, but only on a celestial, fiend or elemental. Once you’ve cast it on a creature this way, you can’t do so on that creature again until you finish a long rest.' },
  { name: "Devil's Sight", level: 1, text: 'You see normally in darkness, magical or not, out to 120 feet.' },
  { name: 'Dreadful Word', level: 7, learns: 'Confusion', uses: 1, text: 'You can cast *Confusion* once using a warlock spell slot. You can’t do so again until you finish a long rest.' },
  { name: 'Eldritch Sight', level: 1, spell: 'Detect Magic', text: 'You can cast *Detect Magic* at will, without expending a spell slot.' },
  { name: 'Eldritch Spear', level: 1, cantrip: 'Eldritch Blast', text: 'Your *Eldritch Blast* reaches 300 feet.' },
  { name: 'Eyes of the Rune Keeper', level: 1, text: 'You can read any writing.' },
  { name: 'Fiendish Vigor', level: 1, spell: 'False Life', text: 'You can cast *False Life* on yourself at will as a 1st-level spell, without expending a spell slot or material components.' },
  { name: 'Gaze of Two Minds', level: 1, text: 'As an action, touch a willing humanoid and perceive through its senses until the end of your next turn. While it stays on your plane, you can use your action on later turns to keep the link going. While you perceive through its senses, you take on any special senses it has, and you are blinded and deafened to your own surroundings.' },
  { name: 'Lifedrinker', level: 12, requires: 'Pact of the Blade', text: 'When you hit a creature with your pact weapon, it takes extra necrotic damage equal to your Charisma modifier (at least 1).' },
  { name: 'Mask of Many Faces', level: 1, spell: 'Disguise Self', text: 'You can cast *Disguise Self* at will, without expending a spell slot.' },
  { name: 'Master of Myriad Forms', level: 15, spell: 'Alter Self', text: 'You can cast *Alter Self* at will, without expending a spell slot.' },
  { name: 'Minions of Chaos', level: 9, learns: 'Conjure Elemental', uses: 1, text: 'You can cast *Conjure Elemental* once using a warlock spell slot. You can’t do so again until you finish a long rest.' },
  { name: 'Mire the Mind', level: 5, learns: 'Slow', uses: 1, text: 'You can cast *Slow* once using a warlock spell slot. You can’t do so again until you finish a long rest.' },
  { name: 'Misty Visions', level: 1, spell: 'Silent Image', text: 'You can cast *Silent Image* at will, without expending a spell slot or material components.' },
  { name: 'One with Shadows', level: 5, text: 'While you’re in dim light or darkness, you can use your action to become invisible until you move or take an action or a reaction.' },
  { name: 'Otherworldly Leap', level: 9, spell: 'Jump', text: 'You can cast *Jump* on yourself at will, without expending a spell slot or material components.' },
  { name: 'Repelling Blast', level: 1, cantrip: 'Eldritch Blast', text: 'When a beam of your *Eldritch Blast* hits a creature, you can push it up to 10 feet straight away from you.' },
  { name: 'Sculptor of Flesh', level: 7, learns: 'Polymorph', uses: 1, text: 'You can cast *Polymorph* once using a warlock spell slot. You can’t do so again until you finish a long rest.' },
  { name: 'Sign of Ill Omen', level: 5, learns: 'Bestow Curse', uses: 1, text: 'You can cast *Bestow Curse* once using a warlock spell slot. You can’t do so again until you finish a long rest.' },
  { name: 'Thief of Five Fates', level: 1, learns: 'Bane', uses: 1, text: 'You can cast *Bane* once using a warlock spell slot. You can’t do so again until you finish a long rest.' },
  { name: 'Thirsting Blade', level: 5, requires: 'Pact of the Blade', text: 'You can attack with your pact weapon twice, instead of once, whenever you take the Attack action on your turn.' },
  { name: 'Visions of Distant Realms', level: 15, spell: 'Arcane Eye', text: 'You can cast *Arcane Eye* at will, without expending a spell slot.' },
  { name: 'Voice of the Chain Master', level: 1, requires: 'Pact of the Chain', text: 'While you and your familiar are on the same plane, you can speak with it telepathically and perceive through its senses, and you can speak through it in your own voice.' },
  { name: 'Whispers of the Grave', level: 9, spell: 'Speak with Dead', text: 'You can cast *Speak with Dead* at will, without expending a spell slot.' },
  { name: 'Witch Sight', level: 15, text: 'You see the true form of any shapechanger, or any creature hidden by illusion or transmutation magic, within 30 feet of you and in your line of sight.' },
];

/** The three Pact Boons a 2014 warlock picks from at level 3. */
export const PACT_BOONS_2014: PactBoon[] = [
  {
    name: 'Pact of the Blade',
    text: 'As an action, you create a pact weapon in your empty hand, a melee weapon of a form you choose each time. You’re proficient with it while you wield it, and it counts as magical. It disappears if it’s more than 5 feet from you for a minute or more, if you make another, dismiss it (no action needed) or die. With a one-hour ritual (which can be done during a short rest) you can bind a magic weapon you hold, other than an artifact or a sentient weapon, as your pact weapon: you can then send it away, and it appears whenever you create your pact weapon. The bond ends if you die, bind another weapon, or perform the ritual again to break it.',
  },
  {
    name: 'Pact of the Chain',
    learns: 'Find Familiar',
    text: 'You learn *Find Familiar* and can cast it as a ritual. Your familiar can take one of the usual forms or a special one: an imp, a pseudodragon, a quasit or a sprite. When you take the Attack action, you can give up one of your own attacks to let your familiar make one attack with its reaction.',
  },
  {
    name: 'Pact of the Tome',
    cantrips: 3,
    text: 'Your patron gives you a Book of Shadows. Choose three cantrips from any class’s spell list (they needn’t be from the same list); while the book is on you, you can cast them at will, they count as warlock cantrips for you, and they don’t count against the number of cantrips you know. If you lose the book, a one-hour ceremony during a short or long rest makes a new one (the old one is destroyed).',
  },
];
