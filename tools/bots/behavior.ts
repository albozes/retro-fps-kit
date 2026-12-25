// Measures how erratic the bots look. A scripted human steps out of cover, stands in sight, steps back and waits.
// It does this near each guard of a level. The human cannot die, so each run has the same length.
// Run: node tools/bots/behavior.ts [level] [difficulty]   (defaults: the first mission, normal)
// LEVEL_FILE=<path> reads the level from a file. TRACE=<guard name> prints what that guard does, 5 lines per second.
import { readFileSync } from "node:fs";
import {
  DEFAULT_DIFFICULTY,
  DEFAULT_LEVEL,
  TICK_RATE,
  TICK_SECONDS,
  buildNavGrid,
  canSee,
  checkLevel,
  createSimulation,
  eyePosition,
  getLevel,
  hash01,
  levelIds,
  wrapAngle,
} from "../../packages/sim/src/index.ts";
import { makeInput } from "../../packages/sim/src/testHelpers.ts";

/** Without a level: the first one with a target zone and guards. */
const firstMission = levelIds().find((id) => getLevel(id).targets?.length && getLevel(id).enemies?.some(({ action }) => action === undefined));
const levelId = process.argv[2] ?? firstMission ?? DEFAULT_LEVEL;
const difficulty = process.argv[3] ?? DEFAULT_DIFFICULTY;
const level = process.env["LEVEL_FILE"] ? checkLevel(JSON.parse(readFileSync(process.env["LEVEL_FILE"], "utf8"))) : getLevel(levelId);
const nav = buildNavGrid(level);
const guards = (level.enemies ?? []).filter((enemy) => enemy.action === undefined);
if (guards.length === 0) throw new Error(`The level "${levelId}" has no guards.`);

const SECONDS = 40;
/** The human stands in sight, then hides, in seconds. */
const SHOWN = 4;
const HIDDEN = 5;
const HUMAN = 1;

type Place = { x: number; y: number; z: number };

/** A place that the guard sees at 9 to 18 m, with a hidden place near it. */
function findStage(guard: (typeof guards)[number]): { shown: Place; hidden: Place } | undefined {
  const [x, y, z] = guard.position;
  const eye: [number, number, number] = [x, y + 1.62, z];
  for (let i = 0; i < 600; i += 1) {
    const angle = hash01(i, 1) * Math.PI * 2;
    const distance = 9 + hash01(i, 2) * 9;
    const node = nav.nodeAt(x + Math.cos(angle) * distance, y + 0.3, z + Math.sin(angle) * distance);
    if (node < 0) continue;
    const shown = nav.position(node);
    if (!canSee(level, eye, [shown.x, shown.y + 1.15, shown.z])) continue;
    for (let k = 0; k < 16; k += 1) {
      const side = (k / 16) * Math.PI * 2;
      const other = nav.nodeAt(shown.x + Math.cos(side) * 2.5, shown.y, shown.z + Math.sin(side) * 2.5);
      if (other < 0 || !nav.canWalkStraight(node, other) || !nav.canWalkStraight(other, node)) continue;
      const hidden = nav.position(other);
      if (!canSee(level, eye, [hidden.x, hidden.y + 1.15, hidden.z]) && !canSee(level, eye, [hidden.x, hidden.y + 1.6, hidden.z])) {
        return { shown, hidden };
      }
    }
  }
  return undefined;
}

