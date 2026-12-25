"""The folders that the Python tools work in. The same rule as tools/build/gameFolder.ts.

ENGINE   the folder of the engine (`packages/`, `tools/`).
GAME     the folder of the game: `data/`, `assets/`, `client/`, `rules/`. The variable GAME gives its name, else `game` (in the kit repo: `starter`).
PROJECT  the folder that holds the game, `art/`, `docs/` and `review/`.

The engine is a folder of the project (`kit/`), or the engine repo is the project. So the game is in the engine folder or beside it.
raw_model() gives the file of a generated model: art/generated/<kind>/<name>_raw.glb, or any <name>_<maker>_raw.glb.
Use in a script: ENGINE, PROJECT, GAME = runpy.run_path(<this file>)["PLACES"]
"""
import glob
import os

ENGINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# The kit repo has a package.json and no game: it shows the starter. The folder `kit/` of a project has none.
_repo = os.path.isfile(os.path.join(ENGINE, "package.json")) and not os.path.isdir(os.path.join(ENGINE, "game"))
NAME = os.environ.get("GAME") or ("starter" if _repo else "game")
_places = [os.path.join(folder, NAME) for folder in (ENGINE, os.path.dirname(ENGINE))]
GAME = next((place for place in _places if os.path.isfile(os.path.join(place, "data", "game.json"))), None)
if GAME is None:
    raise RuntimeError(f"GAME={NAME}: no data/game.json in {' or '.join(_places)}.")
PROJECT = os.path.dirname(GAME)
PLACES = (ENGINE, PROJECT, GAME)


def raw_model(kind, name):
    plain = os.path.join(PROJECT, "art", "generated", kind, f"{name}_raw.glb")
    if os.path.isfile(plain):
        return plain
    # Names use `-`, so the part after the first `_` is the maker of the model.
    others = sorted(glob.glob(os.path.join(glob.escape(os.path.dirname(plain)), f"{name}_*_raw.glb")))
    if len(others) != 1:
        raise RuntimeError(f"No model {plain}." if not others else f"More than one model for {name}: {others}")
    return others[0]
