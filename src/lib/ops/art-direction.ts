export type DirectionOption = { letter: string; note: string; imageId: string };
export type Direction = { round: number; question: string; options: DirectionOption[] };

const LETTERS = "ABCDE";
const HEAD = /^ART DIRECTION \(round (\d+)\): (.+)$/;

/**
 * An art-direction question (ops-hub contract v3.96) from its text and image ids, as splitImages gives them: 2 to 5
 * options, letters in order, one image each. Null for any other text, an older text-only question included.
 */
export function parseDirection(text: string, ids: string[]): Direction | null {
  const [first, ...lines] = text.split("\n");
  const head = HEAD.exec(first);
  if (!head || lines.length < 2 || lines.length > LETTERS.length || lines.length !== ids.length) return null;
  if (!lines.every((l, i) => l.startsWith(`${LETTERS[i]}: `))) return null;
  return {
    round: Number(head[1]),
    question: head[2],
    options: lines.map((l, i) => ({ letter: LETTERS[i], note: l.slice(3), imageId: ids[i] })),
  };
}
