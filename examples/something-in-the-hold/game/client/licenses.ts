import type { License } from "@kit/client/parts";
import saira from "../assets/fonts/OFL-saira-semi-condensed.txt?raw";
import sairaStencil from "../assets/fonts/OFL-saira-stencil-one.txt?raw";

/** The licenses of the fonts and works that only this game has. The legal panel shows them with those of the engine. */
export const licenses: readonly License[] = [
  { name: "Quaternius Universal Base Characters and Universal Animation Library", use: "The grey figure, its skeleton and its moves", text: "CC0 1.0 Universal (public domain). https://quaternius.com" },
  { name: "Something in the Hold (soundtrack)", use: "The music", text: "Made by Albert Bozesan with Suno (Pro plan)." },
  { name: "Saira Stencil One", use: "The font of the plates and titles", text: sairaStencil },
  { name: "Saira Semi Condensed", use: "The font of the screens", text: saira },
];
