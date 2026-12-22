// Pestaña LOG (Historial): progreso y logros, ejercicios con su última carga, y sesiones por mes.
import { h, fmtKg, pad2, dayMonthLabel, longDayLabel, trim1 } from "../util.js";
import { icon } from "../icons.js";
import { pageHeader, iconBtn, segmented, rule, emptyArchive, eyebrow, openSheet, sheetHeader, confirmAlert, toast } from "../ui.js";
import { state, deleteSession, replaceSets, updateSession } from "../store.js";
import { setLabel, setsLabel } from "../entreno.js";
import * as L from "../logic.js";
import { openDataMenu } from "./datos.js";
import { hasSpace, onSyncChange, syncInfo } from "../sync.js";

let tab = 0;          // 0 progreso · 1 ejercicios · 2 sesiones
let query = "";

export function logView({ rerender }) {
  const root = h("div", { class: "screen-pad" });
  const bars = L.miniBars(state.history);
  const peak = Math.max(1, ...bars);
  const mini = h("div", { class: "minibars", "aria-hidden": "true" }, ...bars.map((v) => { const i = h("i"); i.style.height = `${Math.max(3, 48 * (v / peak))}px`; return i; }));
  const dataBtn = iconBtn("share", "Exportar o importar datos", openDataMenu, "", 15);
  const dot = h("span", { class: "syncdot", "aria-hidden": "true" });
  const paintDot = () => { const s = syncInfo(); dot.hidden = !hasSpace(); dot.className = `syncdot ${s.phase}`; dataBtn.title = hasSpace() ? `Datos · sincronización: ${s.phase === "ok" ? "al día" : s.phase === "error" ? "con error" : "en curso"}` : "Exportar o importar datos"; };
  paintDot();
  const btnWrap = h("div", { class: "btn-dot" }, dataBtn, dot);
  root.append(pageHeader("Registro", "Historial", mini, btnWrap));
  root.append(h("div", { class: "tabs" }, segmented(["PROGRESO", "EJERCICIOS", "SESIONES"], tab, (i) => { tab = i; rerender(); })));
  root.append(tab === 0 ? progreso() : tab === 1 ? ejercicios() : sesiones());
  return { el: root, destroy: onSyncChange(paintDot) };
}

// ---- Progreso

function progreso() {
  const wrap = h("div", {});
  const streak = L.currentStreak(state.history);
  const best = L.bestStreak(state.history);

  const card = h("div", { class: `streak${streak > 0 ? " on" : ""}` });
  card.append(h("div", { class: "top" }, eyebrow("Racha actual", streak > 0 ? "accent" : ""), best > 0 ? h("span", { class: "rec", text: `RÉCORD · ${best} ${best === 1 ? "DÍA" : "DÍAS"}` }) : null));
  if (streak > 0) {
    card.append(h("div", { class: "big" }, h("b", { text: String(streak) }), h("div", {}, h("b", { text: streak === 1 ? "DÍA" : "DÍAS" }), h("span", { text: streak === 1 ? "seguido" : "seguidos" }))));
  } else {
    card.append(h("div", { class: "month", text: `${L.currentMonthDays(state.history)} entrenamientos este mes` }));
  }
  card.append(h("div", { class: "heat", role: "img", "aria-label": "Actividad de los últimos 28 días" }, ...L.heatmap(state.history).map((c) =>
    h("i", { class: `${c.level ? `l${c.level}` : ""}${c.isToday ? " today" : ""}`.trim(), title: `${longDayLabel(c.date)} · ${c.sets} series` }))));
  card.append(h("div", { class: "heat-note", text: "Últimos 28 días · intensidad por series" }));
  wrap.append(card);

  const stat = (label, value) => h("div", { class: "stat" }, eyebrow(label, "dim"), h("div", { class: "v", text: String(value) }));
  wrap.append(h("div", { class: "stat-pad" }, h("div", { class: "stat-grid" },
    stat("Sesiones", L.totalSessions(state.history)), stat("Ejercicios", L.totalExercisesCompleted(state.history)),
    stat("Esta semana", L.currentWeekSessions(state.history)), stat("Este mes", L.currentMonthDays(state.history)))));

  const weeks = L.weeklySessions(state.history);
  if (weeks.some((w) => w.count > 0)) {
    const peak = Math.max(3, ...weeks.map((w) => w.count));
    wrap.append(h("div", { class: "stat-pad section" }, rule("Últimas 8 semanas"),
      h("div", { class: "weeks", role: "img", "aria-label": `Sesiones por semana: ${weeks.map((w) => w.count).join(", ")}` }, ...weeks.map((w) => {
        const bar = h("i", { class: w.isCurrent ? "cur" : "" });
        bar.style.height = `${Math.max(w.count ? 8 : 3, (w.count / peak) * 64)}px`;
        return h("div", { class: "wk", title: `Semana del ${dayMonthLabel(w.start)}: ${w.count}` }, h("span", { class: "n", text: w.count ? String(w.count) : "" }), bar, h("span", { class: "d", text: dayMonthLabel(w.start).replace(/ /g, "\u00a0") }));
      }))));
  }
  const records = L.personalRecords(state);
  if (records.length) {
    wrap.append(h("div", { class: "stat-pad section" }, rule("Récords"),
      h("div", { class: "list" }, ...records.map((r) => h("a", { class: "erow-link", href: `#/ejercicio/${r.id}` },
        h("div", { class: "mid" }, h("div", { class: "n", text: r.name }), h("div", { class: "m", text: dayMonthLabel(r.date) })),
        h("span", { class: "rec-kg" }, fmtKg(r.kg), h("small", { text: " kg" })),
        h("span", { class: "chev" }, icon("chevron-right", 14)))))));
  }

  wrap.append(h("div", { class: "stat-pad" }, rule("Logros")));
  wrap.lastChild.style.marginTop = "28px";
  wrap.lastChild.style.marginBottom = "12px";
  wrap.append(h("div", { class: "badges" }, ...L.badges(state.history).map((b) =>
    h("div", { class: `badge${b.unlocked ? " on" : ""}`, title: b.unlocked ? "Logro desbloqueado" : "Bloqueado" }, h("div", { class: "b" }, icon(b.icon, 22)), h("span", { text: b.name })))));
  return wrap;
}

