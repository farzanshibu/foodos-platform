/**
 * SOT: arrival-chime, audio-unlock, arrival-vibrate
 * WHAT   The two-note chime a station plays when something new arrives, and the buzz on a
 *        device that has one.
 * WHY    Synthesised rather than an audio file: nothing to download or cache, and it plays the
 *        instant it is asked to - a ticket chime that lags the ticket is just noise.
 * WHY    Browsers refuse sound from a page nobody has touched. The context is created inside
 *        the tap that turns the bell on, which is the one moment a page may start audio. After
 *        a reload it waits for the next tap anywhere, and the bell says it is waiting.
 * HOW    One AudioContext per tab, shared by every screen. Whether it is running is an
 *        external store (`subscribeAudio` / `audioReady`) so the bell can render it.
 * WHERE  apps/web/src/features/station/use-arrival-alert.ts, station-controls.tsx
 */

let context: AudioContext | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function subscribeAudio(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function audioReady(): boolean {
  return context !== null && context.state === "running";
}

function contextFor(): AudioContext | null {
  if (typeof window === "undefined" || typeof window.AudioContext === "undefined") return null;
  if (context !== null) return context;
  const created = new AudioContext();
  created.addEventListener("statechange", notify);
  context = created;
  notify();
  return created;
}

/**
 * Call from inside a tap or a key press. Outside one, a browser leaves the context suspended
 * and this resolves without sound - which is why the bell also arms `unlockOnNextGesture`.
 */
export function unlockAudio(): Promise<void> {
  const audio = contextFor();
  if (audio === null || audio.state === "running") return Promise.resolve();
  return audio.resume().catch(() => undefined);
}

const GESTURES = ["pointerdown", "pointerup", "keydown", "touchend"] as const;

/** Retries the unlock on every gesture until the context runs, then stops listening. */
export function unlockOnNextGesture(): () => void {
  let unsubscribe: (() => void) | null = null;
  const attempt = () => {
    void unlockAudio();
  };
  const detach = () => {
    for (const name of GESTURES) window.removeEventListener(name, attempt);
    unsubscribe?.();
    unsubscribe = null;
  };
  for (const name of GESTURES) window.addEventListener(name, attempt, { passive: true });
  unsubscribe = subscribeAudio(() => {
    if (audioReady()) detach();
  });
  return detach;
}

function note(audio: AudioContext, frequency: number, at: number, length: number): void {
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(frequency, at);
  // Ramped rather than switched, because a sine cut off mid-wave clicks.
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(0.3, at + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  oscillator.connect(gain);
  gain.connect(audio.destination);
  oscillator.start(at);
  oscillator.stop(at + length + 0.05);
}

/** A rising fifth (A5 to E6): reads as "something arrived", never as an error. */
export function playChime(): void {
  if (context === null || context.state !== "running") return;
  const start = context.currentTime + 0.02;
  note(context, 880, start, 0.18);
  note(context, 1318.51, start + 0.17, 0.32);
}

export function buzz(): void {
  if (typeof navigator === "undefined" || !("vibrate" in navigator)) return;
  navigator.vibrate([80, 60, 120]);
}
