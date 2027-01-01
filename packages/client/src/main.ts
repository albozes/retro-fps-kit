import { started } from "./startWatch.ts";
import { Vector3 } from "three";
import { DEFAULT_CHARACTER, DEFAULT_DIFFICULTY, DEFAULT_LEVEL, DEFAULT_MODE, MISSION_MODE, getLevel, MAX_PITCH, TICK_RATE, hasDifficulty, hasMode, createFixedClock, aimAngles, aimOrigin, directionFrom, eyeHeight, launchFlags, eyePosition, getMode, getWeapon, hasCharacter, hasLevel, hasWeapon, hasFreeSlot, itemInReach, nextGoal, refusedTrunk, raycastLevel, raycastTargets, shotDirection } from "@kit/sim";
import { goalSeconds, goalText, inSwing, isBehind, levelObjects } from "@kit/sim";
import { GoalEnding } from "./goalEnding.ts";
import { goalWon, objectHint } from "./objectHints.ts";
import { isTeamMode, versusLadderSteps } from "@kit/sim";
import type { GameEvent, Level, ObjectState, PlayerState, RemotePlayer, Vec3, VersusState, WorldItem } from "@kit/sim";
import { probeRoom, roomMix } from "./audio/acoustics.ts";
import { Footsteps, surfaceSound } from "./audio/footsteps.ts";
import { objectCues } from "./audio/objectSounds.ts";
import type { ObjectSound } from "./audio/objectSounds.ts";
import { Music } from "./audio/music.ts";
import { Sfx } from "./audio/sfx.ts";
import type { Heard } from "./audio/sfx.ts";
import { createCrateWatch, createReloadWatch, distanceVolume, loopVolume } from "./audio/sfxRules.ts";
import { playWithRingerOff } from "./audio/unlock.ts";
import { createJumpWatch, createVoiceLines } from "./audio/voiceLines.ts";
import type { HeroLine, Speaker, Voice } from "./audio/voiceLines.ts";
import game from "@game/data/game.json" with { type: "json" };
import type { Headset } from "./vr/headset.ts";
import type { WorldMark } from "./vr/worldMarks.ts";
import { headsetReady } from "./vr/headsetReady.ts";
import vrData from "./data/vr.json" with { type: "json" };
import acoustics from "./data/acoustics.json" with { type: "json" };
import cast from "@game/data/view/cast.json" with { type: "json" };
import feedback from "@game/data/view/feedback.json" with { type: "json" };
import loadingData from "@game/data/view/loading.json" with { type: "json" };
import network from "@game/data/view/network.json" with { type: "json" };
import seaData from "@game/data/view/sea.json" with { type: "json" };
import sfxData from "@game/data/view/sfx.json" with { type: "json" };
import { PUBLIC_BUILD, levelWithheld } from "./build.ts";
import { aimAssistRange, applyAimAssist, createTargetTracker } from "./input/aimAssist.ts";
import { BUTTON_ACTIONS, Devices } from "./input/devices.ts";
import type { ButtonAction } from "./input/devices.ts";
import { eventRumble, shotRumble } from "./input/rumble.ts";
import type { RumbleEffect } from "./input/rumble.ts";
import { judgeRun, loadRecords, saveRecords, targetTime } from "./records.ts";
import { createGameSession } from "./net/gameSession.ts";
import type { GameSession, SessionEnd } from "./net/gameSession.ts";
import { openLocalMatch } from "./net/localTransport.ts";
import type { LocalTransport } from "./net/localTransport.ts";
import { openWebSocket } from "./net/webSocketTransport.ts";
import { createRoomClient } from "./net/roomClient.ts";
import type { RoomClient } from "./net/roomClient.ts";
import { relayOpen } from "./net/relay.ts";
import { hostRoom, joinRoom } from "./net/roomLink.ts";
import type { LinkListener, RoomLink } from "./net/roomLink.ts";
import { ROOMS_AVAILABLE } from "./net/signal.ts";
import multiplayer from "@game/data/view/multiplayer.json" with { type: "json" };
import { Lobby } from "./ui/lobby.ts";
import { FilmMark } from "./view/filmMark.ts";
import { installPackReader } from "./pack/unpack.ts";
import { loadSettings, lowerQuality, saveSettings } from "./settings.ts";
import qualityData from "./data/quality.json" with { type: "json" };
import { Sharpness } from "./view/sharpness.ts";
import { SlowFrames } from "./view/slowFrames.ts";
import { showAgeLabel } from "./ui/ageLabel.ts";
import { byId } from "./ui/dom.ts";
import { screens } from "@game/data/client/index.ts";
import { adventures, missionIdOf, missionOf, timesText } from "./missions.ts";
import type { Adventure, Choice } from "./missions.ts";
import type { EndView, FrontView, StartSource } from "./screens.ts";
import { PlainEnd } from "./ui/plainEnd.ts";
import { PlainFront } from "./ui/plainFront.ts";
import { startLoadout } from "./ui/loadout.ts";
import { GuardFinder } from "./ui/guardFinder.ts";
import { Hud, previewMatch } from "./ui/hud.ts";
import { hurtBearing } from "./ui/hurtFeedback.ts";
import { legal } from "./ui/legal.ts";
import { SpeechBubble } from "./ui/speechBubble.ts";
import { reviewPoses } from "./view/people.ts";
import { TouchControls } from "./ui/touchControls.ts";
import { CastPicker } from "./ui/castPicker.ts";
import { startFullScreen } from "./ui/fullScreen.ts";
import { startHomeScreenApp } from "./ui/homeScreen.ts";
import type { MatchView } from "./ui/hud.ts";
import { Arrival, arrivalPlan } from "./cinema/arrival.ts";
import { missionBriefing, modeBriefing } from "./ui/briefing.ts";
import { LoadingScreen } from "./ui/loadingScreen.ts";
import { Menu } from "./ui/menu.ts";
import { textureMemory } from "./view/materials.ts";
import { startErrorText, webgl2Problem } from "./ui/startError.ts";
import { showPadFocus, showPadHints } from "./ui/padFocus.ts";
import { renderPadHints } from "./ui/padHints.ts";
import type { PadHint } from "./ui/padHints.ts";
import { watchForUpdate } from "./ui/update.ts";
import { clientModules } from "./module.ts";
import type { Finish, GameHost, PlayFrame, PlayPart } from "./module.ts";
import { parseReviewCamera } from "./view/reviewCamera.ts";
import type { ReviewCamera } from "./view/reviewCamera.ts";
import { GameView } from "./view/gameView.ts";
import { Moments } from "./moments.ts";
import { ammoLook, itemPrompt, refusedNote, restoreLook } from "./view/worldItems.ts";
import { createStairView } from "./view/stairView.ts";

/** Esc on the pause sheet resumes only this long after the sheet opened. */
/** An older game has no `objects` in sfx.json: its doors are silent. */
const objectSounds: Readonly<Record<string, ObjectSound | undefined>> = (sfxData as { readonly objects?: { readonly kinds: Record<string, ObjectSound> } }).objects?.kinds ?? {};
const ESC_AFTER_PAUSE_MS = 300;
/** Keys that do not resume the game from "Click to play": modifier keys alone, and Esc (it opens the pause sheet). */
const RESUME_IGNORED_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Tab"]);

const END_MESSAGES: Record<SessionEnd, string> = {
  full: "The match is full. The game tries again when you stay on this page.",
  lost: "The connection to the game server is lost. The game connects again.",
  version: "This page is out of date. Reload the page.",
  badMessage: "The game server refused the data of this page. Reload the page.",
};

function showError(message: string): void {
  byId("error").textContent = message;
  byId("error").hidden = false;
}

/** Shows a file that did not load at the top of the screen, in the menu and in the game. */
function showLoadError(message: string): void {
  const box = byId("load-error");
  const lines = new Set(box.textContent ? box.textContent.split("\n") : []);
  lines.add(message);
  box.textContent = [...lines].join("\n");
  box.hidden = false;
}

/**
 * `true` for a device that a finger controls. The main pointer decides: an iPad that knows an Apple Pencil also reports
 * a fine pointer (`any-pointer`), but it has no mouse to lock. The debug flag `touch=on` forces the touch controls.
 */
function isTouchDevice(): boolean {
  if (new URLSearchParams(location.search).get("touch") === "on") return true;
  // Safari on an iPad has no mouse lock at all, also with a trackpad.
  return matchMedia("(pointer: coarse)").matches || !("requestPointerLock" in Element.prototype);
}

