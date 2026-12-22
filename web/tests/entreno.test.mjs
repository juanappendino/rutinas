// Temporizadores, series con valores propios e historial que sobrevive a borrar rutinas.
import test, { mock } from "node:test";
import assert from "node:assert/strict";

const T0 = new Date(2026, 11, 22, 18).getTime();
const memory = new Map();
globalThis.localStorage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) };
mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: T0 });
const run = (secs) => { for (let i = 0; i < secs * 4; i++) mock.timers.tick(250); };

const store = await import("../js/store.js");
const L = await import("../js/logic.js");
const T = await import("../js/timers.js");
const E = await import("../js/entreno.js");
const { mergeDocs, sameDoc, sanitizeDoc } = await import("../js/merge.js");
const { toDoc } = await import("../js/sync.js");
const { parseBackup, toBackup, toCSV } = await import("../js/backup.js");

const ex = (name, sets, reps) => ({ name, sets, reps, description: "" });
function setup(exercises = [ex("Press", 3, "10"), ex("Plancha", 2, "45 seg"), ex("Plancha lateral", 1, "30 seg c/lado")]) {
  T.clearTimers();
  store.resetAll();
  store.commit((s) => { s.hasOnboarded = true; s.routines = [store.routineFromPreset("Prueba", [{ name: "TODO", exercises }])]; s.routines[0].dayNumber = 1; });
  store.startWorkout();
  return L.allExercises(store.state.routines[0]);
}
const reps = (kg, n) => ({ type: "weightReps", weight: kg, reps: n });

test("la cuenta regresiva pasa por 3-2-1, cuenta, se puede pausar y repetir", () => {
  setup();
  const w = T.stopwatch;
  w.startCountdown(30, { preroll: 3 });
  assert.deepEqual([w.phase, w.preroll], ["preroll", 3]);
  run(2.5);
  assert.equal(w.preroll, 1);
  run(1);
  assert.deepEqual([w.phase, w.displaySeconds], ["counting", 30]);
  run(9.5);
  w.toggle();
  run(20);
  assert.deepEqual([w.phase, w.displaySeconds], ["held", 20]);   // en pausa no avanza
  w.toggle();
  run(20);
  assert.deepEqual([w.phase, w.displaySeconds], ["done", 0]);
  w.toggle();
  assert.deepEqual([w.phase, w.countdownTarget], ["preroll", 30]);   // otra vez, sin quedar trabado en 0:00
});

test("los temporizadores sobreviven a una recarga", () => {
  setup();
  T.stopwatch.toggle();
  T.rest.start(60);
  run(20);
  const saved = memory.get("rutinas:timers");
  T.clearTimers();
  memory.set("rutinas:timers", saved);
  run(10);                              // la app estuvo cerrada 10 s
  T.restoreTimers();
  assert.equal(T.stopwatch.totalSeconds, 30);
  assert.equal(T.rest.secondsRemaining, 30);
  T.clearTimers();
  memory.set("rutinas:timers", "{roto");
  T.restoreTimers();                    // datos rotos: no rompe nada
  assert.equal(T.stopwatch.phase, "idle");
});

test("descanso: usa siempre la duración elegida, se ajusta y avisa al terminar", () => {
  const [press] = setup();
  store.setRestDuration(45);
  E.completeSet(press, 0, reps(50, 10));
  assert.equal(T.rest.secondsRemaining, 45);
  T.rest.add(15);
  assert.equal(T.rest.secondsRemaining, 60);
  T.rest.add(-15); T.rest.add(-15);
  assert.equal(T.rest.secondsRemaining, 30);
  run(31);
  assert.deepEqual([T.rest.running, T.rest.justEnded], [false, true]);
  run(15);
  assert.equal(T.rest.justEnded, false);
  E.completeSet(press, 0, reps(55, 10));   // corregir una serie hecha no arranca otro descanso
  assert.equal(T.rest.running, false);
});

