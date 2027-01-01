import { getCharacter, getWeapon } from "./catalog.ts";
import type { WeaponData } from "./catalog.ts";
import tuning from "@game/data/movement.json" with { type: "json" };
import { TICK_SECONDS, secondsToTicks } from "./fixedClock.ts";
import { feetInWater, raycastLevel } from "./level.ts";
import { fillMagazine, reserveOf, selectTool } from "./tools.ts";
import type { CarriedTool } from "./tools.ts";
import type { Level } from "./level.ts";
import { approach, clamp, directionFrom, hash01, wrapAngle } from "./math.ts";
import type { Vec3 } from "./math.ts";
import { keepOffNpcs, shotAtNpc } from "./npcs.ts";
import { hasRoom, moveBody, keepOffPlayers } from "./movement.ts";
import type { Obstacle } from "./movement.ts";

/** The largest angle up or down in radians. */
export const MAX_PITCH = tuning.maxPitch;
/** The height of the eye (the camera) above the feet, in meters. */
export const EYE_HEIGHT = tuning.eyeHeight;

/**
 * The hand that aims, apart from the head (VR). x, y and z: the start of the shot from the eye, along the axes of the
 * world, in meters. Without a hand, a player aims with the eye.
 */
export interface Hand {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly pitch: number;
}
/** The farthest that a hand can be from the eye on each axis, in meters. The server refuses more. */
export const HAND_REACH = 1.5;

/** The abstract actions of one player for one tick. It names no keys and no buttons. */
export interface PlayerInput {
  /** Number of the input. It increases by one for each input. */
  readonly sequence: number;
  /** -1 is left, 1 is right. */
  readonly moveRight: number;
  /** -1 is back, 1 is forward. */
  readonly moveForward: number;
  readonly yaw: number;
  readonly pitch: number;
  readonly jump: boolean;
  readonly fire: boolean;
  readonly reload: boolean;
  /** Run faster. It works only while the player moves forward and stands. */
  readonly run: boolean;
  /** Crouch: lower, slower and a smaller target. A low ceiling keeps the player down after the release. */
  readonly crouch: boolean;
  /** The server tick of the other players on this player's screen. It can have a fraction. */
  readonly viewTick: number;
  /** Use the thing in front of the player with the empty hand. Without it, no use. */
  readonly interact?: boolean;
  /** Hit with the weapon in the hand (`melee` in weapons.json). A new press swings once. Without it, no swing. */
  readonly melee?: boolean;
  /** Take the tool of this slot into the hand, from 0 (`tools.ts`). Without it, no change. */
  readonly slot?: number;
  /** Use a carried restoring item (`carry` in pickups.json). A new press uses one. */
  readonly heal?: boolean;
  /** The special button. Only a rule module uses it (`module.ts`). */
  readonly special?: boolean;
  /** The hand that aims (VR). `yaw` and `pitch` are the head then. */
  readonly hand?: Hand;
}