// ---- Ejercicios

function ejercicios() {
  const wrap = h("div", {});
  if (!L.groupedExercises(state.routines).length) { wrap.append(emptyArchive()); return wrap; }
  const search = h("input", { type: "text", placeholder: "Buscar ejercicio…", value: query, autocomplete: "off", "aria-label": "Buscar ejercicio" });
  const clear = h("button", { class: "clear", type: "button", "aria-label": "Borrar búsqueda", hidden: !query, onclick: () => { search.value = ""; query = ""; paint(); search.focus(); } }, icon("x", 13));
  const box = h("div", { class: "search" }, icon("search", 13), search, clear);
  box.style.margin = "0 20px 4px";
  const list = h("div", {});
  const paint = () => {
    clear.hidden = !query;
    const groups = L.groupedExercises(state.routines, query);
    if (!groups.length) { list.replaceChildren(h("p", { class: "empty-note", text: "Sin resultados" })); return; }
    list.replaceChildren(...groups.map((g, gi) => {
      const sec = h("section", { class: "group" }, rule(g.name), h("div", { class: "list" }, ...g.exercises.map((ex) => exerciseLink(ex))));
      sec.style.marginTop = gi === 0 ? "8px" : "24px";
      return sec;
    }));
  };
  search.addEventListener("input", () => { query = search.value; paint(); });
  paint();
  wrap.append(box, list);
  return wrap;
}

function exerciseLink(ex) {
  const kg = L.lastWeight(state, ex);
  const trend = kg != null ? L.weightTrend(state, ex) : null;
  return h("a", { class: "erow-link", href: `#/ejercicio/${ex.id}` },
    h("div", { class: "mid" }, h("div", { class: "n", text: ex.name }), kg != null ? h("div", { class: "m", text: `${fmtKg(kg)} KG` }) : h("div", { class: "m none", text: "SIN REGISTROS" })),
    trend ? h("span", { class: `trend ${trend}`, text: { up: "↑", flat: "→", down: "↓" }[trend] }) : null,
    h("span", { class: "chev" }, icon("chevron-right", 14)));
}

// ---- Sesiones

function sesiones() {
  if (!state.history.length) return emptyArchive();
  const wrap = h("div", {});
  L.groupSessionsByMonth(state.history).forEach((g, gi) => {
    const sec = h("section", { class: "group" }, rule(g.label, g.sessions.length), ...g.sessions.map((s, i) => sessionRow(s, i)));
    sec.style.marginTop = gi ? "28px" : "0";
    wrap.append(sec);
  });
  return wrap;
}

function sessionRow(s, i) {
  const label = `DÍA ${s.dayNumber}${s.variant}`;
  const sets = Object.values(s.completedSetsLog).reduce((n, x) => n + x.length, 0);
  const groups = L.sessionGroups(state.routines, s).map((g) => g.name).join(" · ");
  return h("button", { class: "sess", type: "button", onclick: () => openSessionDetail(s) },
    h("span", { class: "i", text: pad2(i + 1) }),
    h("div", { class: "mid" }, h("div", { class: "n", text: L.sessionName(state.routines, s) }), h("div", { class: "m", text: groups ? `${label} · ${groups}` : label })),
    h("div", { class: "d" }, h("b", { text: dayMonthLabel(s.date) }), h("span", { text: `${sets} ${sets === 1 ? "SERIE" : "SERIES"}` })));
}