test("una serie cronometrada se anota sola al terminar y arranca el descanso", () => {
  const [, plancha] = setup();
  E.startTimedSet(plancha, 0);
  store.focusExercise(L.allExercises(store.state.routines[0])[0].id);   // tocar otra cosa no la corta
  run(3 + 46);
  assert.deepEqual(L.setsOf(store.state.activeSession, plancha.id), [{ i: 0, secs: 45 }]);
  assert.equal(T.stopwatch.phase, "idle");
  assert.equal(T.rest.running, true);
});

test("«c/lado» cuenta los dos lados antes de anotar", () => {
  const [, , lateral] = setup();
  E.startTimedSet(lateral, 0);
  run(3 + 31);
  assert.equal(L.setsOf(store.state.activeSession, lateral.id).length, 0);
  assert.equal(T.stopwatch.phase, "preroll");
  run(5 + 31);
  assert.deepEqual(L.setsOf(store.state.activeSession, lateral.id), [{ i: 0, secs: 30 }]);
});

test("anotar a mano mientras se cronometra corta la cuenta y no anota dos veces", () => {
  const [, plancha] = setup();
  E.startTimedSet(plancha, 0);
  run(10);
  E.completeSet(plancha, 0, { type: "time", time: 7 });
  run(60);
  assert.deepEqual(L.setsOf(store.state.activeSession, plancha.id), [{ i: 0, secs: 7 }]);
});

test("cada serie guarda su peso y sus reps; el ejercicio queda con la mejor", () => {
  const [press] = setup();
  E.completeSet(press, 0, reps(50, 10));
  E.repeatSet(press, 1);
  E.completeSet(press, 2, reps(55, 8));
  const a = store.state.activeSession;
  assert.equal(E.setsLabel(L.setsOf(a, press.id)), "50×10 · 50×10 · 55×8");
  assert.deepEqual([a.weightLog[press.id], a.repsLog[press.id]], [55, 8]);
  E.undoSet(press, 2);
  assert.equal(a.weightLog[press.id], 50);
  assert.equal(E.setsLabel(L.setsOf(a, press.id)), "2 × 10 · 50 kg");
  E.completeSet(press, 2, reps(52.5, 8));
  E.finishSession();
  store.startWorkout();
  assert.deepEqual([0, 1, 2].map((i) => E.suggestedSet(press, i).kg), [50, 50, 52.5]);   // cada serie arranca con lo de la última vez
  E.completeSet(press, 0, reps(60, 6));
  assert.equal(E.suggestedSet(press, 1).kg, 60);                                          // y después sigue a la anterior de hoy
});

test("una sesión con series propias sobrevive a la copia, a la sincronización y al CSV", () => {
  const [press] = setup();
  E.completeSet(press, 0, reps(50, 10));
  E.completeSet(press, 1, reps(55, 8));
  E.finishSession();
  assert.ok(sameDoc(toDoc(), sanitizeDoc(JSON.parse(JSON.stringify(toDoc())))));
  const back = parseBackup(JSON.stringify(toBackup(store.state)));
  assert.deepEqual(L.setsOf(back.history[0], press.id), [{ i: 0, kg: 50, reps: 10 }, { i: 1, kg: 55, reps: 8 }]);
  assert.match(toCSV(store.state), /Prueba,TODO,Press,2,8,55\.0,/);
});

test("el ejercicio en curso sigue hacia adelante y al final vuelve a los que se saltearon", () => {
  const [press, plancha, lateral] = setup();
  const current = () => L.currentExercise(store.state, store.state.routines[0])?.id;
  assert.equal(current(), press.id);
  store.focusExercise(plancha.id);
  E.completeSet(plancha, 0, { type: "time", time: 45 }); E.repeatSet(plancha, 1);
  assert.equal(current(), lateral.id);
  E.completeSet(lateral, 0, { type: "time", time: 30 });
  assert.equal(current(), press.id);
});

test("cambiar la cantidad de series a mitad de la sesión no la deja trabada", () => {
  const [press] = setup([ex("Press", 3, "10")]);
  E.completeSet(press, 0, reps(50, 10)); E.repeatSet(press, 1);
  const r = structuredClone(store.state.routines[0]);
  r.muscleGroups[0].exercises[0].sets = 1;
  store.updateRoutine(r);
  assert.equal(L.doneSetsOf(store.state, store.state.routines[0]), 1);
  assert.equal(L.totalSetsOf(store.state.routines[0]), 1);
  assert.equal(L.currentExercise(store.state, store.state.routines[0]), null);
});