/** Plain data only. The server sends this record to its player without changes. */
export interface PlayerState {
  id: number;
  character: string;
  /** The costume color in a room: 1 to 3 for the second to the fourth player (`room.ts`). Undefined: the normal look. */
  costume?: number;
  /** The weapon or tool in the hand. */
  weapon: string;
  /** All tools of the player by slot, with the one in the hand. Undefined when a player carries only one (`tools.ts`). */
  tools?: readonly CarriedTool[];
  /** The number of slots. */
  carry?: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  onGround: boolean;
  yaw: number;
  pitch: number;
  /** The hand that aims (VR). Undefined: the eye aims. */
  hand?: Hand;
  jumpHeld: boolean;
  /** Ticks in which an early jump press still starts a jump at the landing. */
  jumpBufferTicks?: number;
  /** Ticks in which a jump still starts after the feet left a ledge. */
  coyoteTicks?: number;
  /** 0 stands, 1 crouches. It changes in `crouch.seconds` of `movement.json`. */
  crouch: number;
  health: number;
  /** The restoring items that the player keeps for later: the id and how many (`pickups.ts`). */
  supplies?: Readonly<Record<string, number>>;
  alive: boolean;
  /** Ticks until the player appears again. */
  respawnTicks: number;
  ammo: number;
  /** The rounds for reloads by kind of ammo (`tools.ts`). Undefined: endless. */
  reserves?: Readonly<Record<string, number>>;
  cooldownTicks: number;
  reloadTicks: number;
  /** Ticks until the shot of a weapon with `chargeSeconds`. Undefined or 0: no charge runs. */
  chargeTicks?: number;
  /** Number of shots since the player joined. The spread of a shot comes from this number. */
  shotCount: number;
  /** The extra spread in degrees from fast fire (`bloom` in weapons.json). The next shot has this spread on top. */
  bloom: number;
  /** Number of trigger pulls that did not fire because the shot came near a protected person (`npcs.ts`). The HUD shows a message. */
  blockedShots: number;
  /** Ticks until the next melee swing can start. */
  meleeTicks: number;
  /** Number of melee swings since the player joined. The client starts the swing view when it changes. */
  meleeCount: number;
  /** Why the last blocked shot did not fire: the reason of the protected person. */
  blockedBy?: string;
  /** The weapon points at the floor. It does not shoot, reload or swing. A rule module decides it. */
  lowered?: boolean;
  /** The player moves this many times faster (a bonus or a burden of a rule module). Undefined: 1. */
  speed?: number;
  /** The player reloads this many times faster. Undefined: 1. */
  reload?: number;
  /** The factor of the spread of each shot: 0.5 is twice as exact. Undefined: 1. */
  spread?: number;
  /** Players against players: the people of the level (`npcs.ts`) are not there. */
  versus?: boolean;
}

/** The height of the eye above the feet for a crouch value (0 stands, 1 crouches). */
export function eyeHeight(crouch = 0): number {
  return tuning.eyeHeight + (tuning.crouch.eyeHeight - tuning.eyeHeight) * crouch;
}

export function eyePosition(player: { x: number; y: number; z: number; crouch?: number }): Vec3 {
  return [player.x, player.y + eyeHeight(player.crouch), player.z];
}

/** The angles of the aim: the hand (VR), or the view. */
export function aimAngles(player: Pick<PlayerState, "yaw" | "pitch" | "hand">): { readonly yaw: number; readonly pitch: number } {
  return player.hand ?? player;
}

/** How far the body follows the hand of a player in VR, away from the head, in radians. */
const BODY_TURN = 1;
const BODY_TIP = 0.9;

/**
 * The angles that the others see. A person in VR looks and aims in two directions, but a figure has one: it aims where the
 * hand aims. A hand that hangs or points behind must not break the figure, so it goes only so far.
 */
export function shownAngles(player: Pick<PlayerState, "yaw" | "pitch" | "hand">): { readonly yaw: number; readonly pitch: number } {
  const { hand, yaw, pitch } = player;
  if (!hand) return { yaw, pitch };
  return { yaw: yaw + clamp(wrapAngle(hand.yaw - yaw), -BODY_TURN, BODY_TURN), pitch: clamp(hand.pitch, -BODY_TIP, BODY_TIP) };
}

/** The start of a shot: the hand (VR), or the eye. A hand that is in or behind a wall shoots from the near side of the wall. */
export function aimOrigin(player: PlayerState, level: Level): Vec3 {
  const eye = eyePosition(player);
  if (!player.hand) return eye;
  const { x, y, z } = player.hand;
  const length = Math.hypot(x, y, z);
  if (length < 1e-6) return eye;
  const way: Vec3 = [x / length, y / length, z / length];
  const wall = raycastLevel(level, eye, way, length);
  const reach = wall === undefined ? length : Math.max(0, wall - 0.02);
  return [eye[0] + way[0] * reach, eye[1] + way[1] * reach, eye[2] + way[2] * reach];
}

/** Tells if a body stands in water: on the ground, with its feet in a water box of the level. */
export function wading(player: { x: number; y: number; z: number; onGround: boolean }, level: Level): boolean {
  return player.onGround && feetInWater(level, player);
}

/**
 * Tells if a player makes a splash that guards hear: alive, standing (no crouch) and moving in water.
 * Crouched movement in water is silent.
 */
export function splashing(player: PlayerState, level: Level): boolean {
  return (
    player.alive &&
    player.crouch === 0 &&
    Math.hypot(player.vx, player.vz) >= tuning.water.splashFromSpeed &&
    wading(player, level)
  );
}

/**
 * Tells if a player makes running steps that guards hear: alive, standing, on dry ground and clearly faster than a
 * walk. A walk and a crouch are silent.
 */
