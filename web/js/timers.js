// Cronómetro/temporizador y descanso entre series. Un solo estado para toda la app: la interfaz (views/reloj.js) solo lo dibuja,
// así que redibujar o cambiar de pantalla nunca corta una cuenta.
//   - Todo se mide con marcas de tiempo (no con ticks): sigue bien en segundo plano.
//   - Se guarda en localStorage: sobrevive a una recarga o a que iOS cierre la app.
import { haptic, storage } from "./util.js";

const KEY = "rutinas:timers";
const LATE_MS = 5_000;          // si terminó hace más que esto (la app estaba cerrada o en segundo plano) no se avisa con sonido
const FLASH_MS = 12_000;        // cuánto se muestra "a la serie" al terminar el descanso
const AWAKE_MS = 5 * 60_000;    // la pantalla queda encendida hasta tanto después de la última actividad

// ---- Sonido

let audioCtx = null;

/** iOS solo deja sonar si el audio se activó dentro de un toque, y lo suspende al salir de la app: se reactiva en cada toque. */
export function unlockAudio() {
  try {
    audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state !== "running") audioCtx.resume()?.catch?.(() => {});   // "suspended", o "interrupted" en iOS (llamada, otra app)
  } catch { /* sin audio */ }
}

function play(notes) {
  if (!audioCtx) return;
  const go = () => {
    const t0 = audioCtx.currentTime;
    for (const [freq, at, len] of notes) {
      const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + at);
      gain.gain.exponentialRampToValueAtTime(0.4, t0 + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t0 + at);
      osc.stop(t0 + at + len + 0.02);
    }
  };
  try { if (audioCtx.state === "running") go(); else audioCtx.resume()?.then(go).catch(() => {}); } catch { /* sin audio */ }
}

const tick = () => { haptic("light"); play([[660, 0, 0.08]]); };
const goSound = () => { haptic("heavy"); play([[990, 0, 0.25]]); };
export function beep() { haptic("success"); play([[880, 0, 0.16], [1175, 0.18, 0.16], [880, 0.4, 0.16], [1175, 0.58, 0.3]]); }

// ---- Pantalla encendida

let wantAwake = false, lock = null, lockBusy = false, awakeUntil = 0, awakeTimer = null;

/** Un solo pedido a la vez: siempre termina en el estado que se quiere, aunque se prenda y apague rápido. */
async function syncLock() {
  if (lockBusy || typeof navigator === "undefined" || !navigator.wakeLock) return;
  lockBusy = true;
  try {
    for (;;) {
      const should = wantAwake && document.visibilityState === "visible";
      if (should === Boolean(lock)) break;
      if (should) {
        const l = await navigator.wakeLock.request("screen");
        lock = l;
        l.addEventListener("release", () => { if (lock === l) lock = null; });
      } else {
        const l = lock;
        lock = null;
        await l.release();
      }
    }
  } catch { /* el navegador puede negarlo (batería baja) */ } finally { lockBusy = false; }
}

function refreshAwake() {
  clearTimeout(awakeTimer);
  const left = awakeUntil - Date.now();
  wantAwake = stopwatch.active || rest.running || left > 0;
  if (left > 0) { awakeTimer = setTimeout(refreshAwake, left + 50); awakeTimer.unref?.(); }
  syncLock();
}

/** Hay actividad en el entrenamiento: la pantalla no se apaga durante la serie que sigue. */
export function bumpAwake() { awakeUntil = Date.now() + AWAKE_MS; refreshAwake(); }

// ---- Tick

const listeners = new Set();
let ticker = null;

/** Se llama en cada tick (4 veces por segundo mientras algo corre) y en cada cambio de estado. */
export const onTick = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = () => { for (const fn of [...listeners]) fn(); };

const syncAll = () => { stopwatch.sync(); rest.sync(); };

function refreshTicker() {
  const needed = stopwatch.active || rest.running || rest.justEnded;
  if (needed && !ticker) { ticker = setInterval(() => { syncAll(); emit(); refreshTicker(); }, 250); ticker.unref?.(); }
  if (!needed && ticker) { clearInterval(ticker); ticker = null; }
}

/** Tras cada cambio de estado: guardar, ajustar el tick y la pantalla, y avisar a la interfaz. */
function changed() {
  storage.set(KEY, JSON.stringify({ sw: stopwatch.dump(), rest: rest.dump() }));
  refreshTicker();
  refreshAwake();
  emit();
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { syncAll(); emit(); } syncLock(); });
}

// ---- Cronómetro y temporizador

class Stopwatch {
  mode = "stopwatch";          // "stopwatch" | "countdown"
  running = false;
  countdownTarget = 0;         // segundos objetivo en modo countdown
  task = null;                 // qué serie se está cronometrando ({ex, set, sides}), para anotarla sola al terminar
  onFinish = null;             // (task, lateMs, seconds) => void
  #accumulatedMs = 0;
  #resumeAt = 0;
  #startsAt = null;            // fin de la preparación (3-2-1), si está en curso
  #lastTick = null;

