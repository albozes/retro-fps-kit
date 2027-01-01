// The play in a headset (WebXR). It loads only in a game with `"vr": true` in game.json, and only on a device with a headset.
// It reads the head and the controllers, and gives the same abstract actions as the other devices. The sim gets the view
// from the head and the aim from the right hand.
import { Group, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Quaternion, SphereGeometry, Vector3 } from "three";
import type { Object3D } from "three";
import { HAND_REACH, eyeHeight, wrapAngle } from "@kit/sim";
import type { Hand } from "@kit/sim";
import data from "../data/vr.json" with { type: "json" };
import { BUTTON_ACTIONS } from "../input/devices.ts";
import type { Actions, ButtonAction, ToolWish } from "../input/devices.ts";
import type { Look } from "../input/aimAssist.ts";
import type { RumbleEffect } from "../input/rumble.ts";
import { cleanStick } from "../input/stick.ts";
import type { GameView } from "../view/gameView.ts";
import type { HudShown } from "../ui/hud.ts";
import look from "@game/data/view/look.json" with { type: "json" };
import { HudPanels } from "./hudPanels.ts";
import type { WorldMark } from "./worldMarks.ts";
import { EmptyHand } from "./emptyHand.ts";
import { MenuPanel } from "./menuPanel.ts";
import { Rig, anglesOf } from "./rig.ts";
import type { Place } from "./rig.ts";
import { TwoHands } from "./twoHands.ts";

export interface HeadsetFrame {
  readonly actions: Actions;
  readonly look: Look;
  /** Undefined while the right controller is off or out of view: the head aims. */
  readonly hand: Hand | undefined;
  readonly tool: ToolWish;
}

export interface HeadsetHandlers {
  /** Draws one picture of the game. The headset gives the time. */
  readonly frame: (time: number) => void;
  /** The player took the headset off, or its menu covers the game. */
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onEnd: () => void;
  /** The player wants the menu, or closes it. */
  readonly onMenu: () => void;
  /** The hand points at another button. */
  readonly onHover: () => void;
  /** The hand presses a text field. */
  readonly onField: (field: HTMLInputElement) => void;
}

type Side = "left" | "right";

export class Headset {
  private readonly rig = new Rig(data.leashMeters);
  /** Three.js puts the two eyes at this camera. It stands in the room, and the room stands in the world. */
  private readonly eyes = new PerspectiveCamera(80, 1, 0.05, 100);
  private readonly room = new Group();
  /** The right hand in the world. The weapon hangs in it. */
  private readonly palm = new Group();
  /** The empty hands and the dot. */
  private readonly loose = new Group();
  private readonly dot = new Mesh(new SphereGeometry(1, 12, 8), new MeshBasicMaterial({ color: data.dot.color, fog: false, transparent: true, opacity: data.dot.opacity, depthWrite: false }));
  private readonly session: XRSession;
  private readonly space: XRReferenceSpace;
  private readonly view: GameView;
  private readonly menuPanel: MenuPanel;
  private readonly handlers: HeadsetHandlers;
  /** A screen of the page is open. */
  private inMenu = false;
  /**
   * The buttons that were down when a screen closed. Each one does nothing in the game until the player lets it go.
   * Each button counts alone: a finger that rests on the grip does not block the trigger.
   */
  private readonly swallowed = new Set<string>();
  private menuHeld = true;
  /** When the button of the menu went down. */
  private pressSince: number | undefined;
  /** `place` ran for this picture. */
  private placed = false;
  private head: Place | undefined;
  private right: Place | undefined;
  private left: Place | undefined;
  private readonly twoHands = new TwoHands(data.twoHands);
  private readonly hands: { [side in Side]?: EmptyHand | undefined } = {};
  /** The hands that point at a menu. */
  private readonly pointers: { [side in Side]?: EmptyHand | undefined } = {};
  private readonly panels = new HudPanels();
  private hit = false;
  private started = false;
  /** The room stands for a screen before the first picture of the game. */
  private waits = false;
  private given: number | undefined;
  /** The turn that the room gets when the screen closes, in radians. */
  private owed = 0;
  private turnReady = true;
  private toolHeld = false;
  private crouchOn = false;
  private crouchHeld = false;
  private runOn = false;
  /** The player ducks in the room: the picture goes down with the head already, not also with the crouch of the game. */
  private ducks = false;
  /** The crouch of the game does not move the picture by this height, in meters. */
  private lift = 0;

