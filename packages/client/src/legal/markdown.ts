/** The small part of Markdown that the legal texts use: headings, paragraphs and `**bold**`. */
export interface Block {
  /** 1 to 3 for a heading, 0 for a paragraph. */
  readonly level: number;
  /** A line break in the file is a line break on the screen. */
  readonly lines: readonly string[];
}

export function parseBlocks(source: string): Block[] {
  return source
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .map((part) => {
      const heading = /^(#{1,3}) (.*)$/.exec(part);
      return heading ? { level: heading[1]!.length, lines: [heading[2]!] } : { level: 0, lines: part.split("\n") };
    });
}

/** Splits a line at `**`. The parts at odd places are bold. */
export const boldParts = (line: string): string[] => line.split("**");
