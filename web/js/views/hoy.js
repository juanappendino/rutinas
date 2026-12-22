// Pestaña HOY: rutina del día, sesión activa con sus series y registro de cada serie.
import { h, fmt1, fmtKg, trim1, pad2, mmss, weekdayLabel, longDayLabel, haptic, storage, reduceMotion } from "../util.js";
import { icon } from "../icons.js";
import { eyebrow, numeral, ring, rule, openSheet, sheetHeader, openAlert, segmented, iconBtn } from "../ui.js";
import { state, startWorkout, focusExercise, overrideNextRoutine } from "../store.js";
import * as L from "../logic.js";
import { bumpAwake, stopwatch, unlockAudio } from "../timers.js";
import { completeSet, discardSession, finishSession, repeatSet, setLabel, setsLabel, startTimedSet, suggestedSet, undoSet } from "../entreno.js";
import { showSessionComplete } from "./resumen.js";
import { timerBar } from "./reloj.js";

let peekID = null;             // ejercicio ya completo que se abrió para corregir
let lastUpID = null;           // ejercicio activo en el último dibujo (para llevar la vista hasta el nuevo)
const HINT_KEY = "rutinas:hint-instalar";

export function hoyView() {
  const unsubs = [];
  const routine = L.todayRoutine(state);
  const session = state.activeSession;
  const isActive = Boolean(session);
  const exercises = L.allExercises(routine);
  const totalSets = L.totalSetsOf(routine);
  const doneSets = L.doneSetsOf(state, routine);
  const allDone = totalSets > 0 && doneSets === totalSets;

  if (!isActive) lastUpID = null;
  // El ejercicio elegido, o el que toca; si ya están todos completos, el último que se tocó (para poder corregirlo)
  const chosen = exercises.find((e) => e.id === session?.focusID);
  if (!chosen || !L.isExerciseCompleted(state, chosen)) peekID = null;
  const upID = isActive ? (peekID === chosen?.id ? chosen : L.currentExercise(state, routine))?.id ?? null : null;
  const indexOf = new Map(exercises.map((e, i) => [e.id, i]));

  const root = h("div", { class: "screen-pad" });
  root.append(hero(), isActive ? staleNote() : breakNote(), isActive ? h("span") : installHint(), statsStrip());

  routine.muscleGroups.forEach((group) => {
    const doneInGroup = group.exercises.filter((e) => L.isExerciseCompleted(state, e)).length;
    root.append(h("section", { class: "group" },
      rule(group.name, isActive ? `${doneInGroup}/${group.exercises.length}` : null),
      h("div", { class: "list" }, ...group.exercises.map((e) => exerciseRow(e)))));
  });

  const dock = dockBar();
  // Al pasar al ejercicio siguiente, la lista se desplaza sola hasta él
  const prevUp = lastUpID;
  lastUpID = upID;
  if (isActive && upID && upID !== prevUp) {
    const t = setTimeout(() => root.querySelector(".ex.up")?.scrollIntoView({ block: "center", behavior: reduceMotion() ? "auto" : "smooth" }), 80);
    unsubs.push(() => clearTimeout(t));
  }
  return { el: root, dock, destroy: () => unsubs.forEach((u) => u()) };

  // ---- Aviso de sesión olvidada

  function staleNote() {
    if (!L.isStaleSession(session)) return h("span");
    return h("div", { class: "hint-card col", role: "note" }, h("div", {}, h("b", { text: "Esta sesión quedó abierta" }),
      h("p", { text: `La empezaste el ${longDayLabel(session.startedAt).toLowerCase()}. ${doneSets ? "Si la finalizás se guarda con la fecha de tu última serie." : "No tiene series registradas."}` })),
    h("div", { class: "acts" },
      doneSets ? h("button", { class: "linkbtn accent", type: "button", text: "Finalizarla", onclick: finishNow }) : null,
      h("button", { class: "linkbtn", type: "button", text: "Descartarla", onclick: doneSets ? askCancel : discardSession })));
  }

  // ---- Aviso al volver después de unos días sin entrenar

  function breakNote() {
    const days = L.daysSinceLastSession(state.history);
    if (days == null || days < 10) return h("span");
    return h("div", { class: "hint-card", role: "note" }, h("div", {}, h("b", { text: `Hace ${days} días que no entrenás` }),
      h("p", { text: "Arrancá con ~10% menos de peso que la última vez, dejá 1-2 repeticiones en reserva y subí de a poco." })));
  }

  // ---- Aviso para instalar la app (solo en iPhone/iPad, en el navegador)

  function installHint() {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const installed = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
    if (!ios || installed || storage.get(HINT_KEY)) return h("span");
    const card = h("div", { class: "hint-card", role: "note" },
      h("div", {}, h("b", { text: "Instalala en tu pantalla de inicio" }),
        h("p", { text: "Compartir → Agregar a pantalla de inicio. Se abre a pantalla completa, funciona sin conexión y iOS no borra tus datos." })),
      h("button", { class: "iconbtn sm", type: "button", "aria-label": "Cerrar aviso", onclick: () => { storage.set(HINT_KEY, "1"); card.remove(); } }, icon("x", 13)));
    return card;
  }

  // ---- Encabezado

  function hero() {
    const el = h("div", { class: `hero${isActive ? " active" : ""}` });
    el.append(h("span", { class: "ghost", "aria-hidden": "true", text: String(routine.dayNumber) }));
    if (!isActive) el.append(h("div", { class: "hero-eyebrow" }, eyebrow(`Rutina de hoy · ${weekdayLabel(Date.now())}`)));

    const numBtn = h("button", { class: "hero-numeral", type: "button", "aria-label": "Elegir otra rutina", disabled: isActive, onclick: () => openRoutinePicker() },
      numeral(routine.dayNumber, routine.variant, isActive ? 42 : 72), isActive ? null : h("span", { class: "swap" }, icon("chevrons", 11)));
    const row = h("div", { class: "hero-row" }, numBtn);

    if (!isActive) {
      const streak = L.currentStreak(state.history);
      row.append(h("div", { class: "hero-info" },
        h("div", { class: "hero-name", text: L.routineName(routine) }),
        h("div", { class: "hero-groups", text: routine.muscleGroups.map((g) => g.name).join(" · ") }),
        h("span", { class: "pill", text: "PRÓXIMA" }),
        streak >= 2 ? h("span", { class: "streak-flame" }, icon("flame", 10), `${streak} días`) : null));
      const mini = miniRing();
      mini.style.marginLeft = "auto";
      row.append(mini);
    } else {
      const elapsed = h("span", { class: "eyebrow dim" });
      const paintElapsed = () => { const m = Math.max(0, Math.floor((Date.now() - session.startedAt) / 60000)); elapsed.textContent = m < 60 ? `· ${m} MIN` : `· ${Math.floor(m / 60)} H ${pad2(m % 60)}`; };
      paintElapsed();
      const iv = setInterval(paintElapsed, 15_000);
      unsubs.push(() => clearInterval(iv));
      row.append(h("div", { class: "in-session" },
        h("div", { class: "inline-row" }, eyebrow("En sesión", "accent"), elapsed),
        h("button", { class: "cancel-pill", type: "button", text: "CANCELAR", onclick: askCancel })));
    }
    el.append(row);
    if (isActive) el.append(progressBar());
    return el;
  }

  function miniRing() {
    const r = ring(totalSets ? doneSets / totalSets : 0, { size: 76, line: 4, on: false });
    r.append(h("div", { class: "center" },
      h("div", { class: "big" }, String(doneSets), h("span", { text: `/${totalSets}` })),
      h("div", { class: "small", text: "SERIES" })));
    return r;
  }

  function progressBar() {
    const bar = h("div", { class: "bar" }, h("i", {}));
    bar.firstChild.style.width = totalSets ? `${(doneSets / totalSets) * 100}%` : "0%";
    return h("div", { class: "progress" },
      h("div", { class: "top" }, eyebrow("Progreso", "dim"), h("span", { class: "frac" }, h("b", { text: String(doneSets) }), `/${totalSets}`)), bar);
  }

  function statsStrip() {
    if (isActive || !exercises.length) return h("span");
    const cell = (label, value, unit) => h("div", {}, eyebrow(label, "dim"), h("div", { class: "v" }, value, unit ? h("small", { text: unit }) : null));
    return h("div", { class: "strip" }, cell("Ejercicios", String(exercises.length)), cell("Series", String(totalSets)), cell("Estimado", `~${L.estimatedMinutes(totalSets)}`, "MIN"));
  }

  // ---- Fila de ejercicio

  function exerciseRow(exercise) {
    const completed = L.completedSetIndices(state, exercise);
    const isUp = isActive && upID === exercise.id;
    const isDone = L.isExerciseCompleted(state, exercise);
    const nextSet = L.nextSetIndex(state, exercise);
    const today = session ? L.setsOf(session, exercise.id) : [];
    const last = today.length ? [] : L.lastSets(state, exercise);

    const el = h("div", { class: `ex${isDone ? " done" : ""}${isUp ? " up" : ""}${isActive && !isUp && !isDone ? " dim" : ""}`, role: isActive ? "button" : null, tabindex: isActive ? "0" : null });
    const name = h("div", { class: "name" }, h("span", { text: exercise.name }));
    if (exercise.description) name.append(h("button", { class: "info", type: "button", "aria-label": `Cómo se hace ${exercise.name}`, onclick: (e) => { e.stopPropagation(); openDescription(exercise); } }, icon("info", 15)));
    const head = h("div", { class: "name-row" }, name,
      isDone ? h("span", { class: "done-ico" }, icon("check", 16)) : h("span", { class: "frac", text: `${Math.min(completed.size, exercise.sets)}/${exercise.sets}` }));

    const sub = h("div", { class: "sub" },
      h("span", {}, h("span", { text: String(exercise.sets) }), h("span", { class: "x", text: " × " }), h("span", { text: exercise.reps })));
    if (today.length || last.length) sub.append(h("span", { class: "dot" }), h("span", { class: today.length ? "cur" : "prev", text: today.length ? setsLabel(today) : `Última: ${setsLabel(last)}` }));
    const body = h("div", { class: "body" }, head, sub);
    if (isUp) body.append(setButtons(exercise, today, nextSet), setHelp(exercise, today, nextSet));
    el.append(h("span", { class: "idx", text: pad2((indexOf.get(exercise.id) ?? 0) + 1) }), body);
    if (isActive) {
      const activate = () => { if (isUp) return; peekID = isDone ? exercise.id : null; focusExercise(exercise.id); };
      el.addEventListener("click", activate);
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(); } });
    }
    return el;
  }

  /** Un botón por serie: las hechas muestran lo anotado (tocar para corregir) y la siguiente se marca con un toque. */
  function setButtons(exercise, today, nextSet) {
    return h("div", { class: "sets" }, ...[...Array(exercise.sets).keys()].map((i) => {
      const done = today.find((x) => x.i === i);
      const cls = done ? "done" : i === nextSet ? "next" : "later";
      return h("button", {
        type: "button", class: cls, disabled: cls === "later", "aria-label": done ? `Serie ${i + 1} completada: ${setLabel(done)}. Corregir` : `Serie ${i + 1}`,
        onclick: (e) => { e.stopPropagation(); onSetTap(exercise, i, done); },
      }, done ? h("span", {}, icon("check", 11), h("small", { text: setLabel(done, { short: true }) })) : String(i + 1));
    }));
  }

  /** Lo que se puede hacer con la serie que sigue: cronometrarla si es de tiempo, o anotarla con otros valores. */
  function setHelp(exercise, today, nextSet) {
    if (nextSet == null) return h("span");
    const act = (text, name, onclick, cls = "") => h("button", { class: `setact ${cls}`.trim(), type: "button", onclick: (e) => { e.stopPropagation(); unlockAudio(); onclick(); } }, name ? icon(name, 12) : null, text);
    const box = h("div", { class: "setacts" });
    if (L.setTypeFor(state, exercise) === "time") {
      const secs = suggestedSet(exercise, nextSet).secs;
      const timing = stopwatch.task?.ex === exercise.id;
      box.append(act(timing ? "Cancelar" : `Iniciar ${mmss(secs)}${L.isPerSide(exercise.reps) ? " por lado" : ""}`, timing ? "x" : "play", () => { if (timing) stopwatch.switchToStopwatch(); else startTimedSet(exercise, nextSet); rerender(); }, timing ? "" : "main"));
      box.append(act("Anotar a mano", "pencil", () => openSetLog(exercise, nextSet)));
    } else if (today.length) box.append(act("Cambiar peso o reps", "pencil", () => openSetLog(exercise, nextSet)));
    return box.children.length ? box : h("span");
  }

  function onSetTap(exercise, i, done) {
    unlockAudio();
    if (done || !L.completedSetIndices(state, exercise).size) { openSetLog(exercise, i); return; }
    repeatSet(exercise, i);
  }

  // ---- Barra inferior: descanso + botón principal

  function dockBar() {
    const box = h("div", { class: "dock dock-stack" });
    if (isActive) { const clock = timerBar(); unsubs.push(clock.destroy); box.append(clock.el); }
    if (!isActive) box.append(h("button", { class: "btn-primary", type: "button", text: "Empezar entrenamiento", disabled: !totalSets, onclick: () => { unlockAudio(); bumpAwake(); peekID = null; startWorkout(); } }));
    else if (allDone) box.append(h("button", { class: "btn-primary", type: "button", text: "Finalizar entrenamiento", onclick: askFinish }));
    else box.append(h("button", { class: "btn-dock-ghost", type: "button", onclick: askFinish }, h("span", { class: "l", text: "FINALIZAR" }), h("span", { class: "sep" }), h("span", { class: "r", text: `${doneSets}/${totalSets}` })));
    return box;
  }

  // ---- Alertas y hojas

  function finishNow() { const summary = finishSession(); if (summary) showSessionComplete(summary); }

  function askFinish() {
    if (!doneSets) {
      openAlert({
        title: "No registraste ninguna serie", message: "No hay nada para guardar. Si descartás la sesión, mañana te sigue tocando esta rutina.",
        buttons: [{ label: "Descartar sesión", destructive: true, action: discardSession }, { label: "Seguir", cancel: true }],
      });
      return;
    }
    if (allDone) { finishNow(); return; }
    const left = totalSets - doneSets;
    openAlert({
      title: "¿Finalizar entrenamiento?", message: `Te ${left === 1 ? "queda 1 serie" : `quedan ${left} series`} sin hacer.`,
      buttons: [{ label: "Finalizar", action: finishNow }, { label: "Seguir", cancel: true }],
    });
  }

  function askCancel() {
    if (!doneSets) { discardSession(); return; }
    openAlert({
      title: "¿Descartar entrenamiento?", message: `Se ${doneSets === 1 ? "pierde la serie registrada" : `pierden las ${doneSets} series registradas`}.`,
      buttons: [{ label: "Descartar", destructive: true, action: discardSession }, { label: "Seguir", cancel: true }],
    });
  }

  function openRoutinePicker() {
    const nextID = L.nextWorkout(state).id;
    openSheet((close) => ({
      header: sheetHeader("Elegir rutina", close, { tight: true }),
      body: h("div", { class: "list" }, ...L.activeRoutines(state.routines).map((r) => h("button", {
        class: "row-link", type: "button", onclick: () => { overrideNextRoutine(r); close(); },
      }, numeral(r.dayNumber, r.variant, 44),
      h("div", { class: "mid" }, h("div", { class: "title", text: L.routineName(r) }), h("div", { class: "meta" }, h("span", { class: "t", text: `${L.allExercises(r).length} ejercicios · ${r.muscleGroups.map((g) => g.name).join(" · ")}` }))),
      r.id === nextID ? h("span", { class: "pill on", text: "SIGUIENTE" }) : null))),
    }));
  }
}

