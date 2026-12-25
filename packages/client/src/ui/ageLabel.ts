// The age rating on the title screen. German first: the rule is German law.
import rating from "@game/data/view/ageRating.json" with { type: "json" };
import { byId } from "./dom.ts";

const AGES = [0, 6, 12, 16, 18];

function line(className: string, german: string, english: string): HTMLElement {
  const element = document.createElement("span");
  element.className = className;
  const second = document.createElement("span");
  second.lang = "en";
  second.textContent = english;
  element.append(german, " · ", second);
  return element;
}

/** Fills the age label of the title screen and of the invitation. A rating that the law does not know stops the game start with a clear message. */
export function showAgeLabel(): void {
  // A game without a decision yet: no label claims an age.
  const age = rating.age as number | null;
  if (age === null) {
    for (const id of ["age-label", "lobby-age-label"]) byId(id).hidden = true;
    return;
  }
  if (!AGES.includes(age)) throw new Error(`The age rating ${rating.age} in ageRating.json is not one of ${AGES.join(", ")}.`);
  const none = age === 0;
  const reasons: readonly { readonly de: string; readonly en: string }[] = rating.reasons;
  const number = document.createElement("span");
  number.className = "age-number";
  number.textContent = String(age);
  const text = document.createElement("span");
  text.className = "age-text";
  text.append(
    none ? line("age-step", "Ohne Altersbeschränkung", "All ages") : line("age-step", `Ab ${age} Jahren`, `Ages ${age}+`),
    ...(reasons.length > 0
      ? [line("age-reasons", reasons.map((reason) => reason.de).join(", "), reasons.map((reason) => reason.en).join(", "))]
      : []),
    line("age-source", "Einstufung durch den Anbieter", "Rated by the provider"),
  );
  for (const id of ["age-label", "lobby-age-label"]) {
    const label = byId(id);
    label.lang = "de";
    label.replaceChildren(number.cloneNode(true), text.cloneNode(true));
  }
}
