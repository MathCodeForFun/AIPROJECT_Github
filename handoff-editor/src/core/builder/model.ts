import { COLORS, nearly, stem, words } from "./language";
import trained from "./model.json";

/**
 * The Code Builder's machine learning model. It reads a request and says how likely it is to be about each thing the
 * Code Builder can make. It is a small text classifier (logistic regression on words and word pairs) that train.ts
 * trains on examples.ts. It only understands the request. The code itself is ready-made.
 */

export interface Trained {
  labels: string[];
  vocabulary: string[];
  /** One signed byte for each word and label, then one for each label's starting point. In base64. */
  weights: string;
  /** What a weight of 1 stands for. */
  scale: number;
}

export interface Guess {
  id: string;
  /** From 0 to 1. */
  chance: number;
  /** Which word points to it most, to keep things in the order they were asked for. */
  at: number;
}

/** Words that don't say what to build. Colors are read separately. */
const FILLER = new Set(["a", "an", "the", "my", "me", "i", "please", "some", "of", "it", "is", "that", "this", ...COLORS]);
/** Stands for any word the model never learned. */
export const UNKNOWN_WORD = "?";

/** The words of a request, without filler and endings. */
export const tokens = (text: string) => words(text).filter((word) => !FILLER.has(word)).map((word) => (/^\d+$/.test(word) ? "#" : stem(word)));

/** What the model looks at: each word, and each pair of words, with where it was. */
export function features(said: string[]): { name: string; at: number }[] {
  const all = said.flatMap((word, at) => [{ name: word, at }, ...(at ? [{ name: `${said[at - 1]} ${word}`, at }] : [])]);
  return [...new Map(all.reverse().map((feature) => [feature.name, feature])).values()].reverse();
}

export const chanceOf = (score: number) => 1 / (1 + Math.exp(-score));

export class Classifier {
  private readonly index: Map<string, number>;
  private readonly longWords: string[];
  private readonly weights: Int8Array;

  constructor(private readonly trained: Trained) {
    this.index = new Map(trained.vocabulary.map((name, i) => [name, i]));
    this.longWords = trained.vocabulary.filter((name) => name.length >= 5 && !name.includes(" "));
    this.weights = Int8Array.from(atob(trained.weights), (c) => c.charCodeAt(0));
  }

  get labels() {
    return this.trained.labels;
  }

  /** Every label, most likely first. */
  guess(text: string): Guess[] {
    const { labels, vocabulary, scale } = this.trained;
    const said = tokens(text).map((word) => (this.index.has(word) ? word : ((word.length >= 5 && this.longWords.find((known) => nearly(word, known))) || UNKNOWN_WORD)));
    const found = features(said).flatMap(({ name, at }) => (this.index.has(name) ? [{ row: this.index.get(name)! * labels.length, at }] : []));
    const start = vocabulary.length * labels.length;
    return labels
      .map((id, label) => {
        let score = this.weights[start + label];
        let best = { weight: 0, at: 0 };
        for (const { row, at } of found) {
          const weight = this.weights[row + label];
          score += weight;
          if (weight > best.weight) best = { weight, at };
        }
        return { id, chance: chanceOf(score * scale), at: best.at };
      })
      .sort((a, b) => b.chance - a.chance);
  }
}

let loaded: Classifier | undefined;
export const classifier = () => (loaded ??= new Classifier(trained));