test("una sesión olvidada se guarda con la fecha de su última serie", () => {
  const [press] = setup();
  E.completeSet(press, 0, reps(50, 10));
  assert.equal(L.isStaleSession(store.state.activeSession), false);
  const last = Date.now();
  mock.timers.tick(20 * 3_600_000);
  assert.equal(L.isStaleSession(store.state.activeSession), true);
  E.finishSession();
  assert.equal(store.state.history[0].date, last);
});

test("borrar la rutina no borra el historial, y otra rutina nueva no se lo queda", () => {
  const [press] = setup();
  E.completeSet(press, 0, reps(50, 10));
  E.finishSession();
  store.deleteRoutine(store.state.routines[0]);
  store.addRoutine(store.routineFromPreset("Nueva", [{ name: "X", exercises: [ex("Press", 3, "10")] }]));
  const [s] = store.state.history, [nueva] = store.state.routines;
  assert.equal(L.sessionName(store.state.routines, s), "Prueba");
  assert.notEqual(nueva.dayNumber, s.dayNumber);
  assert.deepEqual(L.sessionGroups(store.state.routines, s).map((g) => [g.name, g.exercises.map((e) => e.name)]), [["TODO", ["Press"]]]);
  assert.equal(L.lastWeight(store.state, L.allExercises(nueva)[0]), 50);   // el mismo ejercicio, en otra rutina, recuerda la carga
  assert.equal(L.personalRecords(store.state)[0].kg, 50);
  nueva.dayNumber = 1;                                                     // aunque el número coincida (datos de antes)
  assert.equal(L.sessionName(store.state.routines, s), "Prueba");
});

test("«12 reps» no es un ejercicio de tiempo", () => {
  for (const r of ["12", "12 reps", "10 repeticiones", "8 por brazos", "15 c/lado", "máx", "8-10"]) assert.equal(L.inferSetType(r), "weightReps", r);
  for (const [r, s] of [["10 min", 600], ["45 seg", 45], ["45s", 45], ["30 seg c/lado", 30], ["1:30", 90], ["1 min", 60], ["1 min 30 seg", 90], ["2 minutos", 120]]) assert.equal(L.targetSeconds(r), s, r);
});

test("récords de tiempo con su unidad", () => {
  const [, plancha] = setup();
  E.completeSet(plancha, 0, { type: "time", time: 45 });
  E.finishSession();
  store.startWorkout();
  E.completeSet(plancha, 0, { type: "time", time: 60 });
  assert.deepEqual(E.finishSession().newPRs, [{ name: "Plancha", value: 60, unit: "time" }]);
});

test("importar una copia no repite los automatismos de este dispositivo", () => {
  setup();
  store.setFlag("rutinaCasa");
  store.replaceState(parseBackup(JSON.stringify(toBackup(store.state))));
  assert.ok(store.state.flags.rutinaCasa);
});

test("un empate con distinto contenido se resuelve igual en los dos lados", () => {
  const [press] = setup();
  E.completeSet(press, 0, reps(50, 10));
  E.finishSession();
  const a = toDoc(), b = structuredClone(a);
  const s = Object.values(b.sessions)[0];
  delete s.names; delete s.setsLog;      // la misma sesión como la guardaba la versión anterior, con la misma marca de tiempo
  assert.ok(sameDoc(mergeDocs(a, b), mergeDocs(b, a)));
  assert.ok(Object.values(mergeDocs(b, a).sessions)[0].setsLog);   // y gana la que tiene más datos
});

test("lo que devuelve el servidor coincide con lo local aunque nunca se hayan ordenado las rutinas (si no, sincroniza sin parar)", () => {
  setup();
  const local = toDoc();
  const old = { ...structuredClone(local), order: { ids: ["A", "B"], t: 0 } };   // como lo mandaba la versión anterior
  for (const server of [mergeDocs(sanitizeDoc(null), local), mergeDocs(sanitizeDoc(null), old)]) assert.ok(sameDoc(mergeDocs(local, server), server));
});