  /** Call it in a click: the browser gives the headset only then. */
  static async start(view: GameView, handlers: HeadsetHandlers): Promise<Headset> {
    const session = await navigator.xr!.requestSession("immersive-vr", { requiredFeatures: ["local-floor"] });
    try {
      const space = await session.requestReferenceSpace("local-floor");
      await view.enterHeadset(session, handlers.frame, data);
      return new Headset(view, session, space, handlers);
    } catch (error) {
      await session.end();
      view.leaveHeadset();
      throw error;
    }
  }

  private constructor(view: GameView, session: XRSession, space: XRReferenceSpace, handlers: HeadsetHandlers) {
    this.view = view;
    this.session = session;
    this.space = space;
    this.handlers = handlers;
    this.menuPanel = new MenuPanel(handlers.onHover, handlers.onField);
    this.room.matrixAutoUpdate = false;
    this.room.add(this.eyes);
    this.dot.visible = false;
    this.palm.add(view.weapon.root);
    view.weapon.inHand = true;
    view.weapon.head = view.camera;
    view.add(this.palm);
    this.loose.add(this.dot);
    view.add(this.loose);
    view.headsetHands = this.loose;
    view.add(this.panels.root);
    view.headsetOnly = this.panels.root;
    space.addEventListener("reset", () => this.recenter());
    session.addEventListener("visibilitychange", () => (session.visibilityState === "visible" ? handlers.onResume() : handlers.onPause()));
    session.addEventListener("end", () => {
      view.weapon.inHand = view.weapon.leftHolds = view.weapon.stowed = false;
      view.weapon.head = undefined;
      view.camera.add(view.weapon.root);
      this.palm.removeFromParent();
      this.loose.removeFromParent();
      view.headsetHands = undefined;
      view.headsetOnly = undefined;
      this.panels.dispose();
      this.menuPanel.dispose();
      for (const hand of [...Object.values(this.hands), ...Object.values(this.pointers)]) hand?.dispose();
      view.leaveHeadset();
      handlers.onEnd();
    });
  }

  /** The player asked the headset for a new middle: the room and the open screen stand before the head again. */
  private recenter(): void {
    this.started = this.waits = false;
    this.menuPanel.recenter();
  }

  /** The new head. A head cannot turn or move so far between two pictures: then the headset has a new middle and did not tell it. */
  private see(pose: XRViewerPose): void {
    const [old, now] = [this.head, performance.now()];
    this.head = placeOf(pose.transform);
    if (old && now - this.seen < 50 && (old.turn.angleTo(this.head.turn) > Math.PI / 6 || old.position.distanceTo(this.head.position) > 0.5)) this.recenter();
    this.seen = now;
  }
  private seen = 0;

  end(): void {
    // A second end of the same session is an error of the browser.
    this.session.end().catch((error: unknown) => console.info("The headset ended already.", error));
  }