export function stamping(player: PlayerState, level: Level): boolean {
  const walk = getCharacter(player.character).moveSpeed * (player.speed ?? 1);
  return (
    player.alive &&
    player.onGround &&
    player.crouch === 0 &&
    !wading(player, level) &&
    Math.hypot(player.vx, player.vz) > walk * (1 + (tuning.run.speedMultiplier - 1) / 2)
  );
}

/**
 * The speed factor of an input: run, crouch or normal. Water slows walk and run.
 * A crouch keeps its own factor: water does not make a crouch slower than the crouch speed.
 */
export function speedFactor(player: PlayerState, input: PlayerInput, level: Level): number {
  const water = wading(player, level) ? tuning.water.speedMultiplier : 1;
  if (player.crouch > 0) return Math.min(1 + (tuning.crouch.speedMultiplier - 1) * player.crouch, water);
  if (input.run && input.moveForward >= tuning.run.minForward) return tuning.run.speedMultiplier * water;
  return water;
}

function stepCrouch(player: PlayerState, input: PlayerInput, level: Level): void {
  const change = TICK_SECONDS / tuning.crouch.seconds;
  if (input.crouch) {
    player.crouch = Math.min(1, player.crouch + change);
    return;
  }
  // A low ceiling keeps the player down.
  const next = Math.max(0, player.crouch - change);
  if (next < player.crouch && hasRoom(player, level, next)) player.crouch = next;
}

/** The spread of a shot in degrees. `bloom` holds the state after the shot, so the shot itself does not count. */
export function shotSpread(weapon: WeaponData, bloom: number): number {
  return weapon.spreadDegrees + Math.max(0, bloom - (weapon.bloom?.degreesPerShot ?? 0));
}

/** The extra spread after one more shot. */
function heated(weapon: WeaponData, bloom: number): number {
  return weapon.bloom ? Math.min(weapon.bloom.maxDegrees + weapon.bloom.degreesPerShot, bloom + weapon.bloom.degreesPerShot) : 0;
}

/** The ticks that a full reload of this player takes. */
export function reloadTicksOf(player: Pick<PlayerState, "weapon" | "reload">): number {
  return Math.max(1, secondsToTicks(getWeapon(player.weapon).reloadSeconds / (player.reload ?? 1)));
}

/** Gives the direction of the newest shot. The client and the server get the same result. */
export function shotDirection(player: PlayerState): Vec3 {
  const spread = (shotSpread(getWeapon(player.weapon), player.bloom) * (player.spread ?? 1) * Math.PI) / 180;
  const radius = spread * Math.sqrt(hash01(player.id, player.shotCount * 2));
  const angle = Math.PI * 2 * hash01(player.id, player.shotCount * 2 + 1);
  const { yaw, pitch } = aimAngles(player);
  return directionFrom(
    yaw + (radius * Math.cos(angle)) / Math.max(0.1, Math.cos(pitch)),
    pitch + radius * Math.sin(angle),
  );
}

/** Tells if the line from the eye meets a living enemy before a wall. The caller knows the other players. */
export type AimTest = (eye: Vec3, direction: Vec3) => boolean;

/**
 * Runs one input for one player. It changes the player record.
 * `others`: the living players that are solid for this one.
 * It gives `true` when the player fires a shot. The client uses the same function for prediction.
 */
export function stepPlayer(player: PlayerState, input: PlayerInput, level: Level, aimsAtEnemy?: AimTest, others: readonly Obstacle[] = []): boolean {
  if (!player.alive) return false;

  player.yaw = wrapAngle(input.yaw);
  player.pitch = clamp(input.pitch, -MAX_PITCH, MAX_PITCH);
  if (input.hand) player.hand = input.hand;
  else delete player.hand;

  stepCrouch(player, input, level);
  // A diagonal move is not faster than a straight move.
  const length = Math.max(1, Math.hypot(input.moveRight, input.moveForward));
  const speed = (getCharacter(player.character).moveSpeed * (player.speed ?? 1) * speedFactor(player, input, level)) / length;
  const sin = Math.sin(player.yaw);
  const cos = Math.cos(player.yaw);
  const targetX = (input.moveRight * cos - input.moveForward * sin) * speed;
  const targetZ = (-input.moveRight * sin - input.moveForward * cos) * speed;
  const change = (player.onGround ? tuning.groundAcceleration : tuning.airAcceleration) * TICK_SECONDS;
  const distance = Math.hypot(targetX - player.vx, targetZ - player.vz);
  const part = distance > change ? change / distance : 1;
  player.vx += (targetX - player.vx) * part;
  player.vz += (targetZ - player.vz) * part;

  stepJump(player, input);
  player.vy = approach(player.vy, -tuning.maxFallSpeed, tuning.gravity * TICK_SECONDS);
  const start = { x: player.x, y: player.y, z: player.z };
  moveBody(player, level, TICK_SECONDS);
  if (others.length > 0) keepOffPlayers(player, start, others, level);
  if (!player.versus) keepOffNpcs(player, level);

  return stepWeapon(player, input, level, aimsAtEnemy);
}

