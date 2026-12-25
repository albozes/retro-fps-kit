/**
 * The text for an error that stopped the game start. A browser without WebGL 2 gets the advice about graphics.
 * Each text also shows the real error, so the player and the maker can see the cause.
 *
 * `webglProblem` is undefined when WebGL 2 works. Otherwise it is the reason of the browser (see `webgl2Problem`).
 */
export function startErrorText(error: unknown, webglProblem: string | undefined): string {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  if (webglProblem !== undefined) {
    return `The game cannot start 3D graphics in this browser. Restart the browser. If the error stays, update the browser, or turn on hardware acceleration in its settings.\n\n${message}\nWebGL 2: ${webglProblem}`;
  }
  return `The game did not start because of an error. Reload the page. If the error stays, send this text to the developer.\n\n${message}`;
}

/**
 * Undefined when the browser can make a WebGL 2 picture. Otherwise the reason. Firefox gives its reason in the
 * event "webglcontextcreationerror" (for example "Exhausted GL driver options").
 */
export function webgl2Problem(): string | undefined {
  try {
    const canvas = document.createElement("canvas");
    let reason = "";
    canvas.addEventListener("webglcontextcreationerror", (event) => {
      reason = (event as WebGLContextEvent).statusMessage;
    });
    if (canvas.getContext("webgl2") !== null) return undefined;
    return reason || "the browser gave no reason";
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
}