  /** Reads the head and the hands of this picture. `look`: the look of the game. A change of it since the last picture turns the player (a new life, a train in a curve). */
  read(look: Look): HeadsetFrame {
    const frame = this.view.headsetFrame();
    const pose = frame?.getViewerPose(this.space);
    if (pose) this.see(pose);
    this.times.push(performance.now());
    if (this.times.length > 600) this.times.shift();
    const { head } = this;
    if (!head) return { actions: NOTHING, look, hand: undefined, tool: { steps: 0 } };
    // Behind a screen, the game can turn the player, for example to the start of a mission. The sky must not jump, so the
    // room turns when the screen closes.
    if (!this.started) {
      this.started = true;
      if (this.inMenu && this.waits) this.owed = look.yaw - anglesOf(this.rig.turned(head.turn)).yaw;
      else this.rig.start(head, look.yaw);
    } else if (this.given !== undefined) this.owed += wrapAngle(look.yaw - this.given);
    if (!this.inMenu && this.owed !== 0) {
      this.rig.turn(wrapAngle(this.owed), head);
      this.owed = 0;
    }

    const [left, right] = [this.source("left"), this.source("right")];
    const [walk, turn] = [stickOf(left), stickOf(right)];
    if (this.inMenu) this.turnReady = false;
    else if (this.turnReady && Math.abs(turn.x) >= data.turnFrom) {
      this.turnReady = false;
      this.rig.turn((-Math.sign(turn.x) * data.turnDegrees * Math.PI) / 180, head);
    } else if (Math.abs(turn.x) < data.turnBackAt) this.turnReady = true;
    const toolHeld = holds(left, "left", "tool") || holds(right, "right", "tool");
    const steps = toolHeld && !this.toolHeld ? 1 : 0;
    this.toolHeld = toolHeld;
    this.rig.hold(head);

    for (const key of this.swallowed) if (!this.downKeys().includes(key)) this.swallowed.delete(key);
    const plays = (action: ButtonAction) => holds(left, "left", action, this.swallowed) || holds(right, "right", action, this.swallowed);
    const held = Object.fromEntries(BUTTON_ACTIONS.map((action) => [action, plays(action)])) as Record<ButtonAction, boolean>;
    held[MENU_HOLD] = this.askMenu(left, held[MENU_HOLD]);
    this.right = frame && this.palmOf(frame, right);
    this.left = frame && this.palmOf(frame, left);
    this.holdFront(holds(left, "left", "hold", this.swallowed), held);
    const drop = this.rig.drop(head);
    this.ducks = drop > (this.ducks ? data.standMeters : data.duckMeters);
    if (held.crouch && !this.crouchHeld) this.crouchOn = !this.crouchOn;
    this.crouchHeld = held.crouch;
    const move = cleanStick(walk.x, walk.y);
    this.runOn = (this.runOn || held.run) && (move.x !== 0 || move.y !== 0);
    if (this.runOn || held.jump) this.crouchOn = false;

    const seen = anglesOf(this.rig.turned(head.turn));
    const view = { yaw: wrapAngle(seen.yaw + this.owed), pitch: seen.pitch };
    this.given = view.yaw;
    return {
      actions: { moveRight: move.x, moveForward: -move.y || 0, look: { yaw: 0, pitch: 0 }, held: { ...held, run: this.runOn, crouch: this.crouchOn || this.ducks } },
      look: view,
      hand: this.right && this.rig.hand({ position: this.right.position, turn: this.weaponTurn(this.right) }, this.lift, this.view.weapon.barrelHeight, HAND_REACH),
      tool: { steps },
    };
  }

  /** The left hand takes the front of a two-hand weapon, or lets it go. At the front, a button with a second action does it only after a short press. */
  private holdFront(down: boolean, held: Record<ButtonAction, boolean>): void {
    const { weapon } = this.view;
    const tapped = this.twoHands.update(down, this.right, this.left, weapon.front, performance.now() / 1000);
    for (const action of HOLD_SHARES) if (this.twoHands.owns || tapped) held[action] = tapped;
    const holding = this.twoHands.turn !== undefined;
    if (holding && !weapon.leftHolds) this.pulse("left", 0.5, 35);
    weapon.leftHolds = holding;
  }

  /** The turn of the weapon in the room: along both hands, or as the right hand turns it. */
  private weaponTurn(right: Place): Quaternion {
    return this.twoHands.turn ?? right.turn;
  }

  /**
   * The menu button of the left controller, where the browser gives it, or a long press of the button `holdButton`.
   * Gives true for one picture after a short press: then the button does its own action.
   */
  private askMenu(left: XRInputSource | undefined, down: boolean): boolean {
    const now = performance.now();
    const long = this.pressSince !== undefined && now - this.pressSince > data.menu.holdSeconds * 1000;
    const short = !down && this.pressSince !== undefined && !long;
    this.pressSince = down ? (this.pressSince ?? now) : undefined;
    const held = holds(left, "left", "menu") || (down && long);
    if (held && !this.menuHeld) this.handlers.onMenu();
    this.menuHeld = held;
    return short;
  }

