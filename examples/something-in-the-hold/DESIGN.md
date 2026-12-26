# Design of the interface

The look of the ship itself is in `art/prompts/rooms.md` and `AGENTS.md`. This file is about the screens and the HUD. Tokens: `game/data/theme.css`. Rules: `game/client/page/ship.css`. Frames: `game/assets/ui/draw.py`.

## Concept

The interface is a part of the freighter. **Glass is what the ship tells you. Enamel is what you can press.**

- Glass: dark green-black screens with a thin line, light letters. The HUD, the briefing, the settings, the legal texts.
- Enamel: painted plates with dark stencil letters, chips and bolts. Each button, each tab, each key.
- Yellow: the thing that you use now. The focus and the hover in a menu, the key in a prompt, the goal on the map. It is the yellow of the usable things in the level.

The one joke: the O of the name is a porthole, and somebody with three eyes looks in.

## Colors

| Token | Use |
|---|---|
| `--ship-glass`, `--ship-black` | Glass, and the dark behind the menus |
| `--ship-text`, `--ship-text-soft` | Letters on glass, less important ones |
| `--ship-amber` | A heading or a value on glass, a bar that fills, a countdown |
| `--ship-cream`, `--ship-ink` | Enamel and its letters. Titles on a dark ground are cream |
| orange plate | The first thing to do on a screen, and the open tab |
| `--ship-yellow` | Only for "use this now" |
| `--ship-red` | Only for danger: low health, low ammo, an opponent, a hit |

Purple and shining mint belong to the aliens. The interface never uses them.

## Type

Both fonts have the Open Font License (`game/assets/fonts/`).

| Element | Font | Size | Weight |
|---|---|---|---|
| Name on the title | Saira Stencil One | 12.4 % of the window height, capitals. Three lines of one width, orange bars beside "IN THE" | 400 |
| Title of a screen | Saira Stencil One | 7 % of the height, 2 to 4 rem | 400 |
| Plate | Saira Stencil One | 1.25 rem, the first one 1.75 rem | 400 |
| Rounds | Saira Semi Condensed | 3.1 rem | 700 |
| Objective, prompt, message | Saira Semi Condensed | 1.2 to 1.35 rem | 600 |
| Text on glass | Saira Semi Condensed | 1 to 1.3 rem | 500 |

Stencil only on enamel and in titles. Never for a sentence, never for a value in a fight. No line in capitals, except the name on the title.

## Space and corners

- No corner has 90 degrees. All of them are cut at 45 degrees, by the frame picture or by `clip-path`.
- The left edge of the menus is 5 % of the width. The HUD keeps 1.25 rem to the edge.
- Each part of the HUD has one place: upper left where, upper middle what to do, lower left the body, lower right the hands, middle only the crosshair and short messages.
- The slots stand below the rounds, so nothing jumps when a tool without rounds is in the hand.

## Motion

Only these: the visitor in the porthole looks around and blinks. A photo of the loading screen moves slowly. The bars fill. The picture goes out in 0.7 seconds when the player is down. A plate moves down by a hair when it is pressed. With reduced motion, the visitor stands still and nothing fades.

## Avoid

- Neon cyan, purple, glow around letters, gradients on letters.
- Round corners, circles as buttons.
- Scan lines, noise or false data on the glass: the text must be easy to read.
- Text without glass over the picture of the game. "You are down" is the only exception, because the picture is dark then.
- A value that the player does not need in this moment.
- Another word for a thing that already has one.