function openSessionDetail(s) {
  const isTime = (ex) => s.setTypeLog[ex.id] === "time" || (s.timeLog[ex.id] != null && s.repsLog[ex.id] == null);
  const rows = [];
  for (const group of L.sessionGroups(state.routines, s)) {
    for (const ex of group.exercises) {
      const sets = L.setsOf(s, ex.id);
      if (!sets.length) continue;
      const text = `${sets.length} ${sets.length === 1 ? "serie" : "series"}`;
      const detail = sets.length === 1 ? `${text} · ${setLabel(sets[0])}` : new Set(sets.map((x) => JSON.stringify({ ...x, i: 0 }))).size > 1 ? `${text} · ${setsLabel(sets)}` : setsLabel(sets);
      rows.push(h("button", { class: "erow-link", type: "button", "aria-label": `Corregir ${ex.name}`, onclick: () => { sheet.close(); editExercise(s, ex, isTime(ex)); } },
        h("div", { class: "mid" }, h("div", { class: "n", text: ex.name }), h("div", { class: "m", text: detail })),
        h("span", { class: "chev" }, icon("pencil", 14))));
    }
  }
  const sheet = openSheet((close) => ({
    header: sheetHeader(L.sessionName(state.routines, s), close, { eyebrowText: `${longDayLabel(s.date)} · ${L.durationMinutes(s) > 0 ? `${L.durationMinutes(s)} min` : "sin duración"}`, tight: true }),
    body: h("div", { class: "edit-group" }, ...(rows.length ? [...rows, h("p", { class: "hint-note", text: "Tocá un ejercicio para corregir lo que cargaste." })] : [h("p", { class: "empty-note", text: "No hay series registradas para esta sesión." })]),
      h("button", { class: "btn-secondary destructive", type: "button", text: "Eliminar sesión", onclick: () => confirmAlert({
        title: "¿Eliminar esta sesión?", message: "Se borra del historial y de las estadísticas.", confirmLabel: "Eliminar", destructive: true,
        onConfirm: () => { deleteSession(s.id); close(); toast("Sesión eliminada"); },
      }) })),
  }));
}

/** Corrige lo registrado de un ejercicio en una sesión ya terminada, serie por serie. */
function editExercise(s, ex, time) {
  const field = (label, value, mode = "decimal") => h("input", { class: "field", type: "text", inputmode: mode, autocomplete: "off", value: value ?? "", "aria-label": label });
  const HEAD = time ? ["Min", "Seg", "Km"] : ["Kg", "Reps"];
  const rowOf = (x = {}) => (time
    ? [field("Minutos", x.secs != null ? Math.floor(x.secs / 60) : "", "numeric"), field("Segundos", x.secs != null ? Math.round(x.secs % 60) : "", "numeric"), field("Distancia (km)", x.km != null ? trim1(x.km) : "")]
    : [field("Peso (kg)", x.kg ? fmtKg(x.kg) : ""), field("Repeticiones", x.reps, "numeric")]);
  const rows = L.setsOf(s, ex.id).map(rowOf);
  const grid = h("div", {});
  const paint = () => grid.replaceChildren(
    h("div", { class: `setrow head${time ? " three" : ""}` }, h("span"), ...HEAD.map((t) => eyebrow(t)), h("span")),
    ...rows.map((inputs, i) => h("div", { class: `setrow${time ? " three" : ""}` }, h("span", { class: "n", text: String(i + 1) }), ...inputs,
      h("button", { class: "iconbtn sm", type: "button", "aria-label": `Quitar serie ${i + 1}`, disabled: rows.length === 1, onclick: () => { rows.splice(i, 1); paint(); } }, icon("x", 13)))),
    h("button", { class: "add-line", type: "button", onclick: () => { rows.push(rowOf(read(rows.at(-1)))); paint(); } }, icon("plus", 12), "Agregar serie"));
  const num = (input) => { const v = input.value.trim().replace(",", "."); return v === "" ? null : Number(v); };
  const read = (inputs) => {
    const [a, b, c] = inputs.map(num);
    return time ? { secs: a == null && b == null ? null : (a ?? 0) * 60 + (b ?? 0), km: c || null } : { kg: a || null, reps: b == null ? null : Math.round(b) };
  };
  paint();
  const save = h("button", { class: "btn-primary", type: "button", text: "Guardar cambios" });
  const { close } = openSheet((close) => ({
    header: sheetHeader(ex.name, close, { eyebrowText: `Corregir · ${longDayLabel(s.date)}`, tight: true }),
    body: h("div", { class: "form" }, grid),
    footer: h("div", { class: "sheet-foot" }, save),
  }));
  save.addEventListener("click", () => {
    if (rows.flat().some((i) => { const v = num(i); return v != null && !(Number.isFinite(v) && v >= 0); })) { toast("Revisá los números: alguno no es válido."); return; }
    updateSession(s.id, (x) => replaceSets(x, ex.id, rows.map(read)));
    close();
    toast("Sesión corregida");
  });
}