  /**
   * Draws the open screen of the page. Call it after each picture of the game, without a screen too.
   * `overLevel`: the game drew the stopped level already. Else the sky is around the player. `character`: whose hands point.
   */
  menu(screen: HTMLElement | undefined, seconds: number, overLevel: boolean, character: string): void {
    const wasPlaced = this.placed;
    this.placed = false;
    if (!screen) {
      if (this.inMenu) for (const key of this.downKeys()) this.swallowed.add(key);
      this.inMenu = this.view.weapon.stowed = false;
      this.menuPanel.close();
      return;
    }
    this.inMenu = this.view.weapon.stowed = true;
    if (!wasPlaced) this.stay();
    const { head } = this;
    if (!head) return;
    const [left, right] = [this.source("left"), this.source("right")];
    if (!wasPlaced) this.askMenu(left, holds(left, "left", MENU_HOLD));
    const pressed = (source: XRInputSource | undefined, side: Side) => holds(source, side, side === "right" ? "fire" : "special") || (source?.gamepad?.buttons[4]?.value ?? 0) > data.triggerThreshold && side === "right";
    // The right hand is the first one: it points until the left one presses.
    const touched = this.menuPanel.update(screen, seconds, head, this.rig.matrix, [{ place: this.right, pressed: pressed(right, "right"), tip: this.pointing("right", character) }, { place: this.left, pressed: pressed(left, "left"), tip: this.pointing("left", character) }], overLevel, this.view.haze);
    this.pressing = pressed(right, "right") || pressed(left, "left");
    if (touched !== undefined) this.pulse(touched === 0 ? "right" : "left", 0.25, 18);
    this.view.renderMenu(this.menuPanel.scene, overLevel);
  }

  /** The hand that points at a menu. Gives the end of its finger, when its model is there. */
  private pointing(side: Side, character: string): Vector3 | undefined {
    this.pointers[side] = this.handOf(this.pointers[side], character, side, this.menuPanel.scene, true);
    const [hand, place] = [this.pointers[side], this[side]];
    if (!hand) return undefined;
    hand.root.visible = place !== undefined;
    if (place) hand.place(place.position.clone().applyMatrix4(this.rig.matrix), this.rig.turned(place.turn), this.view.camera);
    return hand.tip;
  }

  /** The hand model of a character, or the old one while the new one loads. */
  private handOf(old: EmptyHand | undefined, character: string, side: Side, home: Object3D, points: boolean): EmptyHand | undefined {
    if (old?.character === character) return old;
    const model = this.view.handModel(character);
    if (!model) return old;
    old?.dispose();
    const hand = new EmptyHand(model, character, look.firstPerson.handScale, side === "left" ? "l" : "r", points);
    home.add(hand.root);
    return hand;
  }

  /** The player presses the trigger on a screen of the page. */
  pressing = false;

  /** Reads the head and the hands while the game does not run, and stands on one place. */
  private stay(): void {
    const frame = this.view.headsetFrame();
    const pose = frame?.getViewerPose(this.space);
    if (pose) this.see(pose);
    if (!frame || !this.head) return;
    this.right = this.palmOf(frame, this.source("right"));
    this.left = this.palmOf(frame, this.source("left"));
    // Only once: a new start on each picture turned the room with the head. The first picture of the game starts it again.
    if (!this.started && !this.waits) this.rig.start(this.head, 0);
    this.waits = true;
    this.lies = false;
    this.cover = 0;
    this.rig.stand();
    this.rig.place(new Vector3(0, eyeHeight(), 0));
    this.room.matrix.copy(this.rig.matrix);
    this.room.updateMatrixWorld(true);
    this.view.placeHeadset(this.eyes);
  }

  /** The place of the palm, and the direction in which the controller points. */
  private palmOf(frame: XRFrame, source: XRInputSource | undefined): Place | undefined {
    if (!source?.gripSpace) return undefined;
    const [grip, ray] = [frame.getPose(source.gripSpace, this.space), frame.getPose(source.targetRaySpace, this.space)];
    return grip && ray ? { position: placeOf(grip.transform).position, turn: placeOf(ray.transform).turn } : undefined;
  }

