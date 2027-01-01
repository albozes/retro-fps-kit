import type { Plugin } from "vite";

/** A copy of data without its notes: each entry whose name starts with `_` explains the file to an agent. */
export function withoutNotes(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNotes);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).flatMap(([name, part]) => (name.startsWith("_") ? [] : [[name, withoutNotes(part)]])));
}

/** The built game leaves the notes in the data files out. A player would download them for nothing. */
export function dataNotes(): Plugin {
  return {
    name: "kit-data-notes",
    apply: "build",
    enforce: "pre",
    transform: {
      filter: { id: /\.json$/ },
      handler: (code) => ({ code: JSON.stringify(withoutNotes(JSON.parse(code))), map: null }),
    },
  };
}