// Se redibuja con el router cuando cambia el estado; este gancho lo asigna app.js.
let rerender = () => {};
export const setRerender = (fn) => { rerender = fn; };

function openDescription(exercise) {
  openSheet((close) => ({
    header: sheetHeader(exercise.name, close, { tight: true }),
    body: h("p", { class: "desc-text", text: exercise.description }),
  }));
}

// ---- Registro de una serie

/** Hoja para anotar una serie o corregir una ya hecha. */
export function openSetLog(exercise, setIndex) {
  const editing = L.completedSetIndices(state, exercise).has(setIndex);
  const start = suggestedSet(exercise, setIndex);
  const last = L.lastSets(state, exercise);
  const prev = last.find((x) => x.i === setIndex) ?? last.at(-1) ?? null;   // la misma serie de la última vez
  const history = L.weightHistory(state, exercise).map((p) => p.kg);
  const maxKg = history.length ? Math.max(...history) : null;

  const f = {
    mode: L.setTypeFor(state, exercise) === "time" ? "time" : "weightReps",
    kg: start.kg != null ? fmtKg(start.kg) : "0",
    reps: String(start.reps),
    active: "kg",      // en qué campo escribe el teclado
    fresh: true,       // el primer número que se toca reemplaza lo que había
    min: Math.floor(start.secs / 60), sec: start.secs % 60,
    km: start.km ?? 0,
    perSide: false,
  };
  const raw = () => parseFloat(f.kg) || 0;
  const total = () => (f.perSide ? raw() * 2 : raw());
  const reps = () => Math.max(1, parseInt(f.reps, 10) || 1);
  const secs = () => f.min * 60 + f.sec;

  const body = h("div", {});
  const okBtn = h("button", { class: "btn-primary", type: "button", text: editing ? "Guardar cambios" : "Confirmar serie", onclick: confirm });
  const sheetRef = openSheet((close) => {
    f.close = close;
    return {
      header: h("div", { class: "sheet-head tight" },
        h("div", {}, eyebrow(`Serie ${setIndex + 1} de ${exercise.sets}${editing ? " · corregir" : ""}`), h("h2", { text: exercise.name })),
        iconBtn("x", "Cerrar", close, "sm", 14)),
      body,
      footer: h("div", { class: "sheet-foot" }, okBtn,
        editing ? h("button", { class: "linkbtn undo", type: "button", text: "Desmarcar esta serie", onclick: () => { undoSet(exercise, setIndex); close(); } }) : null),
    };
  }, { elevated: true });
  paint();
  return sheetRef;

  function paint() {
    body.replaceChildren();
    if (prev && f.mode !== "time" && prev.reps != null) body.append(lastBlock());
    body.append(h("div", { class: "setmode" }, segmented(["REPS", "TIEMPO"], f.mode === "time" ? 1 : 0, (i) => { f.mode = i === 1 ? "time" : "weightReps"; paint(); })));
    body.append(f.mode === "time" ? timeContent() : weightContent());
    okBtn.disabled = f.mode === "time" && secs() === 0;
  }

  function lastBlock() {
    const was = prev.kg ?? 0;
    const delta = total() - was;
    const above = delta > 0.01, below = delta < -0.01;
    const pr = maxKg != null && total() > maxKg + 0.01;
    const dReps = reps() - prev.reps;
    const text = pr ? "NUEVO PR" : above || below ? `${above ? "+" : ""}${fmtKg(delta)} kg` : dReps ? `${dReps > 0 ? "+" : ""}${dReps} reps` : "igual";
    const up = above || (!below && dReps > 0), down = below || (!above && dReps < 0);
    return h("div", { class: `last${pr ? " pr" : ""}` },
      h("div", {}, eyebrow("Última vez", "dim"), h("div", { class: "v" }, h("b", { text: setLabel(prev) }))),
      h("span", { class: `delta ${pr || up ? "up" : down ? "down" : ""}` }, icon(pr ? "trophy" : up ? "arrow-up" : down ? "arrow-down" : "equal", 12), text));
  }

  function weightContent() {
    const field = (key, label, value, dec, inc, step) => h("div", { class: `val${f.active === key ? " on" : ""}` },
      h("button", { class: "v", type: "button", "aria-label": `${label}: ${value}. Escribir con el teclado`, "aria-pressed": String(f.active === key), onclick: () => { f.active = key; f.fresh = true; paint(); } },
        eyebrow(label, f.active === key ? "accent" : ""), h("b", { class: key === "kg" && !raw() ? "empty" : "", text: value })),
      h("div", { class: "pm" },
        h("button", { type: "button", "aria-label": `${label}: ${step} menos`, onclick: dec }, `−${step}`),
        h("button", { type: "button", "aria-label": `${label}: ${step} más`, onclick: inc }, `+${step}`)));
    const frag = h("div", {}, h("div", { class: "vals" },
      field("kg", f.perSide ? "Kg por lado" : "Peso (kg)", f.kg, () => bumpKg(-2.5), () => bumpKg(2.5), "2.5"),
      field("reps", "Reps", f.reps, () => bumpReps(-1), () => bumpReps(1), "1")));
    const pl = /barra/i.test(exercise.name) ? L.platesPerSide(total()) : null;
    if (pl) frag.append(h("p", { class: "plates", text: `Discos por lado: ${pl.plates.map(fmtKg).join(" · ")}${pl.leftover ? ` (sobran ${fmtKg(pl.leftover)} kg)` : ""} · barra ${L.BAR_KG} kg` }));
    frag.append(h("div", { class: "numpad" }, ...["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "del"].map((k) =>
      h("button", { type: "button", "aria-label": k === "del" ? "Borrar" : k, disabled: k === "." && f.active === "reps", onclick: () => tap(k) }, k === "del" ? icon("backspace", 18) : k))));
    frag.append(h("button", { class: "checkrow", type: "button", "aria-pressed": String(f.perSide), onclick: togglePerSide },
      h("span", { class: "box" }, f.perSide ? icon("check", 11) : null), h("span", { text: "Anotar peso por lado" }),
      f.perSide && raw() > 0 ? h("small", { text: `→ ${fmtKg(total())} kg total` }) : null));
    return frag;
  }

  function timeContent() {
    const setSecs = (n) => { const v = Math.min(3 * 3600, Math.max(0, n)); f.min = Math.floor(v / 60); f.sec = v % 60; paint(); };
    const presets = [...new Set([L.targetSeconds(exercise.reps), 30, 60, 120, 300, 600].filter(Boolean))].slice(0, 6);
    const chip = (s, label) => h("button", { class: "chip", type: "button", text: label ?? mmss(s), "aria-pressed": String(secs() === s), onclick: () => setSecs(s) });
    const frag = h("div", {}, h("div", { class: "timechips" }, ...presets.map((s) => chip(s))));
    if (stopwatch.mode === "stopwatch" && stopwatch.totalSeconds > 0) {
      const s = stopwatch.totalSeconds;
      frag.append(h("div", { class: "timechips" }, chip(s, `Usar el cronómetro: ${mmss(s)}`)));
    }
    frag.append(h("div", { class: "timeread" }, h("b", { text: String(f.min) }), h("span", { text: "MIN" }), h("b", { class: f.sec > 0 ? "" : "zero", text: pad2(f.sec) }), h("span", { text: "SEG" })));
    const stepper = (label, value, dec, inc) => h("div", { class: "card" }, eyebrow(label),
      h("div", { class: "stepper" }, h("button", { type: "button", "aria-label": `Menos ${label}`, onclick: dec }, icon("minus", 13)), h("span", { class: "v", text: value }), h("button", { type: "button", "aria-label": `Más ${label}`, onclick: inc }, icon("plus", 13))));
    frag.append(h("div", { class: "twocol" },
      stepper("Minutos", String(f.min), () => setSecs(secs() - 60), () => setSecs(secs() + 60)),
      stepper("Segundos", pad2(f.sec), () => setSecs(secs() - 5), () => setSecs(secs() + 5))));
    const step = (d) => { f.km = Math.max(0, Math.round((f.km + d) * 10) / 10); paint(); };
    const box = h("div", { class: "distance" },
      h("div", { class: "row" }, eyebrow("Distancia (km)"), h("div", { class: "ctl" },
        h("button", { type: "button", "aria-label": "Menos distancia", onclick: () => step(-0.1) }, icon("minus", 12)),
        h("span", { class: `v${f.km ? "" : " empty"}`, text: f.km ? trim1(f.km) : "—" }),
        h("button", { type: "button", "aria-label": "Más distancia", onclick: () => step(0.1) }, icon("plus", 12)),
        h("button", { class: "t", type: "button", "aria-label": "Un kilómetro más", text: "+1", onclick: () => step(1) }))));
    if (f.km > 0 && secs() > 0) box.append(h("div", { class: "speed" }, icon("speedometer", 11), `${fmt1(f.km / (secs() / 3600))} km/h`));
    frag.append(box);
    return frag;
  }

  function bumpKg(d) { f.active = "kg"; f.fresh = true; f.kg = fmtKg(Math.max(0, raw() + d)); paint(); }
  function bumpReps(d) { f.active = "reps"; f.fresh = true; f.reps = String(Math.max(1, reps() + d)); paint(); }

  function togglePerSide() {
    f.perSide = !f.perSide;
    if (raw() > 0) f.kg = fmtKg(f.perSide ? raw() / 2 : raw() * 2);
    f.fresh = true;
    paint();
  }

  function tap(key) {
    const cur = f[f.active];
    let next = cur;
    if (key === "del") next = f.fresh || cur.length <= 1 ? "0" : cur.slice(0, -1);
    else if (key === ".") { if (f.fresh) next = "0."; else if (!cur.includes(".")) next = `${cur}.`; }
    else next = f.fresh || cur === "0" ? key : cur + key;
    const decimals = next.split(".")[1]?.length ?? 0;
    if (f.active === "kg" ? decimals > 2 || parseFloat(next) >= 1000 : parseInt(next, 10) > 999) { haptic("light"); return; }
    f.fresh = false;
    f[f.active] = next;
    paint();
  }

  function confirm() {
    const time = f.mode === "time";
    completeSet(exercise, setIndex, {
      type: f.mode,
      weight: !time && total() > 0 ? total() : null,
      reps: time ? null : reps(),
      time: time ? secs() : null,
      distance: time && f.km > 0 ? f.km : null,
    });
    f.close();
  }
}
