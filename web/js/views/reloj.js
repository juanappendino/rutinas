// Barra de tiempo: descanso, cronómetro y temporizador en un solo lugar, siempre a la vista arriba de las pestañas durante el entrenamiento.
// Solo dibuja el estado de timers.js; se puede destruir y volver a crear sin afectar lo que está corriendo.
import { h, mmss, haptic } from "../util.js";
import { icon } from "../icons.js";
import { eyebrow, ring } from "../ui.js";
import { rest, stopwatch, onTick, unlockAudio } from "../timers.js";
import { setRestDuration, state } from "../store.js";
import * as L from "../logic.js";

const durLabel = (s) => (s < 60 ? `${s}S` : s % 60 ? `${Math.floor(s / 60)}M${s % 60}` : `${s / 60}M`);
const REST = [30, 45, 60, 90, 120, 180];
const COUNTDOWN = [30, 45, 60, 120, 300, 600];
let picking = false;   // eligiendo la duración del temporizador
let repaint = () => {};   // redibuja la barra que está en pantalla

const btn = (name, label, onclick, cls = "") => h("button", { type: "button", class: cls, "aria-label": label, title: label, onclick: () => { unlockAudio(); onclick(); } }, icon(name, 16));
const textBtn = (text, label, onclick, cls = "") => h("button", { type: "button", class: `t ${cls}`.trim(), "aria-label": label, text, onclick: () => { unlockAudio(); onclick(); } });

/** "Plancha · serie 2 de 3": lo que viene después del descanso. */
function upNext() {
  if (!state.activeSession) return "";
  const ex = L.currentExercise(state, L.todayRoutine(state));
  return ex ? `${ex.name} · serie ${(L.nextSetIndex(state, ex) ?? 0) + 1} de ${ex.sets}` : "";
}

export function timerBar() {
  const el = h("div", { class: "clock", role: "group", "aria-label": "Tiempo" });
  let key = null, update = () => {};
  const paint = () => {
    const mode = rest.running ? "rest" : stopwatch.phase === "idle" && rest.justEnded ? "ended" : stopwatch.phase;
    const k = [mode, picking, state.restDuration, upNext()].join("|");
    if (k !== key) { key = k; el.className = `clock ${mode}`; update = build(mode, el); }
    update();
  };
  repaint = paint;
  paint();
  return { el, destroy: onTick(paint) };
}

function row(main, ...buttons) {
  return h("div", { class: "row" }, ...main, h("div", { class: "btns" }, ...buttons));
}

function build(mode, el) {
  const time = h("div", { class: "time" });
  const label = h("div", { class: "lbl" });
  const info = h("div", { class: "info" }, label, time);
  const dial = ring(0, { size: 44, line: 4, on: true });

  if (mode === "rest") {
    const next = upNext();
    el.replaceChildren(
      row([dial, info], textBtn("−15", "15 segundos menos", () => rest.add(-15)), textBtn("+15", "15 segundos más", () => rest.add(15)), textBtn("SALTAR", "Saltar descanso", () => rest.skip(), "wide")),
      next ? h("div", { class: "next" }, eyebrow("Sigue", "dim"), h("span", { text: next })) : "",
      chips(REST, state.restDuration, (s) => { setRestDuration(s); rest.start(s); }));
    label.textContent = "DESCANSO";
    return () => { time.textContent = mmss(rest.secondsRemaining); dial.setProgress(rest.progress); };
  }
  if (mode === "ended") {
    el.replaceChildren(row([h("div", { class: "info" }, h("div", { class: "lbl", text: "TERMINÓ EL DESCANSO" }), h("div", { class: "go-now", text: upNext() || "¡Seguí!" }))], btn("x", "Cerrar", () => rest.skip())));
    return () => {};
  }

  const close = () => { picking = false; stopwatch.switchToStopwatch(); };
  const LABEL = { idle: "CRONÓMETRO", running: "CRONÓMETRO", paused: "EN PAUSA", preroll: "PREPARATE", counting: "TEMPORIZADOR", held: "EN PAUSA", done: "¡TIEMPO!" };
  const plus = textBtn("+30", "30 segundos más", () => { stopwatch.addCountdown(30); haptic("medium"); });
  const x = btn("x", "Cerrar el temporizador", close);
  const go = (name, text) => btn(name, text, () => stopwatch.toggle(), "go");
  const timerBtn = textBtn("TEMP.", "Cuenta regresiva", () => { picking = !picking; repaint(); });
  const buttons = {
    idle: [timerBtn, go("play", "Iniciar cronómetro")],
    running: [btn("reset", "Reiniciar", () => stopwatch.reset()), go("pause", "Pausar")],
    paused: [btn("reset", "Reiniciar", () => stopwatch.reset()), go("play", "Seguir")],
    preroll: [x],
    counting: [plus, x, go("pause", "Pausar")],
    held: [plus, x, go("play", "Seguir")],
    done: [x, go("reset", "Otra vez")],
  }[mode];
  timerBtn.setAttribute("aria-expanded", String(picking));
  const exercise = stopwatch.task ? L.allExercises(L.todayRoutine(state)).find((e) => e.id === stopwatch.task.ex) : null;
  label.textContent = exercise ? exercise.name.toUpperCase() : LABEL[mode];
  el.replaceChildren(row(["preroll", "counting", "held", "done"].includes(mode) ? [dial, info] : [info], ...buttons),
    mode === "idle" && picking ? chips(COUNTDOWN, null, (s) => { picking = false; stopwatch.startCountdown(s, { preroll: 3 }); }) : "");
  return () => {
    time.textContent = mode === "preroll" ? String(stopwatch.preroll ?? "") : mmss(stopwatch.displaySeconds);
    dial.setProgress(mode === "preroll" ? 0 : stopwatch.progress);
  };
}

function chips(values, selected, onPick) {
  return h("div", { class: "chips" }, ...values.map((s) => h("button", {
    class: "chip sm", type: "button", text: durLabel(s), "aria-pressed": selected == null ? null : String(selected === s), onclick: () => { unlockAudio(); onPick(s); },
  })));
}