/** A jump also starts from a press shortly before the landing, or shortly after the feet left a ledge. */
function stepJump(player: PlayerState, input: PlayerInput): void {
  const { bufferSeconds, coyoteSeconds } = tuning.jumpForgiveness;
  const coyote = player.onGround ? secondsToTicks(coyoteSeconds) : Math.max(0, (player.coyoteTicks ?? 0) - 1);
  const pressed = input.jump && !player.jumpHeld;
  const buffered = pressed ? secondsToTicks(bufferSeconds) : Math.max(0, (player.jumpBufferTicks ?? 0) - 1);
  const jumps = (pressed || buffered > 0) && (player.onGround || coyote > 0);
  if (jumps) player.vy = tuning.jumpSpeed;
  player.jumpBufferTicks = jumps ? 0 : buffered;
  player.coyoteTicks = jumps ? 0 : coyote;
  player.jumpHeld = input.jump;
}

function stepWeapon(player: PlayerState, input: PlayerInput, level: Level, aimsAtEnemy?: AimTest): boolean {
  if (input.slot !== undefined && !player.lowered) selectTool(player, input.slot);
  const weapon = getWeapon(player.weapon);
  if (player.cooldownTicks > 0) player.cooldownTicks -= 1;
  if (player.bloom > 0) player.bloom = Math.max(0, player.bloom - (weapon.bloom?.coolDegreesPerSecond ?? Infinity) * TICK_SECONDS);
  if (player.reloadTicks > 0) {
    player.reloadTicks -= 1;
    if (player.reloadTicks === 0) fillMagazine(player);
    return false;
  }
  if (player.lowered || weapon.hold) return false;
  if (player.chargeTicks) {
    player.chargeTicks = weapon.chargeSeconds === undefined ? 0 : player.chargeTicks - 1;
    if (weapon.chargeSeconds !== undefined) return player.chargeTicks === 0 && shoot(player, weapon);
  }
  // An empty weapon reloads without a button.
  if (player.ammo === 0 || (input.reload && player.ammo < weapon.magazine)) {
    if (reserveOf(player, player.weapon) === 0) {
      if (player.ammo === 0) return false;
    } else {
      player.reloadTicks = reloadTicksOf(player);
      return false;
    }
  }
  if (!input.fire || player.cooldownTicks > 0) return false;
  // A shot near a protected person does not fire (`npcs.ts`). A shot at an enemy there does, or the last enemy could stand there and the mission would have no end.
  const eye = aimOrigin(player, level);
  const { yaw, pitch } = aimAngles(player);
  const aim = directionFrom(yaw, pitch);
  const blocked = player.versus ? undefined : shotAtNpc(level, player.character, eye, aim, weapon.range);
  if (blocked && !aimsAtEnemy?.(eye, aim)) {
    player.blockedShots += 1;
    player.blockedBy = blocked;
    player.cooldownTicks = secondsToTicks(1 / weapon.shotsPerSecond);
    return false;
  }
  if (weapon.chargeSeconds !== undefined) {
    player.chargeTicks = secondsToTicks(weapon.chargeSeconds);
    return false;
  }
  return shoot(player, weapon);
}

function shoot(player: PlayerState, weapon: WeaponData): true {
  player.ammo -= 1;
  player.shotCount += 1;
  player.bloom = heated(weapon, player.bloom);
  player.cooldownTicks = secondsToTicks(1 / weapon.shotsPerSecond);
  return true;
}