const total = { busy: 0, modes: 0, reversals: 0, viewFlips: 0, shots: 0, movingShots: 0, hits: 0, still: 0, crowd: 0, blockedLine: 0, fight: 0, hops: 0 };
let stages = 0;
for (const guard of guards) {
  const stage = findStage(guard);
  if (!stage) continue;
  stages += 1;
  const simulation = createSimulation(level, { difficulty });
  simulation.addPlayer(HUMAN);
  const ids = guards.map((enemy, index) => {
    simulation.addBot(100 + index, enemy);
    return 100 + index;
  });
  const human = simulation.players().find((player) => player.id === HUMAN)!;
  [human.x, human.y, human.z] = [stage.hidden.x, stage.hidden.y, stage.hidden.z];
  const memory = new Map(ids.map((id) => [id, { mode: "guard", heading: undefined as number | undefined, headings: [] as number[], turn: 0, turnTick: -99, yaw: 0, air: false }]));
  for (let tick = 0; tick < SECONDS * TICK_RATE; tick += 1) {
    const phase = (tick * TICK_SECONDS) % (SHOWN + HIDDEN);
    const goal = phase < SHOWN ? stage.shown : stage.hidden;
    const distance = Math.hypot(goal.x - human.x, goal.z - human.z);
    const yaw = Math.atan2(-(guard.position[0] - human.x), -(guard.position[2] - human.z));
    const speed = distance > 0.15 ? 1 : 0;
    const dx = speed * (goal.x - human.x) / (distance || 1);
    const dz = speed * (goal.z - human.z) / (distance || 1);
    human.health = 100;
    const events = (simulation.queueInput(
      HUMAN,
      makeInput({
        yaw,
        // The shots go over the guards. They are noise only.
        pitch: 0.6,
        fire: phase > 1.5 && phase < 1.5 + TICK_SECONDS * 2,
        moveForward: -dx * Math.sin(yaw) - dz * Math.cos(yaw),
        moveRight: dx * Math.cos(yaw) - dz * Math.sin(yaw),
      }),
    ), simulation.step());
    const players = simulation.players();
    for (const event of events) {
      if (event.type === "hit" && event.victim === HUMAN) total.hits += 1;
      if (event.type !== "shot" || event.player === HUMAN) continue;
      const bot = players.find((player) => player.id === event.player)!;
      total.shots += 1;
      if (Math.hypot(bot.vx, bot.vz) > 1) total.movingShots += 1;
    }
    for (const id of ids) {
      const bot = players.find((player) => player.id === id)!;
      const past = memory.get(id)!;
      const mode = simulation.botMode(id)!;
      if (mode !== past.mode) total.modes += 1;
      past.mode = mode;
      const botSpeed = Math.hypot(bot.vx, bot.vz);
      if (process.env["TRACE"] === guard.name && id === ids[guards.indexOf(guard)] && tick % 10 === 0) {
        const sees = canSee(level, eyePosition(bot), [human.x, human.y + 1.15, human.z]);
        console.log(`${(tick * TICK_SECONDS).toFixed(1)} s ${phase < SHOWN ? "SHOWN " : "hidden"} ${mode.padEnd(10)} at ${bot.x.toFixed(1)}, ${bot.z.toFixed(1)} speed ${botSpeed.toFixed(1)} yaw ${((bot.yaw * 180) / Math.PI).toFixed(0)}${sees ? " sees" : ""}${bot.crouch > 0.5 ? " crouch" : ""}${bot.reloadTicks > 0 ? " reload" : ""}`);
      }
      const turn = wrapAngle(bot.yaw - past.yaw) / TICK_SECONDS;
      past.yaw = bot.yaw;
      if (mode === "guard") {
        past.headings = [];
        continue;
      }
      total.busy += 1;
      if (botSpeed < 0.3) total.still += 1;
      // A jump while there is nothing to jump over looks silly.
      if (!bot.onGround && !past.air && bot.vy > 3) total.hops += 1;
      past.air = !bot.onGround;
      // A reversal: the walk direction turns by more than 120 degrees within 0.6 s.
      past.headings.push(botSpeed > 1 ? Math.atan2(bot.vx, bot.vz) : NaN);
      if (past.headings.length > 30) past.headings.shift();
      const now = past.headings.at(-1)!;
      if (past.headings.some((then) => Math.abs(wrapAngle(now - then)) > (Math.PI * 2) / 3)) {
        total.reversals += 1;
        past.headings = [];
      }
      // A view flip: a fast turn one way, then a fast turn the other way within 0.4 s.
      if (Math.abs(turn) > 1) {
        if (past.turn * turn < 0 && tick - past.turnTick < 20) total.viewFlips += 1;
        past.turn = turn;
        past.turnTick = tick;
      }
      for (const other of players) {
        if (other.id === id || other.id === HUMAN || !other.alive) continue;
        if (Math.hypot(other.x - bot.x, other.z - bot.z) < 1.8) {
          total.crowd += 1;
          break;
        }
      }
      if (mode !== "attack") continue;
      total.fight += 1;
      // Another bot stands in the line of fire.
      const length = Math.hypot(human.x - bot.x, human.z - bot.z) || 1;
      const inLine = players.some((other) => {
        if (other.id === id || other.id === HUMAN || !other.alive) return false;
        const along = ((other.x - bot.x) * (human.x - bot.x) + (other.z - bot.z) * (human.z - bot.z)) / length;
        const off = Math.abs((other.x - bot.x) * (human.z - bot.z) - (other.z - bot.z) * (human.x - bot.x)) / length;
        return along > 0.5 && along < length && off < 0.6;
      });
      if (inLine) total.blockedLine += 1;
    }
  }
}
const minutes = (total.busy * TICK_SECONDS) / 60;
const perMinute = (count: number) => (count / minutes).toFixed(1);
const share = (part: number, all: number) => `${((100 * part) / Math.max(1, all)).toFixed(0)} %`;
console.log(`${level.id}, ${difficulty}: ${stages} of ${guards.length} guards tested, ${minutes.toFixed(1)} alert bot minutes`);
console.log(`per alert bot minute: ${perMinute(total.modes)} mode changes, ${perMinute(total.reversals)} walk reversals, ${perMinute(total.viewFlips)} view flips, ${perMinute(total.hops)} jumps`);
console.log(`stands still ${share(total.still, total.busy)}, within 1.8 m of another bot ${share(total.crowd, total.busy)}, another bot in the line of fire ${share(total.blockedLine, total.fight)}`);
console.log(`shots ${total.shots}, fired while moving ${share(total.movingShots, total.shots)}, hits on the human ${total.hits}`);