function start(): void {
  // Debug launch flags. `front=skip` opens the pause sheet at once (tests of the game itself).
  // `hud=preview` fills the timer and the roster. `theme=<name>` sets the HUD theme.
  const params = new URLSearchParams(location.search);
  const skipFront = params.get("front") === "skip";
  const hudPreview = params.get("hud") === "preview";
  // `weapon=<id>` asks the server for that weapon (a test of the weapon models).
  const weaponParam = params.get("weapon") ?? undefined;
  // `character=<id>` asks the server for that character (a test of the character models).
  const characterParam = params.get("character") ?? undefined;
  // `level=<id>` joins the match of that level (a test of levels built in Blender). The default is the grey box room.
  const levelParam = params.get("level") ?? undefined;
  // `mode=<id>` runs the sim rules of that mode (`game/data/modes.json`), for example `mode=mission` with enemies.
  const modeParam = params.get("mode") ?? undefined;
  // `difficulty=<id>` overrides the difficulty setting (`difficulty` in `game/data/bots.json`).
  const difficultyParam = params.get("difficulty") ?? undefined;
  // The debug flags of the rule modules, for example `ride=go` (`GameModule.flags` in the sim).
  const flags = launchFlags(params);
  // `arrival=0` starts a mission without the drive of the hero. `front=skip` has no drive. `arrival=1` turns it on there.
  const arrivalParam = params.get("arrival") ?? undefined;
  // `net=server` joins the match on the game server: tests with two players, and the practice target of `npm run bot`.
  // Without it, the game rules run in this browser (net/simWorker.ts), and no game server is necessary.
  const netParam = params.get("net");
  if (netParam !== null && netParam !== "server") showLoadError(`The network "${netParam}" does not exist. Use "net=server" or remove "net=" from the address.`);
  // The public build has no game server, and its privacy policy says that it opens no game connection.
  if (netParam === "server" && PUBLIC_BUILD) showLoadError("This build has no game server. Remove \"net=\" from the address.");
  const onServer = netParam === "server" && !PUBLIC_BUILD;
  // `camera=x,y,z,yaw,pitch` (meters, degrees) holds the view at one place: review screenshots of levels.
  let reviewCamera: ReviewCamera | undefined;
  let bareView = false;
  try {
    reviewCamera = parseReviewCamera(params.get("camera"));
  } catch (error) {
    showLoadError(error instanceof Error ? error.message : String(error));
  }
  // Debug launch flag `beaten`: each guard shows as beaten (it sits or lies). The match does not change.
  const beatenGuards = params.has("beaten");
  // `skin=<id>` shows that texture variant on each weapon that has it (a test of the weapon skins).
  const skinParam = params.get("skin") ?? undefined;
  // A phone starts with a lower picture quality (`touchDefault` in quality.json).
  const settings = loadSettings(isTouchDevice());
  let records = loadRecords();
  // A device that is too slow for the picture quality gets the next lower one (`autoLower` in quality.json).
  // A test run does not do this: a busy Mac must not change the pictures of a test. `autoQuality=<frames per second>`
  // turns it on with this limit (a test of the step itself).
  const autoQualityParam = params.get("autoQuality");
  const slowFrames =
    autoQualityParam !== null || navigator.webdriver !== true
      ? new SlowFrames({ ...qualityData.autoLower, ...(autoQualityParam !== null ? { belowFps: Number(autoQualityParam) } : {}) })
      : undefined;
  // Fewer pixels come first (`autoSharpness` in quality.json). `autoSharpness=<frames per second>` turns it on in a test run.
  const autoSharpnessParam = params.get("autoSharpness");
  const sharpness =
    autoSharpnessParam !== null || (navigator.webdriver !== true && autoQualityParam === null)
      ? new Sharpness({ ...qualityData.autoSharpness, ...(autoSharpnessParam !== null ? { belowFps: Number(autoSharpnessParam) } : {}) })
      : undefined;
  function lowerPicture(): void {
    const lower = lowerQuality(settings.quality);
    if (!lower) return;
    settings.quality = lower;
    saveSettings(settings);
    byId<HTMLSelectElement>("quality").value = lower;
    view.setPicture(settings);
    hud.message(qualityData.autoLower.message, qualityData.autoLower.messageSeconds);
  }
  const view = new GameView(byId<HTMLCanvasElement>("view"), settings, showLoadError);
  view.skinOverride = skinParam;
  // `music=<group>` plays one music group and ignores the scenes. With `seam=<seconds>`, `music=<track>`
  // plays that track from some seconds before its loop jump (a listening check of the seam).
  playWithRingerOff();
  const music = new Music(settings.music, showLoadError);
  const musicParam = params.get("music");
  const seamParam = params.get("seam");
  if (musicParam && seamParam) music.audition(musicParam, Number(seamParam));
  else if (musicParam) music.lock(musicParam);
  const sfx = new Sfx(settings.sound, showLoadError);
  const reloadStarts = createReloadWatch();
  const crateOpenings = createCrateWatch<WorldItem>();
  const voiceLines = createVoiceLines();
  const jumpWatch = createJumpWatch();
  const footsteps = new Footsteps(sfx);
  let probeSeconds = 0;
  const stairView = createStairView();
  const devices = new Devices(settings);
  const hud = new Hud();
  const speech = new SpeechBubble();
  // "Click to play": after Esc on the pause sheet, the game waits for a click or a key (see the Esc handler below).
  const resumeHint = byId<HTMLButtonElement>("resume-hint");
  /** The time when the mouse lock ended and the pause sheet opened. The Esc press that ended the lock can reach the page after it. */
  let pausedAt = 0;
  /** What the modules of the game do in the match (module.ts). The list fills below, when all parts of the game exist. */
  const parts: PlayPart[] = [];
  const guardFinder = new GuardFinder(hud, showLoadError);
  const results: EndView = (screens.end ?? ((handlers) => new PlainEnd(handlers)))({ onAgain: () => (room ? showScores() : playAgain()), onMenu: backToTitle });
  // A touch device has no mouse to lock. The game starts and resumes without the pointer lock.
  let touch: TouchControls | undefined;
  function useTouch(): void {
    if (touch) return;
    touch = new TouchControls(pause);
    devices.touch = touch.state;
    startFullScreen(() => !front.open && !menu.open && !results.open && !lobby.open);
  }
  /** The kind of the last press on the page: "mouse", "touch" or "pen". */
  let lastPress = "";
  window.addEventListener("pointerdown", ({ pointerType }) => (lastPress = pointerType), { capture: true });
  const themeParam = params.get("theme");
  if (themeParam) hud.theme = themeParam;
  const menu = new Menu(settings, {
    onPlay: () => void play(),
    onPicture: () => {
      sharpness?.restart();
      view.setPicture(settings);
    },
    onLeave: leave,
    leaveQuestion: () => (room?.state && room.state.you === room.state.leader && room.state.members.length > 1 ? multiplayer.closeRoom : undefined),
    onBack: closeSettings,
    onMusicVolume: () => (music.volume = settings.music),
    onSoundVolume: () => (sfx.volume = settings.sound),
    onSaved: () => sfx.confirm(),
    // A new difficulty is a new match: the mission starts again.
    onDifficulty: () => {
      front.showTimes();
      if (session && !room && joinedMode !== DEFAULT_MODE) join();
    },
  });
  // The level music loads while the mission page opens, so it plays at once at Start.
  // The debug flags `character=` and `weapon=` set the start choice of the cast page. `level=` overrides each mission.
  if (characterParam !== undefined && !hasCharacter(characterParam)) showLoadError(`The character "${characterParam}" does not exist.`);
  if (weaponParam !== undefined && !hasWeapon(weaponParam)) showLoadError(`The weapon "${weaponParam}" does not exist.`);
  let choice: Choice = {
    ...startLoadout(
      characterParam !== undefined && hasCharacter(characterParam) ? characterParam : DEFAULT_CHARACTER,
      weaponParam !== undefined && hasWeapon(weaponParam) ? weaponParam : undefined,
    ),
    level: undefined,
    mode: undefined,
  };
  let joinTimer: ReturnType<typeof setTimeout> | undefined;
  /** One choice of character and weapon for the front screens and for multiplayer (ui/castPicker.ts). */
  const picker = new CastPicker(choice, {
    onChoose: (loadout) => {
      choice = { ...choice, ...loadout };
      if (lobby.open) {
        room?.choose(loadout);
        return;
      }
      front.chosenAgain();
      joinAgain();
    },
    onMove: () => sfx.hover(),
    onError: showLoadError,
  });
  /** The game joins again a short moment after the last change, not at each step of a picker. */
  function joinAgain(): void {
    clearTimeout(joinTimer);
    setStatus("", false);
    joinTimer = setTimeout(join, cast.joinDelaySeconds * 1000);
  }
  const front: FrontView = (screens.front ?? ((...args) => new PlainFront(...args)))(
    {
      onStart: startAdventure,
      onChoice: (next) => {
        choice = next;
        joinAgain();
      },
      onError: showLoadError,
      onSettings: openSettings,
      onMultiplayer: () => openLobby(),
      timesOf: ({ id }) => {
        const difficulty = difficultyParam ?? settings.difficulty;
        return timesText(records[id]?.[difficulty], targetTime(id, difficulty));
      },
      onOpen: (adventure) => {
        music.preload(adventure.id);
        // The first mission that opens joins the game rules of its mission. The level itself loads after Start.
        if (session !== undefined) return;
        clearTimeout(joinTimer);
        choice = front.choice;
        join();
      },
      onMove: () => sfx.hover(),
      onPageTurn: () => sfx.page(),
    },
    picker,
  );
  // The title screen loads no mission: a player downloads only the mission that they open (`onOpen`).
  // `front=skip` (tests of the game itself) keeps the default level, the test room, and joins at once.
  if (!skipFront) choice = front.choice;
  const clock = createFixedClock();
  let previewSeconds = 0;
  const now = () => performance.now() / 1000;

  let session: GameSession | undefined;
  /** The match in this browser (single player). It is undefined for a match on the game server. */
  let local: LocalTransport | undefined;
  /** The mode of the match that the game joined last. */
  let joinedMode = DEFAULT_MODE;
  let look = { yaw: 0, pitch: 0 };
  /** The player wears a headset now (vr/headset.ts). */
  let headset: Headset | undefined;
  /** A short press between two ticks must not get lost. */
  const pressed: Record<ButtonAction, boolean> = { jump: false, fire: false, reload: false, run: false, crouch: false, interact: false, melee: false, heal: false, special: false };
  /** The slot that the player asked for. The next tick sends it. */
  let toolSlot: number | undefined;
  let others: RemotePlayer[] = [];
  /** The own player sinks in deep water. */
  let drowns = false;
  let ready = false;
  /** The level that the view shows or loads. */
  let viewLevel: Level | undefined;
  /** The adventure of the last start from the front screens: its music plays again after "Play again". */
  let adventureId: string | undefined;
  /** The win of the mission of this match (`won` in the sim), or undefined before it. */
  let won: Extract<GameEvent, { type: "won" }> | undefined;
  /** The prompt of the weapon item in reach, or undefined (`itemInReach`). */
  let itemOffer: string | undefined;
  /** The melee swings of the own player that the view has shown. */
  let swingsShown = 0;
  /** The tool in the hand has a thing to work on in its aim. Without one, the trigger strikes. */
  let toolWorks = false;
  /** The hero drives to the mission (cinema/arrival.ts). `arrivalWanted`: the match is new and its arrival has not played. */
  let arrival: Arrival | undefined;
  let arrivalWanted = false;
  /** A headset: the look of the player while the arrival plays. */
  let lookBeforeDrive: { yaw: number; pitch: number } | undefined;
  let hiddenPictures = 0;
  /** The camera moments of the game (moments.ts). `startMoment`: the match is new, and its first moment has not played. */
  const moments = new Moments(byId("eyelids"), params.get("moment"), (group, volume) => sfx.cue(group, volume));
  /** The objects of the last frame, for their sounds. */
  let heardObjects: { readonly level: Level; readonly states: readonly ObjectState[] } | undefined;
  let startMoment = false;
  /** The view of the moment that the headset shows now (`Still`), and the look of the player before it. */
  let stillShown = -1;
  let lookBefore: { yaw: number; pitch: number } = { yaw: 0, pitch: 0 };
  /** Fades the car sound of the arrival out, while it plays. */
  let carFade: (() => void) | undefined;
  /**
   * The loading screen covers the game until the whole level shows. The menu music fades out when it shows. After a
   * silence, a long load plays the romance theme (music scene "loading"). The level music comes after the screen.
   */
  const loadingScreen = new LoadingScreen({
    onShow: () => music.stop(loadingData.musicOutSeconds),
    onLong: () => music.scene("loading"),
    onHide: () => {
      if (adventureId) music.play(adventureId, loadingData.musicFade ? "fade" : "cut");
      else music.scene("menu");
    },
  });

  // Multiplayer. The room outlives its matches: each match is one session.
  let room: RoomClient | undefined;
  let link: RoomLink | undefined;
  /** The seconds since the end of a versus match, until the results show. */
  let overSeconds = 0;
  const filmMark = new FilmMark(view);
  const lobby = new Lobby(
    {
      onHost: (name) => enterRoom(name),
      onJoin: (code, name) => enterRoom(name, code),
      onLeave: () => {
        leaveRoom();
        lobby.showDoor();
      },
      onClose: () => {
        front.blocked = false;
        front.focusFirst();
      },
      onSetup: (setup) => {
        if (room) room.setup(setup);
        else lobby.refresh(setup);
      },
      onStart: () => room?.start(),
      onLobby: () => room?.toLobby(),
    },
    settings.name,
    picker,
  );

  /** The first page said that the relay hides the address. The room then keeps this promise. */
  let addressHidden = false;

  /** Asks for the relay. Until it answers, the page says that the players connect directly. */
  function askRelay(): void {
    lobby.setHidden((addressHidden = false));
    void relayOpen().then((open) => {
      // A player who already hosts or joins read the first text.
      if (link === undefined) lobby.setHidden((addressHidden = open));
    });
  }

  function openLobby(code?: string): void {
    askRelay();
    sfx.loadWorld();
    clearTimeout(joinTimer);
    // A single player match behind the menus ends: a room has its own matches.
    closeSession();
    front.show("title");
    front.open = true;
    front.blocked = true;
    lobby.showDoor(code);
  }

  /** Ends the end of a mission and its screen, for a new match or the menus. */
  function clearEnding(): void {
    if (results.open) results.hide();
    moments.clear();
    for (const part of parts) part.clear?.();
  }

  /** A module plays the end of the mission (`PlayPart.ending`). */
  const ending = () => first((part) => part.ending);

  /** The first answer of a module. */
  function first<T>(ask: (part: PlayPart) => T | undefined): T | undefined {
    for (const part of parts) {
      const answer = ask(part);
      if (answer !== undefined) return answer;
    }
    return undefined;
  }

  /** The points of a match of the room. */
  function showScores(): void {
    const versus = session?.versus();
    const own = session?.player();
    clearEnding();
    if (!versus || !own) return;
    devices.release();
    menu.open = false;
    resumeHint.hidden = true;
    music.scene("complete");
    lobby.showResults(versus, own.id);
    byId("hud").hidden = true;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /** The players that the own player fights: in a team mission, only the guards. */
  function foes(): RemotePlayer[] {
    return session?.versus()?.team ? others.filter(({ bot }) => bot) : others;
  }

  function leaveRoom(): void {
    clearEnding();
    room?.leave();
    room = undefined;
    link = undefined;
    picker.setCostume(0);
    askRelay();
    filmMark.update(undefined, undefined, false, view.camera, 0);
    closeSession();
    byId("hud").hidden = true;
  }

  function enterRoom(name: string, code?: string): void {
    settings.name = name.trim();
    saveSettings(settings);
    lobby.say("", true);
    const picked = lobby.setup();
    const connection: LinkListener = {
      onCode: (next, site) => lobby.setCode(next, site),
      onDoorClosed: () => {
        lobby.setCode(undefined);
        if (lobby.open) lobby.say("The room service does not answer. New friends cannot join until it is back.");
      },
      onOpen() {
        room = createRoomClient(
          link!.transport,
          { ...picker.loadout, name: settings.name },
          {
            onState(state) {
              lobby.setRoom(state);
              if (state.playing || (session === undefined && lobby.inRoom)) return;
              // The room is in the lobby: the first time, or after a match.
              clearEnding();
              closeSession();
              resumeHint.hidden = true;
              menu.open = false;
              byId("hud").hidden = true;
              front.show("title");
              front.open = true;
              front.blocked = true;
              music.scene("menu");
              lobby.showRoom();
              if (document.pointerLockElement) document.exitPointerLock();
            },
            onMatch: startMatch,
          },
        );
        // The host takes the rules of the first page into the room.
        if (code === undefined) room.setup(picked);
      },
      onEnd(reason) {
        leaveRoom();
        devices.release();
        resumeHint.hidden = true;
        menu.open = false;
        front.show("title");
        front.open = true;
        front.blocked = true;
        music.scene("menu");
        lobby.ended(reason);
        if (document.pointerLockElement) document.exitPointerLock();
      },
    };
    link = code === undefined ? hostRoom(connection, modeParam, addressHidden, flags) : joinRoom(code, connection, addressHidden);
  }

  /** A match of the room starts for this player. */
  function startMatch(levelId: string): void {
    if (!room) return;
    clearEnding();
    closeSession();
    overSeconds = 0;
    joinedMode = room.state && isTeamMode(room.state.setup.mode) ? "coop" : "versus";
    arrivalWanted = false;
    startMoment = true;
    ready = false;
    guardFinder.reset();
    const adventure = adventures.find(({ mission }) => mission.level === levelId);
    if (adventure) {
      hud.theme = adventure.hudTheme;
      adventureId = adventure.id;
      loadingScreen.adventure = adventure.id;
      if (view.levelShown && viewLevel?.id === levelId) music.play(adventure.id);
    }
    loadingScreen.show(room.state && modeBriefing(room.state.setup.mode));
    sfx.start();
    won = undefined;
    session = createGameSession(room.matchTransport(), { onEvent, onEnd }, now, {});
    // "Click to play" waits until the map shows. A click on the loading screen counts too.
    resumeHint.dataset.waits = "true";
    lobby.hide();
    front.blocked = false;
    front.open = false;
    menu.open = false;
    // The browser gives the mouse only after a click. A touch screen and a controller need no mouse.
    if (touch || headset || devices.inputType === "controller") enter();
    else if (!document.pointerLockElement) {
      resumeHint.hidden = false;
      // The click of the host on "Start match" is fresh: the browser gives the mouse for it. Guests did not click.
      if (navigator.userActivation?.isActive) lockMouse().catch((error: unknown) => console.info("The mouse waits for a click.", error));
    }
  }

  /** What the HUD shows about a versus match. */
  function versusView(versus: VersusState, own: PlayerState): MatchView {
    const people = [own, ...others];
    const entry = versus.scores.find(({ id }) => id === own.id);
    const holder = versus.film?.holder;
    const { line } = multiplayer;
    const texts: Partial<Record<string, string>> = {
      exclusive: holder === undefined ? line.freeFilm : holder === own.id ? line.ownFilm : line.film.replace("{name}", versus.scores.find(({ id }) => id === holder)?.name ?? ""),
      ladder: line.ladder.replace("{n}", String(Math.min(versusLadderSteps, (entry?.score ?? 0) + 1))).replace("{steps}", String(versusLadderSteps)),
      "press-corps": !own.alive ? line.back.replace("{n}", String(Math.ceil(own.respawnTicks / TICK_RATE))) : own.lowered && !parts.some((part) => part.holdsGoal?.(own)) ? line.race : undefined,
      last: entry?.score === 0 ? line.out : line.lives.replace("{n}", String(entry?.score ?? 0)),
    };
    const shown = texts[versus.mode];
    return {
      ...(versus.secondsLeft === undefined ? {} : { secondsLeft: versus.secondsLeft }),
      roster: versus.scores.flatMap(({ id, score }) => {
        const person = people.find((candidate) => candidate.id === id);
        return person ? [{ id, score, character: person.character, alive: person.alive, ...(person.costume ? { costume: person.costume } : {}) }] : [];
      }),
      ...(shown === undefined ? {} : { line: shown }),
    };
  }

  function followVersus(versus: VersusState | undefined, own: PlayerState, seconds: number): void {
    const holder = versus?.film?.holder;
    filmMark.update(versus?.film, others.find(({ id }) => id === holder), holder === own.id, view.camera, seconds);
    // After a team mission, its end comes first.
    if (!versus?.over || lobby.open || ending()) return;
    overSeconds += seconds;
    if (overSeconds >= multiplayer.resultsSeconds) showScores();
  }

  /** The same message on the title screen and on the pause sheet. */
  function setStatus(message: string, isReady: boolean): void {
    menu.setStatus(message, isReady);
    front.setStatus(message, isReady);
  }

  function connect(): void {
    sfx.loadWorld();
    sfx.stopVoices();
    ready = false;
    const level = levelParam ?? choice.level;
    // Without a level, the match is the test level. The public build does not have it, so it must not start there.
    const wanted = level ?? DEFAULT_LEVEL;
    if (!hasLevel(wanted) || levelWithheld(wanted)) {
      setStatus(level === undefined ? "The game has no level for this mission. Reload the page." : `The level "${level}" does not exist. Remove "level=" from the address.`, false);
      return;
    }
    // A mode without sim rules (test room, walk-through) is the free mode. A link to a level with goals starts its mission.
    const mode = modeParam ?? (choice.mode !== undefined && hasMode(choice.mode) ? choice.mode : hasLevel(wanted) && getLevel(wanted).goals && MISSION_MODE ? MISSION_MODE : DEFAULT_MODE);
    if (!hasMode(mode)) {
      setStatus(`The mode "${mode}" does not exist. Remove "mode=" from the address.`, false);
      return;
    }
    const difficulty = difficultyParam ?? settings.difficulty;
    if (!hasDifficulty(difficulty)) {
      setStatus(`The difficulty "${difficulty}" does not exist. Remove "difficulty=" from the address.`, false);
      return;
    }
    joinedMode = mode;
    const options = { weapon: choice.weapon, character: choice.character };
    if (!onServer) {
      setStatus("", false);
      const transport = openLocalMatch({ level: wanted, mode, difficulty, flags }, (message) => {
        // A fault of the game rules does not repair itself. Show it, and do not start again in a loop.
        showLoadError(message);
        if (local !== transport) return;
        closeSession();
        pause();
        byId("hud").hidden = true;
        setStatus("The game rules stopped. Reload the page.", false);
      });
      local = transport;
      arrivalWanted = arrivalParam !== "0" && (!skipFront || arrivalParam === "1") && Object.keys(flags).length === 0 && !reviewCamera && mode === missionOf(wanted)?.mode;
      startMoment = moments.forced || (!skipFront && Object.keys(flags).length === 0 && !reviewCamera);
      won = undefined;
      session = createGameSession(transport, { onEvent, onEnd }, now, options);
      return;
    }
    setStatus("The game connects to the server.", false);
    const query = new URLSearchParams({
      ...(level === undefined ? {} : { level }),
      ...(mode === DEFAULT_MODE ? {} : { mode }),
      ...(mode === DEFAULT_MODE || difficulty === DEFAULT_DIFFICULTY ? {} : { difficulty }),
      ...(flags as Readonly<Record<string, string>>),
    });
    const address = `wss://${location.host}${network.socketPath}${query.size > 0 ? `?${query}` : ""}`;
    won = undefined;
    session = createGameSession(openWebSocket(address), { onEvent, onEnd }, now, options);
  }

  function closeSession(): void {
    session?.close();
    session = undefined;
    local = undefined;
    others = [];
  }

  /** Leaves the match and joins again with the choice of the open mission page. */
  function join(): void {
    closeSession();
    guardFinder.reset();
    connect();
  }

  function onEnd(reason: SessionEnd): void {
    session = undefined;
    local = undefined;
    others = [];
    pause();
    byId("hud").hidden = true;
    setStatus(END_MESSAGES[reason], false);
    if (reason === "lost" || reason === "full") setTimeout(connect, network.reconnectSeconds * 1000);
  }

  async function lockMouse(): Promise<void> {
    // Raw mouse data has no acceleration. Some browsers do not support the option.
    try {
      await view.canvas.requestPointerLock({ unadjustedMovement: true });
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotSupportedError") throw error;
      await view.canvas.requestPointerLock();
    }
  }

  async function play(): Promise<void> {
    if (!session?.player()) return;
    if (touch || headset) return enter();
    try {
      await lockMouse();
    } catch (error) {
      console.warn(error);
      // A finger or a pencil started the game, and this device gives no mouse: play with the touch controls.
      if (lastPress === "touch" || lastPress === "pen") {
        useTouch();
        return enter();
      }
      setStatus("The browser did not give the mouse to the game. Wait one second, then select Start again.", true);
    }
  }

  function startAdventure(adventure: Adventure, source: StartSource): void {
    hud.theme = adventure.hudTheme;
    adventureId = adventure.id;
    loadingScreen.adventure = adventure.id;
    loadingScreen.show(missionBriefing(adventure.id));
    // The music group of a level has the id of its adventure. Each start picks one of its tracks at random.
    // A level that does not show yet gets the loading screen first. Its music changes to the level music after it.
    if (view.levelShown) music.play(adventure.id);
    sfx.start();
    // A controller needs no mouse, so the game starts without the pointer lock.
    if (source === "pad") enter();
    else void play();
  }

  function openSettings(): void {
    front.blocked = true;
    menu.showSettings();
  }

  function closeSettings(): void {
    menu.open = false;
    front.blocked = false;
    front.focusFirst();
  }

  /** Back to the title screen. The player stays in the match until the mode system has a lobby. */
  function leave(): void {
    devices.release();
    if (room) {
      menu.open = false;
      leaveRoom();
      openLobby();
      music.scene("menu");
      return;
    }
    menu.open = false;
    resumeHint.hidden = true;
    front.show("title");
    front.open = true;
    music.scene("menu");
    update.check();
  }

  function skipMoment(): void {
    if (moments.playing && !loadingScreen.visible && !front.open && !menu.open && resumeHint.hidden === true) moments.skip();
  }

  /** After the results: the same mission from the start. The pause sheet starts it, so the mouse can lock. */
  function playAgain(): void {
    clearEnding();
    if (adventureId) music.play(adventureId);
    join();
    // The hero is at the place already.
    arrivalWanted = false;
    // A headset needs no mouse.
    if (headset) enter();
    else menu.showPause();
  }

  /** After the results: the title screen. The next start joins a fresh mission. */
  function backToTitle(): void {
    clearEnding();
    join();
    leave();
  }

  /** The end screen of a mission, with the time and the record. `finish.photo`: the picture of the last moment. */
  function finishMission({ photo, photographer }: Finish): void {
    byId("hud").hidden = true;
    devices.release();
    if (document.pointerLockElement) document.exitPointerLock();
    const levelId = session?.level()?.id ?? "";
    const missionId = missionIdOf(levelId);
    if (!missionId) {
      showLoadError(`The level "${levelId}" has no mission in adventures.json, so it has no end screen.`);
      return;
    }
    const result = {
      missionId,
      photo,
      ...(won?.enemies ? { enemies: won.enemies } : {}),
      timeSeconds: won?.seconds ?? 0,
      retries: won?.retries ?? 0,
      difficulty: room?.state?.setup.difficulty ?? difficultyParam ?? settings.difficulty,
      ...(photographer === undefined ? {} : { photographer }),
    };
    if (room) {
      sfx.print();
      results.show({ ...result, next: multiplayer.scoresButton });
      return;
    }
    const judged = judgeRun(records, missionId, result.difficulty, result.timeSeconds);
    // The test modes of the mission ending show the results, but their times do not count.
    if (joinedMode === missionOf(levelId)?.mode && judged.run.isRecord) {
      records = judged.records;
      if (!saveRecords(records)) showLoadError("The browser did not save your best time. A private window can be the reason.");
      front.showTimes();
    }
    sfx.print();
    results.show({ ...result, run: judged.run });
  }

  /** The drive of the hero to the mission waits or plays. */
  function arriving(): boolean {
    return arrivalWanted && arrival !== undefined && arrival.level === viewLevel;
  }

  function skipArrival(): void {
    if (arriving() && arrival!.ready && !loadingScreen.visible && !front.open && !menu.open && resumeHint.hidden === true) arrival!.skip();
  }

  function enter(): void {
    devices.release();
    menu.open = false;
    front.open = false;
    resumeHint.hidden = true;
  }

  function pause(): void {
    // The mission ending owns the screen: no pause sheet over the flash or the results.
    if (ending() || lobby.open) return;
    devices.release();
    resumeHint.hidden = true;
    if (!front.open) menu.showPause();
    if (document.pointerLockElement) document.exitPointerLock();
  }

  // Esc on the pause sheet resumes the game. A browser gives the mouse lock after a click or a
  // key press, but never after Esc. So Esc closes the sheet, and the game waits behind "Click to play" for a click or
  // a key. The time of the match stays stopped until then. Esc there opens the sheet again.
  window.addEventListener("keydown", (event) => {
    if (resumeHint.hidden !== true) {
      if (event.key === "Escape") {
        event.preventDefault();
        pause();
      } else if (!RESUME_IGNORED_KEYS.has(event.key)) {
        event.preventDefault();
        void play();
      }
      return;
    }
    if (event.key !== "Escape" || event.repeat || lobby.open || front.open || legal.open || ending()) return;
    if (!menu.open || menu.mode !== "pause" || !session?.player() || performance.now() - pausedAt < ESC_AFTER_PAUSE_MS) return;
    event.preventDefault();
    // A touch screen or a controller needs no mouse lock.
    if (touch || devices.inputType === "controller") return enter();
    menu.open = false;
    resumeHint.hidden = false;
  });
  // Any key or click skips the arrival. Esc opens the pause sheet as always. In the capture phase, so the key that
  // answers "Click to play" or a button of the pause sheet does not skip too.
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" && !event.repeat && !RESUME_IGNORED_KEYS.has(event.key)) {
        skipArrival();
        skipMoment();
      }
    },
    { capture: true },
  );
  window.addEventListener("pointerdown", () => {
    skipArrival();
    skipMoment();
    if (resumeHint.hidden !== true) void play();
  });

  // An open game (a Home Screen app stays open for days) loads a new upload, but only in the menus (ui/update.ts).
  const update = watchForUpdate(() => front.open && !headset);

  // A hidden page draws no frames. A controller game has no pointer lock that ends, so pause here.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden || front.open || menu.open || !session?.player()) return;
    pause();
    local?.hold(!ending());
  });

  document.addEventListener("pointerlockchange", () => {
    if (document.pointerLockElement) return lobby.open ? document.exitPointerLock() : enter();
    if (!front.open && !menu.open) pausedAt = performance.now();
    pause();
  });

  /** The own player as a speaker of the voice lines. */
  function ownSpeaker(): Speaker | undefined {
    const own = session?.player();
    return own && { id: own.id, character: own.character, bot: false, meters: 0 };
  }

  function speakerOf(id: number): Speaker | undefined {
    const own = session?.player();
    const other = others.find((candidate) => candidate.id === id);
    return own && other && { id, character: other.character, bot: other.bot === true, meters: Math.hypot(other.x - own.x, other.y - own.y, other.z - own.z) };
  }

  /** Plays voice lines. A menu that covers the game keeps them silent. */
  function speak(voices: readonly Voice[]): void {
    if (front.open || menu.open) return;
    for (const voice of voices) {
      const speaker = others.find((other) => other.id === voice.speaker);
      sfx.voice(voice, speaker && heard(speaker));
    }
  }

  /** A line of the own hero that no event of the match starts. */
  function speakOwn(line: HeroLine): void {
    const own = ownSpeaker();
    if (own) speak(voiceLines.hero(line, own, now()));
  }

  function onEvent(event: GameEvent): void {
    const ownId = session?.player()?.id;
    speak(voiceLines.event(event, ownSpeaker(), speakerOf, now()));
    if ((event.type === "spot" || event.type === "shot") && others.some((other) => other.id === event.player && other.bot)) {
      guardFinder.alert(event.player);
    }
    if (event.type === "spot" || event.type === "remark") return;
    if (parts.some((part) => part.event?.(event))) return;
    if (event.type === "won") {
      won = event;
      moments.trigger("won", session?.level()?.id ?? "");
      return;
    }
    if (event.type === "spawn") {
      if (event.player === ownId) look = { yaw: event.yaw, pitch: 0 };
      return;
    }
    if (event.type === "shot") {
      // The client already showed its own shot.
      if (event.player === ownId) return;
      const shooter = view.character(event.player);
      shooter?.fire();
      const end = new Vector3(...event.end);
      const other = others.find((candidate) => candidate.id === event.player);
      const photo = other && getWeapon(other.weapon).flash !== undefined;
      if (shooter && other && !photo) view.showShot(other.id, other.weapon, other.character, shooter.muzzleObject(), end);
      if (shooter && other) view.effects.flashes.fire(other.weapon, shooter.muzzleObject(), false);
      if (other && !front.open && !menu.open) sfx.weapon("shot", other.weapon, heard(other));
      if (!photo && !(other && getWeapon(other.weapon).rocket)) view.effects.burst("impact", end, feedback.impactParticles);
      return;
    }
    if (event.type === "charge") {
      const other = others.find((candidate) => candidate.id === event.player);
      const muzzle = event.player === ownId ? view.weapon.muzzleObject() : view.character(event.player)?.muzzleObject();
      const weapon = event.player === ownId ? session?.player()?.weapon : other?.weapon;
      if (muzzle && weapon) view.effects.flashes.fire(`${weapon}-charge`, muzzle, event.player === ownId);
      if (event.player === ownId) sfx.weapon("charge", weapon ?? "");
      else if (other && !front.open && !menu.open) sfx.weapon("charge", other.weapon, heard(other));
      return;
    }
    if (event.type === "burst") {
      const [x, y, z] = event.point;
      view.effects.flying.burst(event.player, event.weapon, new Vector3(x, y, z));
      if (!front.open && !menu.open) sfx.weapon("burst", event.weapon, event.player === ownId ? undefined : heard({ x, y, z }));
      return;
    }
    // The water shows it (`view.drown`).
    if (event.type === "drown") return;
    if (event.type === "melee") {
      // The own swing sounds with the swing view. A hit of each player sounds here.
      const other = others.find((candidate) => candidate.id === event.player);
      const from = other && heard(other);
      if (event.player !== ownId && (!from || front.open || menu.open)) return;
      if (event.player !== ownId) sfx.melee("swing", from);
      if (event.hit) sfx.melee("hit", from);
      if (event.hit && event.player === ownId) {
        view.weapon.melee.land();
        rumble(eventRumble("melee"));
      }
      return;
    }
    if (event.type === "object" && event.player === ownId) {
      const played = session?.level();
      if (played) moments.trigger(`object:${levelObjects(played)[event.object]!.id}`, played.id);
    }
    if (event.type === "swap") {
      const other = others.find((candidate) => candidate.id === event.player);
      if (event.player === ownId || (other && !front.open && !menu.open)) sfx.pickup(other && heard(other));
      return;
    }
    if (event.type === "ammo") {
      const other = others.find((candidate) => candidate.id === event.player);
      if (event.player === ownId) hud.message(`+${event.rounds} ${ammoLook(event.ammo).name}`, 1.5);
      if (event.player === ownId || (other && !front.open && !menu.open)) sfx.pickup(other && heard(other));
      return;
    }
    if (event.type === "restore") {
      const other = others.find((candidate) => candidate.id === event.player);
      const { message, taken = message } = restoreLook(event.item);
      if (event.player === ownId) hud.message(event.kept ? taken : message, 1.5);
      if (event.player === ownId || (other && !front.open && !menu.open)) sfx.pickup(other && heard(other));
      return;
    }
    // The other events (ride, left) have no effect here.
    if (event.type !== "hit") return;
    const versus = session?.versus();
    if (event.killed && versus?.team && event.victim !== ownId) {
      const friend = versus.scores.find(({ id }) => id === event.victim);
      if (friend) hud.message(multiplayer.down.replace("{name}", friend.name), 1.5);
    }
    if (event.attacker === ownId) {
      hud.hit(event.zone, event.killed);
      const rival = event.killed ? session?.versus()?.scores.find(({ id }) => id === event.victim) : undefined;
      if (rival) hud.message(multiplayer.down.replace("{name}", rival.name), 1.5);
      // A melee hit has its own sound.
      if (!event.melee) sfx.hitConfirm();
    }
    if (event.victim === ownId) {
      rumble(eventRumble(event.killed ? "down" : "hurt"));
      const own = session?.player();
      const shooter = others.find((other) => other.id === event.attacker);
      hud.hurt(own && shooter ? hurtBearing(own, own.yaw, shooter) : undefined);
      if (event.killed && !event.melee && shooter && getWeapon(shooter.weapon).flash) hud.flash();
    } else {
      view.character(event.victim)?.react(event.zone);
      view.effects.burst("wound", new Vector3(...event.point), feedback.hitParticles[event.zone]);
    }
  }

  function rumble(effect: RumbleEffect): void {
    if (!headset) devices.rumble(effect);
    else if (settings.rumble) headset.rumble(effect);
  }

  /** Shows the own shot at once. The server decides about the hit. */
  function showOwnShot(player: PlayerState, level: Level): void {
    const origin = aimOrigin(player, level);
    const direction = shotDirection(player);
    const { range, rocket, flash } = getWeapon(player.weapon);
    const wall = raycastLevel(level, origin, direction, range) ?? range;
    // A rocket flies on until the "burst" event.
    const target = rocket ? undefined : raycastTargets(foes().filter((other) => other.alive), origin, direction, wall);
    const end = new Vector3(...origin).addScaledVector(new Vector3(...direction), target?.distance ?? wall);
    view.weapon.fire();
    view.effects.flashes.fire(player.weapon, view.weapon.muzzleObject(), true);
    sfx.weapon("shot", player.weapon);
    speakOwn("fire");
    rumble(shotRumble(player.weapon));
    if (flash) return hud.flash();
    view.showShot(player.id, player.weapon, player.character, view.weapon.muzzleObject(), end);
    if (!target && !rocket) view.effects.burst("impact", end, feedback.impactParticles);
  }

  /** The point where a shot without spread goes. */
  function aimPoint(player: PlayerState, level: Level): Vector3 {
    const origin = aimOrigin(player, level);
    const { yaw, pitch } = aimAngles(player);
    const direction = directionFrom(yaw, pitch);
    const wall = raycastLevel(level, origin, direction, vrData.dot.farMeters) ?? vrData.dot.farMeters;
    const target = raycastTargets(foes().filter((other) => other.alive), origin, direction, wall);
    return new Vector3(...origin).addScaledVector(new Vector3(...direction), target?.distance ?? wall);
  }

  /** How the own player hears another player: the volume from the distance, and the place. */
  function heard(other: Pick<RemotePlayer, "x" | "y" | "z">): Heard {
    const own = session?.player();
    const meters = own ? Math.hypot(other.x - own.x, other.y - own.y, other.z - own.z) : 0;
    const { fullVolumeMeters, minimumVolume } = sfxData.otherPlayers;
    return { x: other.x, z: other.z, volume: distanceVolume(meters, fullVolumeMeters, minimumVolume) };
  }

  /** The sounds of the lucky crates, the modules and the running water. `audible`: no menu covers the game. */
  function playWorld(world: readonly WorldItem[], audible: boolean): void {
    for (const { position: [x, y, z] } of crateOpenings(world)) {
      if (audible) sfx.crateOpen(heard({ x, y, z }));
    }
    const [level, states] = [session?.level(), session?.objects()];
    if (level && states && audible && heardObjects?.level === level) {
      for (const { group, volume, ...place } of objectCues(level, heardObjects.states, states, objectSounds)) {
        sfx.cue(group, volume, heard(place));
      }
    }
    heardObjects = level && states ? { level, states } : undefined;
    const ear = view.camera.position;
    for (const part of parts) part.sounds?.(audible);
    if (!audible) return sfx.stopLoops();
    const { water, waterfall } = sfxData.loops;
    // The loudest water plays the loop.
    let [volume, place] = [0, ear];
    for (const [places, sound] of [[view.waterFalls(), water], [view.bigFalls(), waterfall]] as const) {
      for (const fall of places) {
        const level = loopVolume(fall.distanceTo(ear), sound);
        // In the full range of more places, the nearest one gives the direction.
        if (level > volume || (level > 0 && level === volume && fall.distanceToSquared(ear) < place.distanceToSquared(ear))) [volume, place] = [level, fall];
      }
    }
    sfx.loop(water.group, volume, place);
  }

  function playReloads(own: PlayerState): void {
    for (const id of reloadStarts([own, ...others])) {
      if (id === own.id) sfx.weapon("reload", own.weapon);
      const other = others.find((candidate) => candidate.id === id);
      if (other && !front.open && !menu.open) sfx.weapon("reload", other.weapon, heard(other));
    }
  }

  /** The living others with a free line to `eye`. `range`: only the ones within this level distance (each line tests all boxes of the level). */
  function visibleTargets(eye: Vec3, level: Level, range = Infinity): RemotePlayer[] {
    return foes().filter((other) => {
      if (!other.alive) return false;
      const chest = [other.x - eye[0], other.y + 1.3 - eye[1], other.z - eye[2]] as const;
      const distance = Math.hypot(...chest);
      const direction: Vec3 = [chest[0] / distance, chest[1] / distance, chest[2] / distance];
      return distance > 0 && Math.hypot(chest[0], chest[2]) <= range && raycastLevel(level, eye, direction, distance) === undefined;
    });
  }

  /** The labels of the controller buttons for the menu that takes the controller now. */
  function padHints(): readonly PadHint[] {
    if (legal.open) return legal.hints;
    if (results.open) return results.hints;
    if (lobby.open) return lobby.hints;
    if (menu.open) return menu.hints;
    if (front.open) return front.hints;
    return resumeHint.hidden !== true && !loadingScreen.visible ? [{ keys: ["confirm"], label: "Play" }] : [];
  }

  const trackTargets = createTargetTracker();

  const host: GameHost = {
    view,
    hud,
    sfx,
    music,
    end: results,
    params,
    session: () => session,
    others: () => others,
    look: () => look,
    mission: () => getMode(joinedMode).mission === true,
    covered: () => front.open || menu.open,
    won: () => won,
    heard,
    say: speakOwn,
    rumble: (event) => rumble(eventRumble(event)),
    moment: (name) => moments.play(name),
    finish: finishMission,
    onError: showLoadError,
  };
  parts.push(...clientModules().flatMap(({ play }) => play?.(host) ?? []), new GoalEnding(host));

  function frame(seconds: number): void {
    // The frame can end early behind these screens, so the loops of the world stop here.
    if (front.open || menu.open || lobby.open || results.open || ending() === "frozen") sfx.stopLoops();
    if (touch) {
      touch.visible = Boolean(session?.player()) && !arriving() && !moments.playing && !menu.open && !front.open && !lobby.open;
      touch.update();
    }
    // The menu screens read the controller also before the game is ready.
    // The open legal panel takes the controller, so the menus behind it get no actions.
    const padActions = devices.menuActionsPressed(front.open || menu.open || lobby.open || results.open || legal.open);
    if (padActions.length > 0) showPadHints();
    hud.padKind = devices.padKind;
    if (document.body.dataset.pad !== undefined) renderPadHints(padHints(), devices.padKind);
    const menuActions = legal.nav(padActions);
    if (results.open) {
      for (const action of menuActions) results.nav(action);
      if (padActions.length > 0) showPadFocus();
      return;
    }
    if (ending() === "frozen") return;
    if (lobby.open) {
      if (!legal.open) for (const action of menuActions) lobby.nav(action);
      if (padActions.length > 0) showPadFocus();
    } else if (front.open && !menu.open) for (const action of menuActions) front.nav(action);
    else if (menu.open) for (const action of menuActions) if (menu.nav(action) === "resume") enter();
    // A controller answers "Click to play" too. It needs no mouse lock.
    if (resumeHint.hidden !== true && !loadingScreen.visible && menuActions.includes("confirm")) enter();
    if (padActions.length > 0 && (front.open || menu.open || legal.open)) showPadFocus();

    const player = session?.player();
    const shownLevel = session?.level();
    // Movement and raycasts use the level with its moving things in it, for example a train. The view builds it without them.
    const level = session?.levelNow();
    if (!session || !player || !level || !shownLevel) {
      // A match without its first snapshot: the loading screen covers the picture of the last level.
      if (session && !front.open && !lobby.open && !menu.open) loadingScreen.update(true, false, seconds, 0);
      return;
    }
    // The level loads only after Start, behind the loading screen ("That's what the loading screen
    // is for"). The open mission page loads no part of it. A level that shows already stays behind it.
    const levelWanted = !front.open || viewLevel === shownLevel;
    // The level shows only when all of it has loaded and compiled. Until then, the loading screen covers the game.
    const inGame = !front.open && !results.open;
    if (levelWanted) {
      view.showLevel(shownLevel);
      viewLevel = shownLevel;
      if (arrivalWanted && arrival?.level !== shownLevel) {
        const plan = arrivalPlan(shownLevel.id);
        arrival = plan && new Arrival(view, shownLevel, plan);
        arrivalWanted = plan !== undefined;
      }
      view.prepare(inGame);
    }
    const drive = inGame && arriving() ? arrival : undefined;
    document.body.classList.toggle("arriving", drive !== undefined);
    if (padActions.length > 0) loadingScreen.skip();
    if (drive && padActions.length > 0) skipArrival();
    if (padActions.length > 0) skipMoment();
    if (startMoment && inGame && view.levelShown && !drive) {
      startMoment = false;
      if (getMode(joinedMode).mission) moments.trigger("start", shownLevel.id);
    }
    document.body.classList.toggle("in-moment", moments.playing);
    // The player left for the title during the drive: the next start shows it from its beginning.
    if (!inGame && arriving() && arrival!.seconds > 0) arrival!.end();
    loadingScreen.update(inGame, view.levelShown && drive?.ready !== false, seconds, view.loadProgress(loadingData.loadedShare));
    resumeHint.dataset.waits = String(loadingScreen.visible);
    if (!ready) {
      ready = true;
      setStatus("", true);
    }

    // A controller needs no mouse. The menu button pauses the game and resumes it from the pause sheet.
    const menuButton = devices.menuPressed() && !legal.open;
    if (menu.open && menu.mode === "pause" && menuButton) enter();
    else if (!menu.open && !front.open && !lobby.open && menuButton) pause();

    // The films move the camera. In a headset, that makes people sick. A moment can have quiet views for it (`headset`).
    if (headset) {
      if (!moments.forHeadset) skipMoment();
    }
    const worn = headset?.read(look);
    if (worn) look = worn.look;
    if (worn && (worn.actions.held.fire || worn.actions.held.interact)) skipArrival();
    const actions = worn?.actions ?? devices.read(seconds);
    const playing = !menu.open && !front.open && !lobby.open && !ending() && !loadingScreen.visible && !drive && !moments.playing && resumeHint.hidden === true;
    const pixelsHelp = sharpness !== undefined && !settings.retro && !sharpness.done;
    if (!playing || !view.levelShown || headset) {
      slowFrames?.reset();
      if (view.levelShown) sharpness?.rest();
      else sharpness?.restart();
    } else {
      if (!settings.retro) sharpness?.frame(performance.now());
      // The lower quality waits until fewer pixels cannot help.
      if (pixelsHelp) slowFrames?.reset();
      else if (slowFrames?.frame(performance.now())) {
        const { quality } = settings;
        lowerPicture();
        slowFrames.reset();
        if (settings.quality !== quality) sharpness?.restart();
      }
    }
    if (sharpness) view.sharpness = sharpness.share;
    // Single player: the time of the match stops behind the pause sheet, the front screens and the loading screen.
    // The mission ending is part of the match. A match on the game server does not stop.
    // A new match runs for a moment first, so each figure stands on the ground behind the menu.
    const settled = (session.tick() ?? 0) >= network.localSettleSeconds * TICK_RATE;
    const held = local !== undefined && settled && !playing && !ending();
    local?.hold(held);
    others = session.others(now());

    if (playing && player.alive && !headset) {
      const { look: change, moveForward, moveRight } = actions;
      const eye = eyePosition(player);
      look = applyAimAssist({
        look,
        change,
        eye,
        targets: trackTargets(eye, visibleTargets(eye, level, aimAssistRange)),
        inputType: devices.inputType,
        level: settings.aimAssist,
        active: change.yaw !== 0 || change.pitch !== 0 || moveForward !== 0 || moveRight !== 0 || actions.held.fire,
        seconds,
      });
      look = { yaw: look.yaw, pitch: Math.min(MAX_PITCH, Math.max(-MAX_PITCH, look.pitch)) };
    }
    for (const action of BUTTON_ACTIONS) pressed[action] ||= playing && actions.held[action];

    const wish = worn?.tool ?? devices.toolWish();
    const tools = player.tools ?? [];
    if (playing && tools.length > 1 && (wish.slot !== undefined || wish.steps !== 0)) {
      const inHand = tools.findIndex(({ weapon }) => weapon === player.weapon);
      toolSlot = wish.slot ?? (inHand + wish.steps + tools.length) % tools.length;
    }

    for (let due = held ? 0 : clock.advance(seconds); due > 0; due -= 1) {
      const fired = session.step(
        {
          moveRight: playing ? actions.moveRight : 0,
          moveForward: playing ? actions.moveForward : 0,
          yaw: look.yaw,
          pitch: look.pitch,
          ...pressed,
          ...(toolSlot === undefined ? {} : { slot: toolSlot }),
          ...(worn?.hand ? { hand: worn.hand } : {}),
        },
        now(),
      );
      toolSlot = undefined;
      if (fired) showOwnShot(session.player()!, level);
      // The view turns with the wagon that carries the player in a curve.
      look = { ...look, yaw: look.yaw + session.turn() };
      for (const action of BUTTON_ACTIONS) pressed[action] = playing && actions.held[action];
    }

    const current = session.player()!;
    session.settle(seconds);
    // The match runs and holds as above, but the view of the level waits for Start.
    if (!levelWanted) return;
    playReloads(current);
    const fraction = clock.fraction();
    const scene = (): PlayFrame => ({ seconds, level, own: current, look, playing, fraction });
    look = first((part) => part.beforeView?.(scene())) ?? look;
    // A new melee swing of the server (or of the worker) starts the swing view. A new life counts from 0 again.
    if (current.meleeCount > swingsShown) {
      view.weapon.melee.start();
      sfx.melee("swing");
      speakOwn("melee");
    }
    swingsShown = current.meleeCount;
    const kick = view.weapon.update(current, seconds, toolWorks && pressed.fire && current.alive);
    const feet = session.viewPosition(clock.fraction());
    // The players on a moving thing show at its place in this frame.
    if (session.prediction()) others = session.others(now(), fraction);
    const eye = eyePosition({ ...feet, y: stairView.update(feet.y, current.onGround, seconds), crouch: current.crouch });
    const covered = menu.open || front.open || loadingScreen.visible || resumeHint.hidden !== true || !view.levelShown;
    const still = headset ? moments.updateStill(covered ? 0 : seconds) : undefined;
    if (still && still.index !== stillShown) {
      if (stillShown < 0) lookBefore = look;
      if (still.still) look = { yaw: (still.still.yaw * Math.PI) / 180, pitch: 0 };
    }
    stillShown = still?.index ?? -1;
    if (still?.ended) [look, stillShown] = [lookBefore, -1];
    if (still?.rumble && settings.rumble) headset?.shake(still.rumble);
    // The player of a headset watches the arrival from a fixed place.
    const watch = headset && drive && view.levelShown && !loadingScreen.visible ? drive.watch : undefined;
    if (watch && !lookBeforeDrive) {
      lookBeforeDrive = look;
      look = { yaw: watch.yaw, pitch: 0 };
    }
    const moment = still ? undefined : moments.update(covered ? 0 : seconds, { eye, yaw: look.yaw, pitch: look.pitch });
    view.shut = moments.shut;
    if (moment) view.weapon.root.visible = false;
    if (moment?.ended) look = { yaw: moment.yaw, pitch: moment.pitch };
    const sinks = view.drown(moment || still || watch || reviewCamera || lobby.open ? undefined : current, eye, look.pitch, held ? 0 : seconds);
    hud.drowned = sinks;
    if (sinks) view.weapon.root.visible = false;
    // In a headset the picture comes back from black. Without it, the new place would be there with a jump.
    if (headset && drowns && !sinks) headset.reveal();
    drowns = sinks;
    if (headset) {
      const place = watch?.place ?? (still?.ended ? undefined : still?.still?.place);
      if (place) view.weapon.root.visible = false;
      headset.dim(watch?.dark ?? (still?.ended ? 0 : (still?.dark ?? 0)), place !== undefined);
      headset.fall(!current.alive && !sinks && !place && !reviewCamera && !lobby.open, seconds);
      // The eye of a headset stays over the water: it must not fall with a body that it does not feel.
      const own: Vec3 = sinks ? [eye[0], Math.max(eye[1], level.deepWater! + seaData.under.downOverMeters), eye[2]] : eye;
      headset.place(place ?? (reviewCamera ? [reviewCamera.eye.x, reviewCamera.eye.y, reviewCamera.eye.z] : own), place ? 0 : eyeHeight() - eyeHeight(current.crouch));
      headset.aimAt(playing && current.alive && worn?.hand && !getWeapon(current.weapon).hold ? aimPoint({ ...current, ...feet, hand: worn.hand }, level) : undefined);
    } else if (moment) {
      view.placeCamera(new Vector3(...moment.eye), moment.yaw, moment.pitch, 0, true);
      view.camera.rotation.z = moment.roll;
    } else if (reviewCamera) {
      view.placeCamera(reviewCamera.eye, reviewCamera.yaw, reviewCamera.pitch, 0, true);
      if (bareView) view.weapon.root.visible = false;
    }
    else {
      view.placeCamera(new Vector3(...eye), look.yaw, look.pitch, kick, current.alive);
      // A strike moves the head. The aim stays.
      const [up, left, lean] = view.weapon.viewTurn.map((degrees) => (degrees * Math.PI) / 180) as [number, number, number];
      view.camera.rotation.x += up;
      view.camera.rotation.y += left;
      view.camera.rotation.z += lean;
    }
    const people = beatenGuards ? others.map((other) => (other.bot ? { ...other, alive: false } : other)) : others;
    if (!drive) view.updateCharacters(people, seconds);
    else if (drive.update(current, people, menu.open || resumeHint.hidden !== true || loadingScreen.visible ? 0 : seconds)) {
      arrivalWanted = false;
      view.updateCharacters(people, seconds);
      if (watch) headset?.reveal();
    }
    // The drive ended, or the player left for the title. The next picture is the one of the player again.
    if (lookBeforeDrive && !(arriving() && watch)) [look, lookBeforeDrive] = [lookBeforeDrive, undefined];
    for (const { id, ...place } of view.splash([{ id: current.id, ...feet }, ...others], held ? 0 : seconds)) {
      if (!covered) sfx.cue(surfaceSound("water").group, seaData.splash.volume, id === current.id ? undefined : heard(place));
    }
    for (const part of parts) part.update?.(scene());
    const said = view.people.update(shownLevel, current, view.camera.position.toArray(), playing && hud.quiet && speech.free, seconds);
    if (said) speech.say(said);
    speech.update(view.camera, playing, seconds);
    view.items.update(session.items(clock.fraction()), session.tick() ?? 0, seconds, current);
    sfx.listen({ x: current.x, z: current.z, yaw: look.yaw });
    footsteps.update(current, others, seconds, playing, level);
    const leap = jumpWatch(current, seconds);
    if (leap && playing) speakOwn(leap);
    playWorld(session.items(clock.fraction()), playing || ending() === "plays" || (drive?.seconds ?? 0) > 0);
    // The car sounds with the first moving picture of the arrival. A skip fades it out.
    if (drive && drive.seconds > 0) carFade ??= sfx.car();
    else if (carFade) {
      carFade();
      carFade = undefined;
    }
    probeSeconds -= seconds;
    if (probeSeconds <= 0) {
      probeSeconds = acoustics.probe.everySeconds;
      sfx.setRoom(roomMix(probeRoom(level, eye)));
    }
    view.updateLevel(seconds);
    view.effects.update(seconds);
    previewSeconds += seconds;
    const versus = session.versus();
    const match: MatchView = hudPreview
      ? previewMatch(current.id, previewSeconds)
      : versus
        ? versusView(versus, current)
        : { roster: [current, ...others.filter((other) => !other.bot)].map(({ id, character, alive }) => ({ id, character, alive })) };
    // The sim uses `interact` for the first offer of a module, then for an object, then for the other offers of a module,
    // then for the weapon item in reach. The prompt follows the same order.
    const active = playing && current.alive;
    const prompts = active ? parts.flatMap((part) => part.prompt?.(scene()) ?? []) : [];
    const firstOffer = prompts.find((prompt) => prompt.first)?.offer;
    const free = active && firstOffer === undefined;
    const ownOffer = free ? prompts.find((prompt) => prompt.offer !== undefined)?.offer : undefined;
    const objects = session.objects();
    view.objects = objects;
    const hint = free ? objectHint(session.levelNow() ?? level, objects, current, look) : {};
    toolWorks = hint.works === true && getWeapon(current.weapon).hold === true;
    sfx.work(toolWorks && pressed.fire && current.alive ? current.weapon : undefined);
    const offer = free && ownOffer === undefined && !hint.prompt ? itemInReach(session.items(), { ...current, yaw: look.yaw }) : undefined;
    itemOffer = hint.prompt ?? ownOffer ?? (offer && itemPrompt(offer, (weapon) => getWeapon(weapon).displayName, hasFreeSlot(current)));
    const refused = free && !itemOffer ? refusedTrunk(session.items(), { ...current, yaw: look.yaw }) : undefined;
    const goal = level.goals && getMode(joinedMode).mission ? nextGoal(level, objects ?? [], others.filter((other) => other.bot && other.alive).length, [current]) : undefined;
    hud.goal = first((part) => part.objective?.(scene())) ?? (won && level.goals ? { text: goalWon, won: true } : goal && { text: goalText(level, goal, objects ?? []), won: false, seconds: goalSeconds(level, goal, objects ?? []) });
    hud.healthBackTo = getMode(joinedMode).regenerate?.upToShare;
    const note = hint.note ?? (refused && refusedNote(refused, getWeapon(current.weapon).displayName)) ?? prompts.find((prompt) => prompt.note !== undefined)?.note;
    // An enemy is in reach of a swing. From behind, a swing takes down one that has noticed nobody.
    const near = active && !current.lowered ? visibleTargets(eyePosition(current), level, 3).filter((other) => inSwing({ ...current, yaw: look.yaw }, other)) : [];
    const strike = near.some((other) => other.calm && isBehind(current, other)) ? hud.takedownText : near.length > 0 ? hud.hitText : undefined;
    hud.input = devices.inputType;
    const prompt = hud.prompt(firstOffer ?? itemOffer, note, devices.inputType, strike, hint.part);
    touch?.showHeal(Object.values(current.supplies ?? {}).some((count) => count > 0));
    const special = !ending() && current.alive && !current.lowered ? first((part) => part.special?.(current)) : undefined;
    hud.special(special, devices.inputType);
    touch?.showSpecial(special);
    touch?.showTools(current.tools?.length ?? 0);
    touch?.showInteract(prompt);
    // The front screens cover the HUD, so the guard finder waits until it closes. The floor plan of the mini-map of a large
    // level takes seconds, and it must not freeze the open page.
    guardFinder.update(
      (getMode(joinedMode).aiEnemies || getMode(joinedMode).mission) && !ending() && !front.open
        ? {
            level,
            own: current,
            objects,
            yaw: look.yaw,
            others,
            cleanup: session.cleanup(),
            camera: view.camera,
            friends: (versus?.team ? versus.scores : []).flatMap(({ id, name }) => {
              const friend = others.find((other) => other.id === id && other.alive);
              return friend ? [{ ...friend, name }] : [];
            }),
            inSight: new Set(session.cleanup() ? visibleTargets(eye, level).map(({ id }) => id) : []),
          }
        : undefined,
      seconds,
    );
    if (!lobby.open) hud.update(current, match, seconds, level.id);
    followVersus(versus, current, seconds);
    headset?.show(playing || ending() === "plays" || still || watch ? hud.shown(current) : undefined, current.character, seconds, worldMarks());
    // The front screens cover the whole view. The level behind them loads and warms up, but it is not drawn:
    // the menus stay smooth, and a phone saves power.
    // In a headset, the loading screen has its own picture. The level draws only the first ones behind it, to get ready.
    if (!headset || !loadingScreen.visible) hiddenPictures = 0;
    else if (view.levelShown) hiddenPictures += 1;
    if (inGame && (!headset || !loadingScreen.visible || (view.levelShown && hiddenPictures <= vrData.warm.pictures))) view.render();
    for (const part of parts) part.afterRender?.(scene());
  }

  /** The marks over people and things, for a headset. The page draws its own. */
  function worldMarks(): WorldMark[] {
    if (!headset) return [];
    const film = filmMark.place;
    return [
      ...guardFinder.places.map(({ id, kind, name, x, y, z }): WorldMark => (name === undefined ? { id: String(id), x, y, z, color: kind === "guard" ? "--hud-guard-mark" : "--hud-map-goal" } : { id: String(id), x, y, z, text: name, bare: true, color: "--hud-text" })),
      ...(film ? [{ id: "film", x: film.x, y: film.y, z: film.z, text: film.text, color: film.held ? "--hud-guard-mark" : "--hud-map-goal", follows: true }] : []),
    ];
  }

  let lastTime: number | undefined;
  function draw(time: number): void {
    const seconds = lastTime === undefined ? 0 : Math.max(0, Math.min(0.25, (time - lastTime) / 1000));
    lastTime = time;
    frame(seconds);
  }
  /** The headset draws the pictures now. The page draws none, else the game runs twice as fast. */
  let inHeadset = false;
  requestAnimationFrame(function loop(time) {
    requestAnimationFrame(loop);
    if (!inHeadset) draw(time);
    showVrButton();
  });
  function showVrButton(): void {
    const beside = front.open && !lobby.open && vrPlace !== null;
    if (vrPlace && vrButton.parentElement === vrPlace !== beside) beside ? vrPlace.append(vrButton) : vrCorner.after(vrButton);
    const noVr = !vrReady || inHeadset || loadingScreen.visible || document.pointerLockElement !== null || !(front.open || results.open || (view.levelShown && session?.player()));
    // Only a change: a front page can watch its parts, and each write counts for it, also one with the same value.
    if (vrButton.hidden !== noVr) vrButton.hidden = noVr;
  }

  // VR sleeps in the kit: only a game with `"vr": true` loads its code. The debug launch flag `vr` turns it on too.
  const vrButton = byId<HTMLButtonElement>("enter-vr");
  vrButton.textContent = vrData.button;
  /** A front page can keep a place for the button (`data-vr-button`), beside its own Play. Else it is in the corner. */
  const vrPlace = document.querySelector<HTMLElement>("[data-vr-button]");
  const vrCorner = document.createComment("enter-vr");
  vrButton.before(vrCorner);
  let vrReady = false;
  /** The menu of the headset itself stopped the game. The game goes on after it. */
  let systemPause = false;
  if ((game as { readonly vr?: boolean }).vr === true || params.has("vr")) {
    // A device without a headset never loads the code of it.
    void headsetReady().then(async (ready) => {
      if (!ready) return;
      const { Headset } = await import("./vr/headset.ts");
      vrReady = true;
      // The press starts the headset. It is not also the click that locks the mouse.
      vrButton.addEventListener("pointerdown", (event) => event.stopPropagation());
      vrButton.addEventListener("click", async () => {
        try {
          headset = await Headset.start(view, {
            frame: (time) => {
              inHeadset = true;
              // The page draws no pictures now, so its films and page turns must not run (`data-headset` on the body).
              document.body.dataset.headset = "";
              // Here too: the clock of the page can stop. Play gets the whole row, because it needs no second button now.
              showVrButton();
              // "Click to play" waits for a mouse.
              if (resumeHint.hidden !== true) enter();
              const before = lastTime ?? time;
              draw(time);
              const screen = results.open ? "results" : lobby.open ? lobby.screen : menu.open ? "menu" : front.open ? "front" : loadingScreen.visible ? "loading" : undefined;
              headset?.menu(screen && byId(screen), Math.min(0.25, Math.max(0, (time - before) / 1000)), (screen === "menu" || lobby.open) && !front.open && view.levelShown && session !== undefined, session?.player()?.character ?? front.choice.character);
              // The player has read the card of the mission.
              if (screen === "loading" && headset?.pressing) loadingScreen.skip();
            },
            onPause: () => {
              systemPause = !menu.open && !front.open && !lobby.open;
              pause();
            },
            onResume: () => {
              if (menu.open && systemPause) enter();
            },
            onMenu: () => {
              if (menu.open && menu.mode === "pause") enter();
              else if (!menu.open && !front.open && !lobby.open && !results.open && !loadingScreen.visible) pause();
            },
            onHover: () => sfx.hover(),
            onField: (field) => lobby.open && lobby.type(field),
            onEnd: () => {
              headset = undefined;
              inHeadset = false;
              delete document.body.dataset.headset;
              view.setPicture(settings);
              pause();
            },
          });
          // The title and the end screen stay open, in the headset.
          if (!front.open && !results.open && !lobby.open) enter();
        } catch (error) {
          inHeadset = false;
          delete document.body.dataset.headset;
          view.setPicture(settings);
          showLoadError(vrData.failed.replace("{reason}", error instanceof Error ? error.message : String(error)));
        }
      });
    }, (error: unknown) => showLoadError(vrData.failed.replace("{reason}", String(error))));
  }

  // `?debug` gives read access for tests. It cannot change the game.
  if (new URLSearchParams(location.search).has("debug")) {
    Object.assign(window, {
      // A photo of the 3D view without the weapon and the HUD, as a WebP data URL (the photos of the loading screen).
      gamePhoto: (aspect: number) => view.photo(aspect).toDataURL("image/webp", 0.82),
      // Moves the review camera (`camera=`) without a new page load.
      // `bare`: no HUD and no own hand, for a picture of another player.
      gameReviewCamera: (place: string, bare = false) => {
        reviewCamera = parseReviewCamera(place);
        bareView = bare;
        if (bare) byId("hud").style.visibility = "hidden";
        // In a headset, the head turns the view. The camera gives the direction of the room.
        if (headset && reviewCamera) look = { yaw: reviewCamera.yaw, pitch: 0 };
      },
      gamePoses: reviewPoses,
      // Holds the arrival at this second. Undefined lets it run.
      gameArrivalHold: (seconds: number | undefined) => {
        if (arrival) arrival.heldAt = seconds;
      },
      // The place of the first-person camera. It is small, so a test can read it on each frame.
      gameCamera: () => view.camera.position.toArray(),
      gameDebug: (player = session?.player()) => ({
        player,
        others,
        look,
        direction: directionFrom(look.yaw, look.pitch),
        inputType: devices.inputType,
        correction: session?.lastCorrection(),
        net: session ? (local ? "local" : "server") : undefined,
        tick: session?.tick(),
        versus: session?.versus(),
        room: room?.state,
        clips: view.characterClips(),
        figures: view.characterFigures(),
        people: view.people.shown,
        calm: view.weapon.calm,
        /** Holds the melee strike at a time, for a picture. */
        holdSwing: (at?: number) => void (view.weapon.melee.held = at),
        rightHands: view.characterBones("hand_r"),
        bones: (name: string) => view.characterBones(name),
        leftArms: {
          shoulder: view.characterBones("upperarm_l"),
          elbow: view.characterBones("lowerarm_l"),
          hand: view.characterBones("hand_l"),
        },
        gripErrors: view.characterGripErrors(),
        legYaws: view.characterLegYaws(),
        weapons: view.shownWeapons(),
        flyingShots: view.effects.flying.seen,
        items: { world: session?.items(), shown: view.items.state(), prompt: itemOffer },
        armGripErrors: view.weapon.gripErrors(),
        textures: textureMemory(),
        quality: settings.quality,
        music: music.state(),
        sfx: sfx.state(),
        level: view.shownLevel(),
        objects: session?.objects(),
        headset: headset?.probe(),
        cast: picker.castState(),
        choice: front.choice,
        guards: guardFinder.state,
        arrival: { playing: !front.open && arriving(), ready: arrival?.ready ?? false, seconds: arrival?.seconds ?? 0 },
        ...Object.assign({}, ...parts.map((part) => part.probe?.())),
      }),
    });
  }
  if (isTouchDevice()) useTouch();
  // A link with `level=` starts in that level: no title, mission page or pause sheet. The browser gives the
  // mouse and the sound only after an input, so the level waits behind "Click to play", with the time stopped.
  const direct = !skipFront && levelParam !== undefined && hasLevel(levelParam) && !levelWithheld(levelParam);
  if (skipFront) menu.showPause();
  else front.open = !direct;
  if (direct) {
    // A level of a mission gets the mode, the HUD, the music and the end screen of that mission. Another level is free play.
    for (const adventure of adventures) {
      if (adventure.mission.level !== levelParam) continue;
      choice = { ...choice, mode: adventure.mission.mode, level: levelParam };
      adventureId = adventure.id;
      hud.theme = adventure.hudTheme;
      loadingScreen.adventure = adventure.id;
      loadingScreen.show(missionBriefing(adventure.id));
    }
    resumeHint.dataset.waits = "true";
    resumeHint.hidden = false;
  }
  if (adventureId && direct) music.play(adventureId);
  else music.scene("menu");
  if (skipFront || direct) connect();
  // A link of a friend: `?room=<code>` opens the multiplayer sheet with the code.
  const roomParam = params.get("room");
  if (roomParam !== null && ROOMS_AVAILABLE) openLobby(roomParam);
}

installPackReader();
showAgeLabel();
startHomeScreenApp();
started();
try {
  start();
} catch (error) {
  console.error(error);
  byId("menu").hidden = true;
  showError(startErrorText(error, webgl2Problem()));
}