  private dark = 0;
  private alone = false;
  /** How black the picture is, 0 to 1. `alone`: a view of a moment, without hands. */
  dim(dark: number, alone: boolean): void {
    [this.dark, this.alone] = [dark, alone];
  }

  /** The picture comes back from black. */
  reveal(): void {
    this.cover = 1;
  }

  /**
   * The person is down, or stands again. Call it on each picture. The picture goes to black for a moment, and then the
   * player lies on the floor: a view that falls and turns by itself makes people sick.
   */
  fall(down: boolean, seconds: number): void {
    const { blackSeconds, backSeconds, degrees } = data.down;
    if (!down && this.lies) {
      this.lies = false;
      this.cover = 1;
      this.rig.stand();
    } else if (down && !this.lies) {
      this.cover = Math.min(1, this.cover + seconds / blackSeconds);
      if (this.cover < 1 || !this.head) return;
      this.lies = true;
      this.rig.lie(this.head, anglesOf(this.rig.turned(this.head.turn)).yaw, (degrees * Math.PI) / 180);
    } else this.cover = Math.max(0, this.cover - seconds / backSeconds);
  }
  private lies = false;
  private cover = 0;

  /** Both controllers shake now. Call it on each picture. */
  shake(strength: number): void {
    const now = performance.now();
    if (now - this.shaken < 90) return;
    this.shaken = now;
    for (const side of ["left", "right"] as const) this.pulse(side, strength, 110);
  }
  private shaken = 0;

  /** The HUD and the left hand. `shown` is undefined while the game does not play. */
  show(shown: HudShown | undefined, character: string, seconds: number, marks: readonly WorldMark[]): void {
    this.panels.root.visible = shown !== undefined;
    this.hit = shown?.hit === true;
    const palm = this.left?.position.clone().applyMatrix4(this.rig.matrix);
    this.showHand("left", character, shown !== undefined && !this.alone && !this.lies && !this.view.weapon.leftHolds);
    // The weapon brings its own right hand.
    this.showHand("right", character, shown !== undefined && !this.alone && shown.health > 0 && !this.view.weapon.root.visible);
    if (shown) this.panels.update(shown, seconds, this.view.camera, palm, this.view.weapon.leftHolds, Math.max(this.dark, this.cover), this.alone, marks, this.rig.tip);
  }

  private showHand(side: Side, character: string, visible: boolean): void {
    this.hands[side] = this.handOf(this.hands[side], character, side, this.loose, false);
    const [hand, place] = [this.hands[side], this[side]];
    if (!hand) return;
    hand.root.visible = visible && place !== undefined;
    if (place) hand.place(place.position.clone().applyMatrix4(this.rig.matrix), this.rig.turned(place.turn), this.view.camera);
  }

  /** Puts the player at the eye of the game. `crouched`: how far the crouch of the game lowers the eye, in meters. `eye` has it already. */
  place(eye: readonly [number, number, number], crouched: number): void {
    this.placed = true;
    // While the player ducks, and until the figure stands again, only the real head moves the picture.
    if (crouched === 0) this.lift = 0;
    else if (this.ducks || this.lift > 0) this.lift = crouched;
    this.rig.place(new Vector3(eye[0], this.lies ? eye[1] + crouched - eyeHeight() + data.down.eyeMeters : eye[1] + this.lift, eye[2]));
    this.room.matrix.copy(this.rig.matrix);
    this.room.updateMatrixWorld(true);
    this.view.placeHeadset(this.eyes);
    if (!this.right) return;
    this.palm.position.copy(this.right.position).applyMatrix4(this.rig.matrix);
    this.palm.quaternion.copy(this.rig.turned(this.weaponTurn(this.right)));
  }

  /** Shows the point where a shot goes. */
  aimAt(point: Vector3 | undefined): void {
    this.dot.visible = point !== undefined;
    if (!point) return;
    this.dot.position.copy(point);
    this.dot.scale.setScalar((this.hit ? data.hitScale : 1) * data.dot.share * Math.max(0.5, point.distanceTo(this.view.camera.position)));
  }