  #elapsedMs() { return this.#accumulatedMs + (this.running ? Math.max(0, Date.now() - this.#resumeAt) : 0); }
  get totalSeconds() { return Math.floor(this.#elapsedMs() / 1000); }
  get displaySeconds() { return this.mode === "countdown" ? Math.max(0, Math.ceil(this.countdownTarget - this.#elapsedMs() / 1000)) : this.totalSeconds; }
  get progress() { return this.mode === "countdown" && this.countdownTarget > 0 ? Math.min(1, this.#elapsedMs() / 1000 / this.countdownTarget) : 0; }
  get isFinished() { return this.mode === "countdown" && this.countdownTarget > 0 && this.#elapsedMs() >= this.countdownTarget * 1000; }
  /** Segundos que faltan para arrancar (3, 2, 1) o null. */
  get preroll() { return this.#startsAt == null ? null : Math.max(1, Math.ceil((this.#startsAt - Date.now()) / 1000)); }
  get active() { return this.running || this.#startsAt != null; }
  /** "idle" | "running" | "paused" | "preroll" | "counting" | "held" (cuenta en pausa) | "done" */
  get phase() {
    if (this.#startsAt != null) return "preroll";
    if (this.mode === "countdown") return this.running ? "counting" : this.isFinished ? "done" : "held";
    return this.running ? "running" : this.#accumulatedMs > 0 ? "paused" : "idle";
  }

  toggle() {
    if (this.#startsAt != null) return;
    if (this.isFinished) { this.startCountdown(this.countdownTarget, { preroll: 3 }); return; }   // otra vez
    if (this.running) { this.#accumulatedMs = this.#elapsedMs(); this.running = false; } else { this.running = true; this.#resumeAt = Date.now(); }
    changed();
  }
  #clear() { this.running = false; this.#accumulatedMs = 0; this.#startsAt = null; this.#lastTick = null; this.task = null; }
  reset() { this.#clear(); changed(); }
  switchToStopwatch() { this.#clear(); this.mode = "stopwatch"; this.countdownTarget = 0; changed(); }
  startCountdown(seconds, { preroll = 0, task = null } = {}) {
    this.#clear();
    this.mode = "countdown";
    this.countdownTarget = seconds;
    this.task = task;
    if (preroll > 0) { this.#startsAt = Date.now() + preroll * 1000; this.#lastTick = preroll; tick(); }
    else { this.running = true; this.#resumeAt = Date.now(); }
    changed();
  }
  addCountdown(seconds) { if (this.mode === "countdown" && !this.isFinished) { this.countdownTarget += seconds; changed(); } }

  /** Pasa de la preparación a la cuenta y detecta el final (también al volver de segundo plano o tras una recarga). */
  sync() {
    if (this.#startsAt != null) {
      const now = Date.now();
      if (now < this.#startsAt) {
        if (this.preroll !== this.#lastTick) { this.#lastTick = this.preroll; tick(); }
        return;
      }
      this.running = true;
      this.#resumeAt = this.#startsAt;
      this.#startsAt = null;
      if (now - this.#resumeAt < 1500) goSound();
      changed();
    }
    if (this.running && this.isFinished) {
      const late = this.#elapsedMs() - this.countdownTarget * 1000;
      this.#accumulatedMs = this.countdownTarget * 1000;
      this.running = false;
      const task = this.task;
      this.task = null;
      if (late < LATE_MS) beep();
      changed();
      this.onFinish?.(task, late, this.countdownTarget);
    }
  }

  dump() { return { mode: this.mode, running: this.running, target: this.countdownTarget, task: this.task, acc: this.#accumulatedMs, at: this.#resumeAt, starts: this.#startsAt }; }
  restore(d) {
    this.mode = d.mode === "countdown" ? "countdown" : "stopwatch";
    this.running = Boolean(d.running);
    this.countdownTarget = Number(d.target) || 0;
    this.task = d.task ?? null;
    this.#accumulatedMs = Number(d.acc) || 0;
    this.#resumeAt = Number(d.at) || 0;
    this.#startsAt = Number(d.starts) || null;
    this.#lastTick = null;
  }
}

// ---- Descanso

class RestTimer {
  duration = 60;
  running = false;
  #endAt = 0;
  #endedAt = 0;

  get secondsRemaining() { return this.running ? Math.max(0, Math.ceil((this.#endAt - Date.now()) / 1000)) : 0; }
  get progress() { return this.running && this.duration > 0 ? 1 - Math.max(0, this.#endAt - Date.now()) / 1000 / this.duration : 1; }
  /** Terminó recién: se muestra el aviso de "a la serie". */
  get justEnded() { return !this.running && this.#endedAt > 0 && Date.now() - this.#endedAt < FLASH_MS; }

  start(duration) {
    this.duration = duration;
    this.#endAt = Date.now() + duration * 1000;
    this.#endedAt = 0;
    this.running = true;
    changed();
  }
  /** Alarga o acorta solo este descanso. */
  add(seconds) {
    if (!this.running) return;
    this.#endAt += seconds * 1000;
    this.duration = Math.max(1, this.duration + seconds);
    if (Date.now() >= this.#endAt) this.skip(); else changed();
  }
  skip() { this.running = false; this.#endedAt = 0; changed(); }
  sync() {
    if (!this.running || Date.now() < this.#endAt) return;
    this.running = false;
    this.#endedAt = this.#endAt;
    if (Date.now() - this.#endAt < LATE_MS) beep();
    changed();
  }

  dump() { return { running: this.running, duration: this.duration, end: this.#endAt }; }
  restore(d) { this.running = Boolean(d.running); this.duration = Number(d.duration) || 60; this.#endAt = Number(d.end) || 0; this.#endedAt = 0; }
}

export const stopwatch = new Stopwatch();
export const rest = new RestTimer();

/** Apaga todo (al terminar o descartar una sesión). */
export function clearTimers() {
  awakeUntil = 0;
  rest.skip();
  stopwatch.switchToStopwatch();
}

/** Al abrir la app: retoma lo que estaba corriendo. */
export function restoreTimers() {
  try {
    const d = JSON.parse(storage.get(KEY) ?? "null");
    if (!d) return;
    stopwatch.restore(d.sw ?? {});
    rest.restore(d.rest ?? {});
  } catch { return; }
  syncAll();
  refreshTicker();
  refreshAwake();
  emit();
}
