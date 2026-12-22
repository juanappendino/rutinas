// Acciones del entrenamiento que combinan sesión y temporizadores: completar una serie, cronometrarla y descansar.
import { fmtKg, haptic, mmss, trim1 } from "./util.js";
import { cancelWorkout, finishWorkout, logSet, state, toggleSet } from "./store.js";
import * as L from "./logic.js";
import { bumpAwake, clearTimers, rest, stopwatch } from "./timers.js";
import { toast } from "./ui.js";

const PREROLL = 3;
const SWITCH_SIDE = 5;   // segundos para cambiar de lado

const findExercise = (id) => L.allExercises(L.todayRoutine(state)).find((e) => e.id === id) ?? null;

/** "50 kg × 10", "0:45", "1.2 km · 10:00"… */
export function setLabel(x, { short = false } = {}) {
  if (x.secs != null) return x.km ? `${trim1(x.km)} km · ${mmss(x.secs)}` : mmss(x.secs);
  if (x.kg) return short ? `${fmtKg(x.kg)}×${x.reps ?? "?"}` : `${fmtKg(x.kg)} kg × ${x.reps ?? "?"}`;
  return x.reps != null ? (short ? `×${x.reps}` : `${x.reps} reps`) : "";
}

/** Todas las series en una línea: "3 × 10 · 50 kg" si fueron iguales; si no, "50×10 · 55×8". */
export function setsLabel(sets) {
  if (!sets.length) return "";
  const each = sets.map((x) => setLabel(x, { short: true }));
  if (each.some((t) => t !== each[0])) return each.join(" · ");
  const { kg, reps, secs } = sets[0];
  if (secs != null || reps == null) return `${sets.length} × ${each[0]}`;
  return `${sets.length} × ${reps}${kg ? ` · ${fmtKg(kg)} kg` : ""}`;
}

/** Con qué valores arranca una serie: la anterior de hoy, si no la misma serie de la última vez, si no lo que pide la rutina. */
export function suggestedSet(exercise, index) {
  const today = state.activeSession ? L.setsOf(state.activeSession, exercise.id) : [];
  const last = L.lastSets(state, exercise);
  const from = today.find((x) => x.i === index) ?? today.filter((x) => x.i < index).at(-1) ?? last.find((x) => x.i === index) ?? last.at(-1) ?? {};
  const time = L.setTypeFor(state, exercise) === "time";
  return {
    kg: from.kg ?? null,
    reps: from.reps ?? L.defaultReps(exercise.reps),
    secs: (time && today.length ? from.secs : null) ?? L.targetSeconds(exercise.reps) ?? from.secs ?? 30,
    km: from.km ?? null,
  };
}

function afterSet(exercise) {
  const routine = L.todayRoutine(state);
  const finished = L.doneSetsOf(state, routine) >= L.totalSetsOf(routine);
  if (stopwatch.task?.ex === exercise.id) stopwatch.switchToStopwatch();   // se anotó a mano mientras se cronometraba
  if (finished) rest.skip(); else rest.start(state.restDuration);
  bumpAwake();
  haptic(L.isExerciseCompleted(state, exercise) ? "success" : "heavy");
}

/** Anota una serie con sus valores. Si ya estaba hecha es una corrección: no arranca otro descanso. */
export function completeSet(exercise, index, values) {
  const editing = L.completedSetIndices(state, exercise).has(index);
  logSet(index, exercise, values);
  if (!editing) afterSet(exercise);
}

/** Un toque: la serie igual a la anterior. */
export function repeatSet(exercise, index) {
  toggleSet(index, exercise);
  afterSet(exercise);
}

export function undoSet(exercise, index) {
  if (L.completedSetIndices(state, exercise).has(index)) toggleSet(index, exercise);
  rest.skip();
}

/** Cronometra una serie de tiempo: 3-2-1, cuenta, y al terminar se anota sola. */
export function startTimedSet(exercise, index) {
  rest.skip();
  bumpAwake();
  stopwatch.startCountdown(suggestedSet(exercise, index).secs, { preroll: PREROLL, task: { ex: exercise.id, set: index, sides: L.isPerSide(exercise.reps) ? 2 : 1 } });
}

function onTimedFinish(task, late, seconds) {
  bumpAwake();
  if (!task) return;
  const exercise = findExercise(task.ex);
  if (!state.activeSession || !exercise || L.completedSetIndices(state, exercise).has(task.set)) return;
  if (task.sides > 1 && late < SWITCH_SIDE * 1000) {
    toast("Cambiá de lado", { ms: 4000 });
    stopwatch.startCountdown(seconds, { preroll: SWITCH_SIDE, task: { ...task, sides: task.sides - 1 } });
    return;
  }
  stopwatch.switchToStopwatch();
  completeSet(exercise, task.set, { type: "time", time: seconds, distance: suggestedSet(exercise, task.set).km });
  toast(`${exercise.name}: serie ${task.set + 1} anotada (${mmss(seconds)})`, { action: { label: "Deshacer", fn: () => undoSet(exercise, task.set) } });
}
stopwatch.onFinish = onTimedFinish;

export function finishSession() {
  const summary = finishWorkout();
  clearTimers();
  return summary;
}

export function discardSession() {
  cancelWorkout();
  clearTimers();
}