  rumble(effect: RumbleEffect): void {
    this.pulse("right", Math.min(1, Math.max(effect.strong, effect.weak)), effect.seconds * 1000);
  }

  private pulse(side: Side, strength: number, milliseconds: number): void {
    const motor = this.source(side)?.gamepad?.hapticActuators?.[0] as { pulse?(strength: number, milliseconds: number): Promise<unknown> } | undefined;
    motor?.pulse?.(strength, milliseconds).catch((error: unknown) => console.warn("The controller did not rumble.", error));
  }

  /** The times of the last 600 pictures, in milliseconds. */
  private readonly times: number[] = [];

  /** The speed of the last pictures: per second, and the share that came late (more than 1.5 times the normal time). */
  private speed(): object {
    const steps = this.times.slice(1).map((time, i) => time - this.times[i]!).sort((a, b) => a - b);
    const middle = steps[steps.length >> 1] ?? 0;
    return { perSecond: Math.round((1000 * steps.length) / Math.max(1, steps.reduce((sum, step) => sum + step, 0))), late: steps.filter((step) => step > middle * 1.5).length / Math.max(1, steps.length), wanted: this.session.frameRate };
  }

  /** The state for the tests. */
  probe(): object {
    const at = new Vector3();
    return { yaw: this.rig.yaw, lift: this.lift, ducks: this.ducks, dot: this.dot.visible ? this.dot.position.toArray() : undefined, palm: this.palm.getWorldPosition(at).toArray(), muzzle: this.view.weapon.muzzle().toArray(), far: this.eyes.far, text: this.panels.text, marks: this.panels.marks.names, lies: this.lies, eye: this.view.camera.position.toArray(), speed: this.speed(), menu: this.menuPanel.probe, front: this.view.weapon.front?.toArray(), leftHolds: this.view.weapon.leftHolds, leftHand: this.hands.left?.root.visible === true, rightHand: this.hands.right?.root.visible === true };
  }

  /** The buttons that are down now, as "left 1". */
  private downKeys(): string[] {
    return (["left", "right"] as const).flatMap((side) => (this.source(side)?.gamepad?.buttons ?? []).flatMap(({ value }, index) => (value > data.triggerThreshold ? [`${side} ${index}`] : [])));
  }

  private source(side: Side): XRInputSource | undefined {
    return [...this.session.inputSources].find(({ handedness, gamepad }) => handedness === side && gamepad);
  }
}

/** The button of the left hand that opens the menu with a long press. */
const MENU_HOLD = data.menu.holdButton as ButtonAction;

/** The actions on the button that holds the front of a weapon. */
const HOLD_SHARES = (Object.entries(data.bindings.left) as [string, number[]][]).flatMap(([action, buttons]) => ((BUTTON_ACTIONS as readonly string[]).includes(action) && buttons.some((button) => data.bindings.left.hold.includes(button)) ? [action as ButtonAction] : []));

const NOTHING: Actions = { moveRight: 0, moveForward: 0, look: { yaw: 0, pitch: 0 }, held: Object.fromEntries(BUTTON_ACTIONS.map((action) => [action, false])) as Record<ButtonAction, boolean> };

function placeOf({ matrix }: XRRigidTransform): Place {
  const [position, turn] = [new Vector3(), new Quaternion()];
  new Matrix4().fromArray(matrix).decompose(position, turn, new Vector3());
  return { position, turn };
}

/** The stick of a controller: the axes 2 and 3. 0 and 1 are a touch pad. */
function stickOf(source: XRInputSource | undefined): { x: number; y: number } {
  return { x: source?.gamepad?.axes[2] ?? 0, y: source?.gamepad?.axes[3] ?? 0 };
}

function holds(source: XRInputSource | undefined, side: Side, action: ButtonAction | "tool" | "menu" | "hold", without?: ReadonlySet<string>): boolean {
  const indices = (data.bindings[side] as Partial<Record<ButtonAction | "tool" | "menu" | "hold", number[]>>)[action] ?? [];
  return indices.some((index) => !without?.has(`${side} ${index}`) && (source?.gamepad?.buttons[index]?.value ?? 0) > data.triggerThreshold);
}
