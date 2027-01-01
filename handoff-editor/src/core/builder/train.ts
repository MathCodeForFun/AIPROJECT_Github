import { FUNCTION_EXAMPLES, PAGE_EXAMPLES, UNKNOWN } from "./examples";
import { FUNCTION_TOPICS } from "./functions";
import { chanceOf, features, tokens, Trained, UNKNOWN_WORD } from "./model";
import { PAGE_TOPICS } from "./page";

/** Trains the Code Builder's model. `npm run train` runs this and saves the result as model.json. */

const PASSES = 14;
const STEP = 0.25;
const SHRINK = 2e-5;

/** The same numbers every time, so that training twice gives the same model. */
function makeRandom(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ASK_THING = ["*", "add *", "make *", "create *", "build me *", "I want *", "I need *", "can you add * to my page", "put * on the page", "could you make me *", "show *", "a page with *", "make a website with *", "how do I make *", "give me *", "let me have *", "let people use *", "I would like *"];
const ASK_ACTION = ["*", "write a function to *", "write a function that can *", "a function that will *", "javascript to *", "python code to *", "write code to *", "how do I *", "python program to *", "make a function to *", "* in python", "* in javascript", "create a javascript function to *", "I need code to *"];
const SUBJECTS = "dogs cats space bakery school football music travel family garden club shop cars books movies art science history cooking animals".split(" ");

interface Sample {
  said: string[];
  labels: number[];
}

export function makeSamples(random: () => number): { labels: string[]; samples: Sample[] } {
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  const labels = [...PAGE_TOPICS, ...FUNCTION_TOPICS].map((topic) => topic.id);
  const samples: Sample[] = [];
  const learn = (text: string, ids: string[]) => {
    const said = tokens(text);
    const numbers = ids.map((id) => labels.indexOf(id));
    samples.push({ said, labels: numbers });
    // The same again with a strange word in it, so that one unknown word doesn't throw it off.
    if (random() < 0.4) samples.push({ said: said.toSpliced(Math.floor(random() * (said.length + 1)), 0, UNKNOWN_WORD), labels: numbers });
  };
  const wrap = (ways: string[], text: string) => pick(ways).replace("*", () => text);

  const things = PAGE_TOPICS.flatMap((topic) => [...topic.phrases.map((p) => `a ${p}`), topic.name, ...PAGE_EXAMPLES[topic.id]].map((text) => ({ id: topic.id, text })));
  const actions = FUNCTION_TOPICS.flatMap((topic) => [...topic.phrases, topic.does, ...FUNCTION_EXAMPLES[topic.id]].map((text) => ({ id: topic.id, text })));
  for (const { id, text } of things) {
    for (let i = 0; i < 8; i++) learn(wrap(ASK_THING, text), [id]);
  }
  for (const { id, text } of actions) for (let i = 0; i < 8; i++) learn(wrap(ASK_ACTION, text), [id]);
  for (const text of UNKNOWN) for (let i = 0; i < 10; i++) learn(wrap(random() < 0.5 ? ASK_THING : ASK_ACTION, text), []);
  for (const way of [...ASK_THING, ...ASK_ACTION]) {
    for (let i = 0; i < 12; i++) learn(way.replace("*", pick(["something", UNKNOWN_WORD, `a ${pick(SUBJECTS)}`, "", `${UNKNOWN_WORD} game`, `a page about ${pick(SUBJECTS)}`, `a website for my ${pick(SUBJECTS)}`]).replace("?", "zzxq")), []);
  }
  // Several things in one request.
  for (let i = 0; i < 4000; i++) {
    const wanted = [...new Map(Array.from({ length: 2 + Math.floor(random() * 3) }, () => pick(things)).map((thing) => [thing.id, thing])).values()];
    const texts = wanted.map((thing) => thing.text);
    const list = texts.length > 1 ? `${texts.slice(0, -1).join(", ")} and ${texts.at(-1)}` : texts[0];
    learn(random() < 0.5 ? `make a page about ${pick(SUBJECTS)} with ${list}` : wrap(ASK_THING, list), wanted.map((thing) => thing.id));
  }
  return { labels, samples };
}

export function train(): Trained & { samples: number } {
  const random = makeRandom(7);
  const { labels, samples } = makeSamples(random);

  const seen = new Map<string, number>();
  for (const { said } of samples) for (const { name } of features(said)) seen.set(name, (seen.get(name) ?? 0) + 1);
  // A pair of words has to come up a few times to mean anything. Pairs with an unknown word never do.
  const vocabulary = [...seen].filter(([name, times]) => name === UNKNOWN_WORD || (!name.includes(UNKNOWN_WORD) && name !== "zzxq" && times >= (name.includes(" ") ? 8 : 2))).map(([name]) => name).sort();
  const index = new Map(vocabulary.map((name, i) => [name, i]));
  const rows = samples.map(({ said, labels: right }) => {
    const words = said.map((word) => (index.has(word) ? word : UNKNOWN_WORD));
    return { right: new Set(right), on: [...features(words).flatMap(({ name }) => (index.has(name) ? [index.get(name)!] : [])), vocabulary.length] };
  });

  // Logistic regression: guess, compare with the right answer, and move each weight a little towards it.
  const weights = new Float64Array((vocabulary.length + 1) * labels.length);
  const moved = new Float64Array(weights.length).fill(1e-6);
  for (let pass = 0; pass < PASSES; pass++) {
    for (let i = rows.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [rows[i], rows[j]] = [rows[j], rows[i]];
    }
    for (const { right, on } of rows) {
      for (let label = 0; label < labels.length; label++) {
        let score = 0;
        for (const row of on) score += weights[row * labels.length + label];
        const miss = chanceOf(score) - (right.has(label) ? 1 : 0);
        if (Math.abs(miss) < 1e-3) continue;
        for (const row of on) {
          const at = row * labels.length + label;
          const slope = miss + SHRINK * weights[at];
          moved[at] += slope * slope;
          weights[at] -= (STEP * slope) / Math.sqrt(moved[at]);
        }
      }
    }
  }

  const scale = weights.reduce((most, weight) => Math.max(most, Math.abs(weight)), 0) / 127;
  const bytes = Int8Array.from(weights, (weight) => Math.round(weight / scale));
  return { labels, vocabulary, scale, weights: Buffer.from(bytes.buffer).toString("base64"), samples: samples.length };
}
