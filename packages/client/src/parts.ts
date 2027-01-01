// The door of the client for the modules of a game (`game/client/modules.ts`). It needs no page at import, so unit tests
// and films can load a module. The screens of a game use the other door: "@kit/client" (kit.ts).
export type { Card, Cue } from "./cinema/api.ts";
export { ease as filmEase } from "./cinema/camera.ts";
export type { CardMaker, CardView } from "./cinema/cards.ts";
export { pictureUrl, textureUrl } from "./gameFiles.ts";
export type {
  CarriedThing, ClientModule, FilmHost, FilmPart, GameHost, Guide, GuideNote, GuideView, HandsFrame, HeldThing, ItemLook, LevelScene, Look, MapPen, MapSign, PlayFrame, PlayPart, Prompt, ViewFrame, ViewHost, ViewPart,
} from "./module.ts";
export type { License } from "./legal/license.ts";
export { loopVolume } from "./audio/sfxRules.ts";
export { loadSettings } from "./settings.ts";
export { byId } from "./ui/dom.ts";
export type { Special } from "./ui/hud.ts";
export { bailSitFrom, bailTurns } from "./view/bail.ts";
export type { BailPose } from "./view/bail.ts";
export { loadCharacterSkin, withCharacterSkin } from "./view/characterSkin.ts";
export type { GameView, QualityTier } from "./view/gameView.ts";
export { lampEbb, lampStart, lampStop, lampWeak, roomStart } from "./view/lampStart.ts";
export { EFFECT_RENDER_ORDER } from "./view/levelModel.ts";
export { coloredBoxes } from "./view/levelView.ts";
export { addVertexSnap, createMaterial, forgetModelTexture, liftInRetro, loadSurfaceTexture } from "./view/materials.ts";
export { forgetModel, loadModel, trackLoad } from "./view/models.ts";
export type { Model } from "./view/models.ts";
export { ease, toward } from "./view/motion.ts";
export { SharedLoads } from "./view/sharedLoads.ts";
export { skyImageUrl, skySpec, skyTurn } from "./view/sky.ts";
export { heldStance } from "./view/stance.ts";
export { createWaterMaterial, waterKind, waterTime } from "./view/water.ts";
export { modelPoint, toWeaponModel } from "./view/weaponModel.ts";
export type { HoldData } from "./view/twoHandHold.ts";
export type { WeaponModel } from "./view/weaponModel.ts";
