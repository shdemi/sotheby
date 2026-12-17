/*
 * Rotation builder: lets a visitor make their own card plan inside the Rotations
 * board. Loaded after app.js and reuses its globals (rotationList, the plan
 * renderer `rotationSlotHtml`, the character and psychube tables, `t()`).
 *
 * - A custom rotation is one entry of the user's list: `{ uid, custom: {...} }`.
 *   It lives in localStorage with the presets the user added, so every change is
 *   saved the moment it is made (there is no separate draft to lose).
 * - Building is tap-only: tap a card in the tray, then tap a slot or `+`. Nothing
 *   needs drag and drop, so it works on a phone.
 * - Undo / Redo keep snapshots of the rotation for this visit (Ctrl+Z / Ctrl+Y).
 * - The rounds are drawn with the same `rotationSlotHtml` the plan view uses, so
 *   what the builder shows is what the plan shows.
 * - A rotation leaves and comes back as `<id>.rotation.json`, the same file the
 *   data editor exports (`kind: "sothebys-mansion.rotation"`).
 *
 * Card callouts (`round.annotations`) are edited here; round notes and title
 * colours are not, and an imported rotation that has them keeps them.
 */

const RB_FILE_KIND = "sothebys-mansion.rotation";
const RB_UNDO_LIMIT = 100;
const RB_TUNINGS = ["First Melody", "Grand Orchestra", "Unfinished Tune", "Atonal Sequence"];
const RB_SLOT_TYPES = [
  { key: "normal", label: "AP" },
  { key: "or", label: "OR" },
  { key: "or3", label: "3-OR" },
  { key: "lb", label: "1/4 AP" },
];
/** Ownerless step cards, as the data editor offers them (`GUIDE_OTHER_CARDS`). */
const RB_ACTION_CARDS = ["Any", "Move", "Generate", "Remove", "Refresh", "Merge"].map((name) => `images/card_modulo/${name}.png`);
/** The 15 Energy cards (`SPECIAL_CARD_IDS` in the editor); drawn with the Energy frame. */
const RB_ENERGY_CARDS = ["780011", "780012", "780013", "780014", "780015", "780021", "780022", "780023", "780024", "780025", "780091", "780092", "780093", "780094", "780095"].map(
  (id) => `images/skills/${id}.png`
);
const RB_TAGS = [
  { key: "ap-free", label: "AP Free" },
  { key: "precast", label: "Precast" },
  { key: "custom", label: null },
];
const RB_CARD_KEYS = ["character", "skill", "icon", "special", "frame", "preferred", "surface"];
const RB_ART_PATH = /^images\/[\w\-./ ]+\.(png|webp|jpg)$/i;

/** "1" when the user moved the card tray into a side panel (wide screens only). */
const RB_PANEL_KEY = "r1999_rotation_builder_panel_v1";

/** Builder state for the open rotation. `uid` null means the builder is closed. */
const rb = {
  uid: null,
  undo: [],
  redo: [],
  armed: null, // the card picked in the tray, waiting for a slot
  sel: null, // { r, s } the slot whose tools are showing
  trayTab: 0, // member index, or "other"
  picker: null, // { kind: "character" | "psychube", slot }
  note: null, // { r, i } the card callout being edited
  notePick: 0, // 1 = waiting for the first card, 2 = for the last card
  panel: (() => {
    try {
      return localStorage.getItem(RB_PANEL_KEY) === "1";
    } catch (err) {
      return false;
    }
  })(), // the card tray shows as a side panel on wide screens
};

/* ---------------- list entries ---------------- */

function rbEntry(uid) {
  return rotationList.find((entry) => entry.uid === uid && entry.custom) || null;
}

function rbIsBuilding(uid) {
  return !!uid && rb.uid === uid && !!rbEntry(uid);
}

function rbNewId() {
  return `my-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

function rbClone(value) {
  return JSON.parse(JSON.stringify(value));
}

/** Adds a custom rotation to the user's list and returns its uid. */
function rbAddCustom(rotation) {
  const uid = `custom-${rbNewId()}`;
  rotationList.unshift({ uid, custom: rotation });
  saveRotationList();
  return uid;
}

/** Starts an empty rotation and opens it in the builder. */
function rbCreate() {
  const uid = rbAddCustom({
    id: rbNewId(),
    name: t("rotations.newName"),
    archetypes: [],
    tuning: "",
    members: [],
    notes: "",
    rounds: [{ note: "", slots: [] }],
  });
  rbOpen(uid);
}

/** Copies any rotation (a preset or one of the user's) into a new custom one. */
function rbDuplicate(rotation, { edit = true } = {}) {
  const copy = rbStrip(rotation);
  copy.id = rbNewId();
  copy.name = `${rotation.name || rotation.id || ""} ${t("rotations.copySuffix")}`.trim();
  const uid = rbAddCustom(copy);
  if (edit) rbOpen(uid);
  else {
    openRotationDetail(uid);
    rbRenderList();
  }
  return uid;
}

/** The stored rotation without the list's bookkeeping fields. */
function rbStrip(rotation) {
  const copy = rbClone(rotation || {});
  delete copy.uid;
  delete copy.presetId;
  delete copy.isPreset;
  delete copy.isCustom;
  return copy;
}

/* ---------------- open / close ---------------- */

function rbOpen(uid) {
  if (!rbEntry(uid)) return;
  if (rb.uid !== uid) {
    rb.undo = [];
    rb.redo = [];
  }
  rb.uid = uid;
  rb.armed = null;
  rb.sel = null;
  rb.note = null;
  rb.notePick = 0;
  rb.trayTab = 0;
  openRotationDetail(uid);
  rbRenderList();
}

function rbClose() {
  const uid = rb.uid;
  rb.uid = null;
  rb.armed = null;
  rb.sel = null;
  rbClosePicker();
  if (uid && rbEntry(uid)) {
    openRotationDetail(uid);
    rbRenderList();
  } else {
    renderRotationsDetail();
  }
}

/* ---------------- edits, undo, autosave ---------------- */

function rbRotation() {
  const entry = rbEntry(rb.uid);
  return entry ? entry.custom : null;
}

/**
 * Every change goes through here: snapshot for Undo, apply, save, redraw.
 * `fn` gets the stored rotation and mutates it in place.
 */
function rbEdit(fn, { list = false } = {}) {
  const entry = rbEntry(rb.uid);
  if (!entry) return;
  const before = JSON.stringify(entry.custom);
  fn(entry.custom);
  // Nothing changed (e.g. a span picked as it already was): still redraw, since
  // the builder's own state (pick mode, selection) may have moved on.
  if (JSON.stringify(entry.custom) === before) return rbRender();
  rb.undo.push(before);
  if (rb.undo.length > RB_UNDO_LIMIT) rb.undo.shift();
  rb.redo = [];
  rbCommit(list);
}

function rbCommit(list) {
  saveRotationList();
  rbFlashSaved();
  if (list) rbRenderList();
  else rbRender();
}

function rbUndo() {
  const entry = rbEntry(rb.uid);
  if (!entry || !rb.undo.length) return;
  rb.redo.push(JSON.stringify(entry.custom));
  entry.custom = JSON.parse(rb.undo.pop());
  rb.sel = null;
  rb.note = null;
  rb.notePick = 0;
  rbCommit(true);
}

function rbRedo() {
  const entry = rbEntry(rb.uid);
  if (!entry || !rb.redo.length) return;
  rb.undo.push(JSON.stringify(entry.custom));
  entry.custom = JSON.parse(rb.redo.pop());
  rb.sel = null;
  rb.note = null;
  rb.notePick = 0;
  rbCommit(true);
}

let rbSavedTimer = null;
function rbFlashSaved() {
  const el = document.querySelector("#rotations-detail .rb-saved");
  if (!el) return;
  el.classList.add("is-flash");
  clearTimeout(rbSavedTimer);
  rbSavedTimer = setTimeout(() => el.classList.remove("is-flash"), 900);
}

/* ---------------- rotation helpers ---------------- */

function rbRounds(rotation) {
  if (!Array.isArray(rotation.rounds)) rotation.rounds = rotationRounds(rotation).map(rbClone);
  delete rotation.turns;
  return rotation.rounds;
}

function rbSlots(round) {
  if (!Array.isArray(round.slots)) round.slots = [];
  return round.slots;
}

function rbMembers(rotation) {
  const list = Array.isArray(rotation.members) ? rotation.members : [];
  return [0, 1, 2, 3].map((i) => {
    const m = list[i];
    if (!m) return { character: "", psychube: "", portrait: 0 };
    if (typeof m === "string") return { character: m, psychube: "", portrait: 0 };
    return { character: m.character || "", psychube: m.psychube || "", portrait: Number(m.portrait) || 0 };
  });
}

/** Writes four member slots back, keeping their positions (empty slots stay empty objects). */
function rbSetMembers(rotation, members) {
  let last = members.length - 1;
  while (last >= 0 && !members[last].character) last--;
  rotation.members = members.slice(0, last + 1).map((m) => {
    const out = { character: m.character || "", psychube: m.psychube || "" };
    if (m.portrait) out.portrait = m.portrait;
    return out;
  });
}

function rbSlotType(slot) {
  return rotationSlotLayout(slot);
}

/** The card a tray button carries. */
function rbCardFor(character, skill) {
  return { character, skill: Number(skill.skill), icon: skill.icon };
}

function rbSameCard(a, b) {
  if (!a || !b) return false;
  if (a.special || b.special) return a.special === b.special;
  return a.character === b.character && Number(a.skill) === Number(b.skill) && a.icon === b.icon;
}

/** Puts the armed card into a slot: a normal / 1/4 slot swaps its card, an OR slot fills two places, a 3-OR slot fills three. */
function rbPlace(slot, card) {
  const cards = Array.isArray(slot.cards) ? slot.cards.filter(Boolean) : [];
  const tpe = rbSlotType(slot);
  if (tpe === "or3" || tpe === "double_or") {
    if (cards.length < 3) cards.push(rbClone(card));
    else cards[2] = rbClone(card);
  } else if (tpe === "or") {
    if (cards.length < 2) cards.push(rbClone(card));
    else cards[1] = rbClone(card);
  } else {
    cards[0] = rbClone(card);
    cards.length = 1;
  }
  slot.cards = cards;
}

/* ---------------- render ---------------- */

/** Called from renderRotationsDetail when the open rotation is being built. */
function renderRotationBuilder() {
  rbRender();
}

/**
 * Draws the builder. The first draw for a rotation builds it whole (and lets the
 * blocks slide in once); every later draw only swaps the parts whose markup
 * changed, so picking a character or placing a card does not flash the pane.
 */
function rbRender() {
  const host = document.getElementById("rotations-detail");
  const rotation = rbRotation();
  if (!host || !rotation) return;

  host.classList.add("is-building");
  // The round numbers take the title colour, as they do in the plan view.
  const plaqueBg = rotationPlaqueColor(rotation);
  host.style.setProperty("--rot-plaque-bg", plaqueBg);
  host.style.setProperty("--rot-tag-color", brightenPlaqueToTagColor(plaqueBg));

  let root = host.querySelector(":scope > .rb");
  if (!root || root.dataset.uid !== rb.uid) {
    host.innerHTML = `<div class="rb is-opening" data-uid="${escapeHtml(rb.uid)}"></div>`;
    root = host.firstElementChild;
    rb.parts = {};
    rbWire(root);
    setTimeout(() => root.classList.remove("is-opening"), 900);
  }

  // Wide screens can show the card tray as a side panel (the toggle sits by the size slider).
  root.classList.toggle("is-panel", !!rb.panel);
  rbFitPanel();
  const trayScroll = root.querySelector(".rb-tray-cards")?.scrollTop || 0;
  const parts = [
    ["head", rbHeadHtml],
    ["team", rbTeamHtml],
    ["details", rbDetailsHtml],
    ["rounds", rbRoundsHtml],
    ["tray", rbTrayHtml],
  ];
  let prev = null;
  for (const [key, draw] of parts) {
    const html = draw(rotation).trim();
    let node = root.querySelector(`:scope > [data-rb-part="${key}"]`);
    if (!node || rb.parts[key] !== html) {
      const tpl = document.createElement("template");
      tpl.innerHTML = html;
      const next = tpl.content.firstElementChild;
      next.dataset.rbPart = key;
      if (node) node.replaceWith(next);
      else if (prev) prev.after(next);
      else root.prepend(next);
      node = next;
      rb.parts[key] = html;
      if (key === "rounds") {
        requestAnimationFrame(() => {
          fitRotationTagPlates(next);
          drawRotationConnectors(next);
        });
      }
    }
    prev = node;
  }
  const tray = root.querySelector(".rb-tray-cards");
  if (tray && tray.scrollTop !== trayScroll) tray.scrollTop = trayScroll;
}

/** The side panel fills the pane's height under the sticky name bar (72px), minus a small gap. */
function rbFitPanel() {
  const host = document.getElementById("rotations-detail");
  if (!host || !rb.panel) return;
  host.style.setProperty("--rb-panel-h", `${Math.max(280, host.clientHeight - 72 - 16)}px`);
}

/** Re-draws the rotation list without replaying the cards' entrance animation. */
function rbRenderList() {
  const list = document.getElementById("rotations-list");
  if (list) list.classList.add("is-quiet");
  renderRotations();
}

function rbBtn(attrs, label, extraClass = "") {
  return `<button type="button" class="btn btn-secondary btn-sm rb-btn ${extraClass}" ${attrs}>${label}</button>`;
}

function rbHeadHtml(rotation) {
  return `
    <div class="rb-head">
      <input type="text" class="rb-name" maxlength="80" value="${escapeHtml(rotation.name || "")}"
        placeholder="${escapeHtml(t("rotations.namePh"))}" aria-label="${escapeHtml(t("rotations.name"))}" />
      <div class="rb-head-tools">
        ${rbBtn(`data-rb="undo" title="${escapeHtml(t("action.undo"))} (Ctrl+Z)" ${rb.undo.length ? "" : "disabled"}`, `↶ <span>${escapeHtml(t("action.undo"))}</span>`)}
        ${rbBtn(`data-rb="redo" title="${escapeHtml(t("rotations.redo"))} (Ctrl+Y)" ${rb.redo.length ? "" : "disabled"}`, `↷ <span>${escapeHtml(t("rotations.redo"))}</span>`)}
        <span class="rb-saved" title="${escapeHtml(t("rotations.savedHint"))}">✓ ${escapeHtml(t("rotations.saved"))}</span>
        <button type="button" class="btn btn-primary btn-sm rb-done" data-rb="done">${escapeHtml(t("action.done"))}</button>
      </div>
    </div>`;
}

function rbTeamHtml(rotation) {
  const members = rbMembers(rotation);
  const tiles = members
    .map((m, i) => {
      const chubeKey = m.character && m.psychube ? psychubeKeyFromName(m.psychube) : "";
      const chube = chubeKey ? psychubeDb[chubeKey] : null;
      const portrait = m.character
        ? `<select class="rb-portrait" data-rb-portrait="${i}" aria-label="Portrait">
             ${[0, 1, 2, 3, 4, 5].map((p) => `<option value="${p}" ${p === m.portrait ? "selected" : ""}>P${p}</option>`).join("")}
           </select>`
        : "";
      return `
        <div class="rb-member${m.character ? "" : " is-empty"}">
          <button type="button" class="rb-member-face" data-rb-pick="character" data-slot="${i}"
            title="${escapeHtml(m.character ? displayCharName(m.character) : t("rotations.pickCharacter"))}">
            ${m.character ? `<img src="${escapeHtml(characterDb[m.character] || "")}" alt="" />` : `<span class="rb-plus">+</span>`}
          </button>
          ${m.character ? `<button type="button" class="rb-member-clear" data-rb-clear="${i}" title="${escapeHtml(t("rotations.clearSlot"))}" aria-label="${escapeHtml(t("rotations.clearSlot"))}">×</button>` : ""}
          <span class="rb-member-name">${escapeHtml(m.character ? displayCharName(m.character) : t("rotations.pickCharacter"))}</span>
          ${
            m.character
              ? `<button type="button" class="rb-member-chube${chube ? "" : " is-empty"}" data-rb-pick="psychube" data-slot="${i}"
                   title="${escapeHtml(chube ? psychubeNameFromName(m.psychube) : t("rotations.pickPsychube"))}">
                   ${chube ? `<img src="${escapeHtml(chube.iconUrl)}" alt="" />` : ""}
                   <span>${escapeHtml(chube ? psychubeNameFromName(m.psychube) : t("rotations.pickPsychube"))}</span>
                 </button>
                 ${portrait}`
              : ""
          }
        </div>`;
    })
    .join("");
  return `
    <section class="rot-block rb-block">
      ${guideSectionHeader("rotations.team")}
      <div class="rb-team">${tiles}</div>
    </section>`;
}

function rbDetailsHtml(rotation) {
  const archetypes = Array.isArray(rotation.archetypes) ? rotation.archetypes : [];
  const tuning = rotation.tuning || "";
  const notes = typeof rotation.notes === "string" ? rotation.notes : localizeText(rotation.notes) || "";
  return `
    <section class="rot-block rb-block">
      ${guideSectionHeader("rotations.details")}
      <div class="rb-field">
        <span class="rb-label">${escapeHtml(t("rotations.tuning"))}</span>
        <div class="rb-chips">
          ${RB_TUNINGS.map(
            (name) => `<button type="button" class="rb-chip rb-tuning${tuning === name ? " is-on" : ""}" data-rb-tuning="${escapeHtml(name)}" title="${escapeHtml(name)}">
                <img src="images/tuning_abilities/${encodeURIComponent(name)}.png" alt="" /><span>${escapeHtml(name)}</span>
              </button>`
          ).join("")}
        </div>
      </div>
      <div class="rb-field">
        <span class="rb-label">${escapeHtml(t("rotations.filterTeam"))}</span>
        <div class="rb-chips">
          ${ROTATION_ARCHETYPES.map(
            (tag) => `<button type="button" class="rb-chip rb-arch${archetypes.includes(tag) ? " is-on" : ""}" data-rb-arch="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`
          ).join("")}
        </div>
      </div>
      ${rbTitleColorHtml(rotation)}
      <div class="rb-field">
        <span class="rb-label">${escapeHtml(t("rotations.notes"))}</span>
        <textarea class="rb-notes" rows="2" maxlength="2000" placeholder="${escapeHtml(t("rotations.notesPh"))}">${escapeHtml(notes)}</textarea>
      </div>
    </section>`;
}

/** The six afflatus title colours, the same list as the Editor (AGENTS.md §16.14). No Auto, no free colour. */
const RB_TITLE_COLORS = [
  ["Mineral", "#5E4524"],
  ["Spirit", "#6D3C71"],
  ["Plant", "#286638"],
  ["Beast", "#823838"],
  ["Star", "#29415A"],
  ["Intellect", "#86783C"],
];

/** Title colour swatches. One is always on: the saved colour, else the team type's default
 *  (rotationPlaqueColor). A colour saved earlier that is not one of the six shows as "Old colour". */
function rbTitleColorHtml(rotation) {
  const current = rotationPlaqueColor(rotation).toUpperCase();
  const known = RB_TITLE_COLORS.some(([, hex]) => hex === current);
  const swatches = RB_TITLE_COLORS.map(([key, hex]) => {
    const icon = guideAfflatusIcon(key);
    return `<button type="button" class="rb-chip rb-plaque${hex === current ? " is-on" : ""}" data-rb-plaque="${hex}" aria-pressed="${hex === current ? "true" : "false"}" title="${escapeHtml(t(`afflatus.${key}`))} ${hex}">
        <span class="rb-plaque-swatch" style="background:${hex}">${icon ? `<img src="${escapeHtml(icon)}" alt="" />` : ""}</span><span>${escapeHtml(t(`afflatus.${key}`))}</span>
      </button>`;
  }).join("");
  const legacy = known
    ? ""
    : `<span class="rb-chip rb-plaque is-on is-legacy" title="${escapeHtml(current)}"><span class="rb-plaque-swatch" style="background:${escapeHtml(current)}"></span><span>${escapeHtml(t("rotations.oldColor"))}</span></span>`;
  return `
      <div class="rb-field">
        <span class="rb-label">${escapeHtml(t("rotations.titleColor"))}</span>
        <div class="rb-chips">${swatches}${legacy}</div>
      </div>`;
}

function rbRoundsHtml(rotation) {
  const rounds = rotationRounds(rotation);
  const armed = !!rb.armed;
  const roundsHtml = rounds
    .map((round, r) => {
      const slots = Array.isArray(round.slots) ? round.slots : [];
      const editing = rb.note && rb.note.r === r ? rb.note : null;
      const span = editing ? rbNoteSpan(round, editing.i) : null;
      const slotsHtml = slots
        .map((slot, s) => {
          const on = (rb.sel && rb.sel.r === r && rb.sel.s === s) || (span && s >= span.from && s <= span.to);
          return `<button type="button" class="rb-slot${on ? " is-selected" : ""}${span && rb.notePick ? " is-pick" : ""}" data-r="${r}" data-s="${s}"
              aria-label="${escapeHtml(t("rotations.round", { n: r + 1 }))} - ${s + 1}">${rotationSlotHtml(slot)}</button>`;
        })
        .join("");
      return `
        <div class="rb-round" data-r="${r}">
          <span class="rot-round-no">${String(r + 1).padStart(2, "0")}</span>
          <div class="rb-round-slots rot-round-slots">
            ${slotsHtml}
            <button type="button" class="rb-add${armed ? " is-target" : ""}" data-rb-add="${r}"
              title="${escapeHtml(armed ? t("rotations.placeHere") : t("rotations.addSlot"))}"
              aria-label="${escapeHtml(armed ? t("rotations.placeHere") : t("rotations.addSlot"))}"><span class="rot-slot is-empty"><span class="rot-slot-body">+</span></span></button>
          </div>
          <div class="rb-round-tools">
            <button type="button" class="rb-icon" data-rb-round="note" data-r="${r}" ${slots.length ? "" : "disabled"} title="${escapeHtml(t("rotations.addNote"))}" aria-label="${escapeHtml(t("rotations.addNote"))}">✎</button>
            <button type="button" class="rb-icon" data-rb-round="up" data-r="${r}" ${r === 0 ? "disabled" : ""} title="${escapeHtml(t("rotations.roundUp"))}" aria-label="${escapeHtml(t("rotations.roundUp"))}">▲</button>
            <button type="button" class="rb-icon" data-rb-round="down" data-r="${r}" ${r === rounds.length - 1 ? "disabled" : ""} title="${escapeHtml(t("rotations.roundDown"))}" aria-label="${escapeHtml(t("rotations.roundDown"))}">▼</button>
            <button type="button" class="rb-icon" data-rb-round="copy" data-r="${r}" title="${escapeHtml(t("rotations.roundCopy"))}" aria-label="${escapeHtml(t("rotations.roundCopy"))}">⧉</button>
            <button type="button" class="rb-icon is-danger" data-rb-round="delete" data-r="${r}" title="${escapeHtml(t("rotations.roundDelete"))}" aria-label="${escapeHtml(t("rotations.roundDelete"))}">×</button>
          </div>
          ${rbNotesHtml(round, r)}
        </div>`;
    })
    .join("");
  return `
    <section class="rot-block rb-block">
      ${guideSectionHeader(
        "rotations.rounds",
        `<div class="rot-scale-control">
           <span class="rot-scale-label">${escapeHtml(t("rotations.size"))}:</span>
           <input type="range" class="rot-scale-slider rb-scale" min="0.4" max="1.2" step="0.05" value="${rotationRoundsScale}" aria-label="${escapeHtml(t("rotations.size"))}" />
           <span class="rot-scale-val rb-scale-val">${Math.round(rotationRoundsScale * 100)}%</span>
         </div>
         <button type="button" class="rb-panel-toggle${rb.panel ? " is-on" : ""}" data-rb="panel" aria-pressed="${rb.panel ? "true" : "false"}" title="${escapeHtml(t("rotations.cardPanelHint"))}">
           <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor"/>${
             rb.panel ? `<rect x="2" y="10" width="12" height="3" fill="currentColor"/>` : `<rect x="10" y="3" width="4" height="10" fill="currentColor"/>`
           }</svg>
           <span>${escapeHtml(t(rb.panel ? "rotations.cardDock" : "rotations.cardPanel"))}</span>
         </button>`
      )}
      <div class="rb-rounds${armed ? " is-armed" : ""}" style="--rot-scale: ${rotationRoundsScale}">
        ${roundsHtml}
      </div>
      <button type="button" class="btn btn-secondary btn-sm rb-add-round" data-rb="add-round">${escapeHtml(t("rotations.addRound"))}</button>
    </section>`;
}

function rbTrayHtml(rotation) {
  const members = rbMembers(rotation).filter((m) => m.character);
  if (rb.note) {
    const round = rotationRounds(rotation)[rb.note.r];
    const notes = round && Array.isArray(round.annotations) ? round.annotations : [];
    if (notes[rb.note.i]) return rbNoteToolsHtml(round, rb.note.i);
    rb.note = null;
    rb.notePick = 0;
  }
  const sel = rb.sel ? rbSelectedSlot(rotation) : null;

  if (sel) return rbSlotToolsHtml(sel.slot);

  if (!members.length) {
    return `<div class="rb-tray"><p class="rb-tray-hint">${escapeHtml(t("rotations.teamFirst"))}</p></div>`;
  }

  if (rb.trayTab !== "other" && !members[rb.trayTab]) rb.trayTab = 0;
  const tabs = members
    .map(
      (m, i) => `<button type="button" class="rb-tray-tab${rb.trayTab === i ? " is-on" : ""}" data-rb-tab="${i}" title="${escapeHtml(displayCharName(m.character))}">
          <img src="${escapeHtml(characterDb[m.character] || "")}" alt="" />
        </button>`
    )
    .join("");
  const otherTab = `<button type="button" class="rb-tray-tab is-text${rb.trayTab === "other" ? " is-on" : ""}" data-rb-tab="other">${escapeHtml(t("rotations.other"))}</button>`;

  let cards = [];
  const groupAt = {};
  if (rb.trayTab === "other") {
    groupAt[0] = t("rotations.actionCards");
    groupAt[RB_ACTION_CARDS.length] = t("rotations.energyCards");
    cards = [...RB_ACTION_CARDS, ...RB_ENERGY_CARDS].map((src) => ({ special: src }));
  } else {
    const m = members[rb.trayTab];
    cards = guideSkillsFor(m.character).map((skill) => rbCardFor(resolveCharacterName(m.character) || m.character, skill));
  }
  const cardsHtml = cards
    .map((card, i) => {
      const on = rb.armed && rbSameCard(rb.armed, card);
      const group = groupAt[i] ? `<span class="rb-tray-group">${escapeHtml(groupAt[i])}</span>` : "";
      return `${group}<button type="button" class="rb-tray-card${on ? " is-armed" : ""}" data-rb-card="${i}">${rotationCardHtml(card, "")}</button>`;
    })
    .join("");
  rb.trayCards = cards;

  const hint = rb.armed
    ? `<span class="rb-tray-hint is-armed">${escapeHtml(t("rotations.placing"))}</span>
       <button type="button" class="rb-icon" data-rb="disarm" title="${escapeHtml(t("action.cancel"))}" aria-label="${escapeHtml(t("action.cancel"))}">×</button>`
    : `<span class="rb-tray-hint">${escapeHtml(t("rotations.trayHint"))}</span>`;

  return `
    <div class="rb-tray">
      <div class="rb-tray-head">
        <div class="rb-tray-tabs">${tabs}${otherTab}</div>
        <div class="rb-tray-msg">${hint}</div>
      </div>
      <div class="rb-tray-cards" style="--rot-scale: 0.62">${cardsHtml || `<span class="builds-muted">${escapeHtml(t("builds.noData"))}</span>`}</div>
    </div>`;
}

function rbSelectedSlot(rotation) {
  const rounds = rotationRounds(rotation);
  const round = rounds[rb.sel.r];
  const slot = round && Array.isArray(round.slots) ? round.slots[rb.sel.s] : null;
  if (!slot) {
    rb.sel = null;
    return null;
  }
  return { round, slot };
}

function rbSlotToolsHtml(slot) {
  const type = rbSlotType(slot);
  const tags = rotationSlotTags(slot);
  const cards = Array.isArray(slot.cards) ? slot.cards.filter(Boolean) : [];
  const first = cards[0];
  const isSkill = first && !first.special;
  const ult = isSkill && rotationCardIsUltimate(first);
  const chip = (attrs, label, on, title = "") =>
    `<button type="button" class="rb-chip${on ? " is-on" : ""}" ${attrs}${title ? ` title="${escapeHtml(title)}"` : ""} aria-pressed="${on ? "true" : "false"}">${label}</button>`;
  const seg = RB_SLOT_TYPES.map(
    (opt) => `<button type="button" class="rb-seg-btn${type === opt.key || (opt.key === "or3" && type === "double_or") ? " is-on" : ""}" data-rb-type="${opt.key}">${opt.label}</button>`
  ).join("");
  const tagChips = RB_TAGS.map((tag) =>
    chip(`data-rb-tag="${tag.key}"`, escapeHtml(tag.label || t("rotations.customTag")), tags.includes(tag.key))
  ).join("");
  const tagText = tags.includes("custom")
    ? `<input type="text" class="rb-tagtext" maxlength="24" value="${escapeHtml(slot.tagText || "")}" placeholder="${escapeHtml(t("rotations.tagTextPh"))}" aria-label="${escapeHtml(t("rotations.tagTextPh"))}" />`
    : "";
  const isOrType = type === "or" || type === "or3" || type === "double_or";
  const orNeed = type === "or3" || type === "double_or" ? 3 : 2;
  const cardChips = [
    isSkill ? chip(`data-rb="ultimate"`, escapeHtml(t("rotations.ultimate")), ult) : "",
    // Ramona is the one surface the editor's card panel offers (Ramona Ultimate is hidden there).
    first ? chip(`data-rb-surface="ramona"`, "Ramona", first.surface === "ramona", t("rotations.surfaceHint")) : "",
    isOrType && cards.length > 1 ? chip(`data-rb="swap"`, `⇄ ${escapeHtml(t("rotations.swap"))}`, false) : "",
    cards.length ? chip(`data-rb="empty"`, escapeHtml(t("rotations.emptySlot")), false) : "",
  ].join("");
  const note = isOrType && cards.length < orNeed ? `<span class="rb-tools-note">${escapeHtml(t("rotations.orHint"))}</span>` : "";
  const icon = (action, label, glyph, extra = "") =>
    `<button type="button" class="rb-icon${extra}" data-rb="${action}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${glyph}</button>`;
  const trash = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/></svg>`;
  return `
    <div class="rb-tray is-tools">
      <div class="rb-tools">
        <div class="rb-tools-group">
          <span class="rb-tools-label">${escapeHtml(t("rotations.slotGroup"))}</span>
          <div class="rb-seg" role="group">${seg}</div>
        </div>
        <div class="rb-tools-group">
          <span class="rb-tools-label">${escapeHtml(t("rotations.tagGroup"))}</span>
          <div class="rb-chips">${tagChips}${tagText}</div>
        </div>
        ${
          cardChips
            ? `<div class="rb-tools-group">
                 <span class="rb-tools-label">${escapeHtml(t("rotations.cardGroup"))}</span>
                 <div class="rb-chips">${cardChips}</div>
               </div>`
            : ""
        }
        <div class="rb-tools-end">
          ${icon("left", t("rotations.moveLeft"), "◀")}
          ${icon("right", t("rotations.moveRight"), "▶")}
          ${icon("delete-slot", t("rotations.deleteSlot"), trash, " is-danger")}
          <button type="button" class="btn btn-primary btn-sm rb-tools-done" data-rb="deselect">${escapeHtml(t("action.done"))}</button>
        </div>
      </div>
      ${note}
    </div>`;
}

/* ---------------- card callouts (round.annotations) ---------------- */

const RB_NOTE_STYLES = [
  { key: "bracket", label: "rotations.styleBracket" },
];

/** A callout's card span, clamped to the round's slots. */
function rbNoteSpan(round, i) {
  const notes = Array.isArray(round && round.annotations) ? round.annotations : [];
  const note = notes[i];
  if (!note) return null;
  const last = Math.max(0, (Array.isArray(round.slots) ? round.slots.length : 1) - 1);
  const from = Math.max(0, Math.min(last, Number(note.from) || 0));
  const to = Math.max(from, Math.min(last, Number(note.to) || 0));
  return { from, to };
}

/** The text a callout shows in the current language (callouts may be a plain string or { en, cn, vi }). */
function rbNoteText(note) {
  return String(localizeText(note && note.text) || "");
}

/** The callouts under a round, in the plan view's own markup so its connector drawing applies. */
function rbNotesHtml(round, r) {
  const notes = Array.isArray(round.annotations) ? round.annotations : [];
  if (!notes.length) return "";
  return `<div class="rot-annotations rb-notes-box">
      <svg class="rot-annotation-rail" aria-hidden="true"></svg>
      ${notes
        .map((note, i) => {
          const span = rbNoteSpan(round, i);
          const style = "bracket";
          const text = rbNoteText(note).trim();
          const on = rb.note && rb.note.r === r && rb.note.i === i;
          return `<div class="rot-annotation is-${style}${on ? " is-editing" : ""}${text ? "" : " is-blank"}" data-from="${span.from}" data-to="${span.to}" data-style="${style}" data-rb-note="${i}" data-r="${r}" role="button" tabindex="0">
              <span class="rot-annotation-text">${escapeHtml(text || t("rotations.notePh"))}</span>
            </div>`;
        })
        .join("")}
    </div>`;
}

function rbNoteToolsHtml(round, i) {
  const note = round.annotations[i];
  const span = rbNoteSpan(round, i);
  const pickHint = rb.notePick === 1 ? t("rotations.pickFirst") : rb.notePick === 2 ? t("rotations.pickLast") : "";
  const trash = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/></svg>`;
  return `
    <div class="rb-tray is-tools">
      <div class="rb-tools">
        <div class="rb-tools-group rb-note-group">
          <span class="rb-tools-label">${escapeHtml(t("rotations.noteGroup"))}</span>
          <input type="text" class="rb-note-text" maxlength="160" value="${escapeHtml(rbNoteText(note))}" placeholder="${escapeHtml(t("rotations.notePh"))}" aria-label="${escapeHtml(t("rotations.notePh"))}" />
        </div>
        <div class="rb-tools-group">
          <span class="rb-tools-label">${escapeHtml(t("rotations.noteRange", { a: span.from + 1, b: span.to + 1 }))}</span>
          <div class="rb-chips">
            <button type="button" class="rb-chip${rb.notePick ? " is-on" : ""}" data-rb="note-pick" aria-pressed="${rb.notePick ? "true" : "false"}">${escapeHtml(t("rotations.pickCards"))}</button>
          </div>
        </div>
        <div class="rb-tools-end">
          <button type="button" class="rb-icon is-danger" data-rb="note-delete" title="${escapeHtml(t("rotations.deleteNote"))}" aria-label="${escapeHtml(t("rotations.deleteNote"))}">${trash}</button>
          <button type="button" class="btn btn-primary btn-sm rb-tools-done" data-rb="note-done">${escapeHtml(t("action.done"))}</button>
        </div>
      </div>
      ${pickHint ? `<span class="rb-tools-note is-pick">${escapeHtml(pickHint)}</span>` : ""}
    </div>`;
}

/** Adds a callout under round `r`: over the selected slot if it is in this round, else over the whole round. */
function rbAddNote(r) {
  const rotation = rbRotation();
  const round = rotationRounds(rotation)[r];
  const count = round && Array.isArray(round.slots) ? round.slots.length : 0;
  if (!count) return;
  const from = rb.sel && rb.sel.r === r ? rb.sel.s : 0;
  const to = rb.sel && rb.sel.r === r ? rb.sel.s : count - 1;
  const i = Array.isArray(round.annotations) ? round.annotations.length : 0;
  rb.sel = null;
  rb.armed = null;
  rb.note = { r, i };
  rb.notePick = 0;
  rbEdit((rot) => {
    const target = rbRounds(rot)[r];
    if (!Array.isArray(target.annotations)) target.annotations = [];
    target.annotations.push({ from, to, text: "", style: "bracket" });
  });
  requestAnimationFrame(() => document.querySelector("#rotations-detail .rb-note-text")?.focus());
}

function rbEditNote(fn) {
  if (!rb.note) return;
  const { r, i } = rb.note;
  rbEdit((rot) => {
    const round = rbRounds(rot)[r];
    const note = round && Array.isArray(round.annotations) ? round.annotations[i] : null;
    if (note) fn(note, round);
  });
}

/** Keeps callouts on the right cards after slot `s` of a round is deleted. */
function rbShiftNotes(round, s) {
  if (!Array.isArray(round.annotations)) return;
  const count = Array.isArray(round.slots) ? round.slots.length : 0;
  if (!count) {
    delete round.annotations;
    return;
  }
  for (const note of round.annotations) {
    const from = Number(note.from) || 0;
    const to = Number(note.to) || 0;
    note.from = Math.min(count - 1, from > s ? from - 1 : from);
    note.to = Math.max(note.from, Math.min(count - 1, to >= s && to > 0 ? to - 1 : to));
  }
}

/* ---------------- wiring ---------------- */

/** One set of delegated listeners on the builder root: its parts are swapped, the root stays. */
function rbWire(root) {
  root.addEventListener("change", (e) => {
    const el = e.target;
    if (el.classList.contains("rb-name")) {
      const value = el.value.trim() || t("rotations.newName");
      rbEdit((rot) => (rot.name = value), { list: true });
    } else if (el.classList.contains("rb-notes")) {
      rbEdit((rot) => (rot.notes = el.value.trim()));
    } else if (el.classList.contains("rb-note-text") && rb.note) {
      const text = el.value.trim().slice(0, 160);
      rbEditNote((note) => {
        // A callout written in three languages keeps the others; a plain one stays a string.
        if (note.text && typeof note.text === "object") note.text = { ...note.text, [currentLang]: text };
        else note.text = text;
      });
    } else if (el.classList.contains("rb-tagtext") && rb.sel) {
      const { r, s } = rb.sel;
      const text = el.value.trim().slice(0, 24);
      rbEdit((rot) => {
        const slot = rbSlots(rbRounds(rot)[r])[s];
        if (!slot) return;
        if (text) slot.tagText = text;
        else delete slot.tagText;
      });
    } else if (el.dataset.rbPortrait !== undefined) {
      const i = Number(el.dataset.rbPortrait);
      rbEdit((rot) => {
        const members = rbMembers(rot);
        members[i].portrait = Number(el.value) || 0;
        rbSetMembers(rot, members);
      });
    }
  });
  root.addEventListener("click", rbOnClick);
  // The size slider is shared with the plan view (same stored scale).
  root.addEventListener("input", (e) => {
    if (!e.target.classList.contains("rb-scale")) return;
    const value = parseFloat(e.target.value);
    if (!Number.isFinite(value)) return;
    rotationRoundsScale = value;
    try {
      localStorage.setItem(ROTATION_SCALE_STORAGE_KEY, String(value));
    } catch (err) {}
    const box = root.querySelector(".rb-rounds");
    if (box) box.style.setProperty("--rot-scale", String(value));
    const label = root.querySelector(".rb-scale-val");
    if (label) label.textContent = `${Math.round(value * 100)}%`;
    rb.parts.rounds = null; // the cached markup carries the old scale
    fitRotationTagPlates(root);
    drawRotationConnectors(root);
  });
  root.addEventListener("keydown", (e) => {
    const noteEl = e.target.closest && e.target.closest("[data-rb-note]");
    if (noteEl && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      noteEl.click();
    }
  });
}

function rbOnClick(e) {
  const noteEl = e.target.closest("[data-rb-note]");
  if (noteEl) {
    rb.note = { r: Number(noteEl.dataset.r), i: Number(noteEl.dataset.rbNote) };
    rb.notePick = 0;
    rb.sel = null;
    rb.armed = null;
    return rbRender();
  }
  const target = e.target.closest("button");
  if (!target || target.disabled) return;
  const d = target.dataset;

  if (d.rb) return rbAction(d.rb);
  if (d.rbPick) return rbOpenPicker(d.rbPick, Number(d.slot));
  if (d.rbClear !== undefined) {
    const i = Number(d.rbClear);
    return rbEdit((rot) => {
      const members = rbMembers(rot);
      members[i] = { character: "", psychube: "", portrait: 0 };
      rbSetMembers(rot, members);
    }, { list: true });
  }
  if (d.rbTuning) {
    const name = d.rbTuning;
    return rbEdit((rot) => (rot.tuning = rot.tuning === name ? "" : name), { list: true });
  }
  if (d.rbPlaque) {
    const hex = d.rbPlaque;
    if (!RB_TITLE_COLORS.some(([, h]) => h === hex)) return;
    return rbEdit((rot) => (rot.plaqueColor = hex), { list: true });
  }
  if (d.rbArch) {
    const tag = d.rbArch;
    return rbEdit((rot) => {
      const list = Array.isArray(rot.archetypes) ? rot.archetypes : [];
      const exclusive = EXCLUSIVE_ARCHETYPES.includes(tag);
      rot.archetypes = list.includes(tag)
        ? list.filter((x) => x !== tag)
        : [...list.filter((x) => !(exclusive && EXCLUSIVE_ARCHETYPES.includes(x))), tag];
    }, { list: true });
  }
  if (d.rbTab !== undefined) {
    rb.trayTab = d.rbTab === "other" ? "other" : Number(d.rbTab);
    return rbRender();
  }
  if (d.rbCard !== undefined) {
    rb.note = null;
    rb.notePick = 0;
    const card = rb.trayCards && rb.trayCards[Number(d.rbCard)];
    rb.armed = card && !rbSameCard(rb.armed, card) ? card : null;
    return rbRender();
  }
  if (d.rbAdd !== undefined) {
    const r = Number(d.rbAdd);
    const card = rb.armed;
    rb.armed = null;
    rb.sel = null;
    return rbEdit((rot) => {
      const slots = rbSlots(rbRounds(rot)[r]);
      slots.push(card ? { cards: [rbClone(card)] } : { cards: [] });
    });
  }
  if (d.rbRound === "note") return rbAddNote(Number(d.r));
  if (d.rbRound) return rbRoundAction(d.rbRound, Number(d.r));
  if (d.rbNoteStyle) {
    const style = d.rbNoteStyle;
    return rbEditNote((note) => (note.style = style));
  }
  if (d.rbTag && rb.sel) return rbToggleTag(d.rbTag);
  if (d.rbSurface && rb.sel) {
    const key = d.rbSurface;
    const { r, s } = rb.sel;
    return rbEdit((rot) => {
      const card = rbSlots(rbRounds(rot)[r])[s]?.cards?.[0];
      if (!card) return;
      if (card.surface === key) delete card.surface;
      else card.surface = key;
    });
  }
  if (target.classList.contains("rb-slot")) {
    const r = Number(d.r);
    const s = Number(d.s);
    if (rb.note) {
      // While a callout is open, tapping cards sets its span (first, then last).
      if (rb.note.r !== r) return;
      if (rb.notePick === 2) {
        rb.notePick = 0;
        return rbEditNote((note) => {
          const a = Number(note.from) || 0;
          note.from = Math.min(a, s);
          note.to = Math.max(a, s);
        });
      }
      rb.notePick = 2;
      return rbEditNote((note) => {
        note.from = s;
        note.to = s;
      });
    }
    if (rb.armed) {
      const card = rb.armed;
      rb.armed = null;
      return rbEdit((rot) => rbPlace(rbSlots(rbRounds(rot)[r])[s], card));
    }
    rb.sel = rb.sel && rb.sel.r === r && rb.sel.s === s ? null : { r, s };
    return rbRender();
  }
}

function rbAction(name) {
  switch (name) {
    case "undo":
      return rbUndo();
    case "redo":
      return rbRedo();
    case "done":
      return rbClose();
    case "disarm":
      rb.armed = null;
      return rbRender();
    case "panel":
      rb.panel = !rb.panel;
      try {
        localStorage.setItem(RB_PANEL_KEY, rb.panel ? "1" : "0");
      } catch (err) {}
      return rbRender();
    case "deselect":
      rb.sel = null;
      return rbRender();
    case "add-round":
      return rbEdit((rot) => rbRounds(rot).push({ note: "", slots: [] }));
    case "note-pick":
      rb.notePick = rb.notePick ? 0 : 1;
      return rbRender();
    case "note-done":
      rb.note = null;
      rb.notePick = 0;
      return rbRender();
    case "note-delete": {
      const at = rb.note;
      rb.note = null;
      rb.notePick = 0;
      if (!at) return rbRender();
      return rbEdit((rot) => {
        const round = rbRounds(rot)[at.r];
        if (!round || !Array.isArray(round.annotations)) return;
        round.annotations.splice(at.i, 1);
        if (!round.annotations.length) delete round.annotations;
      });
    }
  }

  if (!rb.sel) return;
  const { r, s } = rb.sel;
  const withSlot = (fn) => rbEdit((rot) => fn(rbSlots(rbRounds(rot)[r]), rbSlots(rbRounds(rot)[r])[s]));

  switch (name) {
    case "ultimate":
      return withSlot((slots, slot) => {
        const card = slot.cards && slot.cards[0];
        if (!card) return;
        const isUlt = rotationCardIsUltimate(card);
        const natural = rotationSkillIsUltimate(card.character, card.skill);
        // Only store a frame when it differs from the skill's own shape.
        if (isUlt === natural) card.frame = isUlt ? "normal" : "ultimate";
        else delete card.frame;
      });
    case "swap":
      return withSlot((slots, slot) => {
        if (Array.isArray(slot.cards) && slot.cards.length > 1) {
          slot.cards = [...slot.cards.slice(1), slot.cards[0]];
        }
      });
    case "empty":
      return withSlot((slots, slot) => (slot.cards = []));
    case "left":
    case "right": {
      const to = name === "left" ? s - 1 : s + 1;
      const rotation = rbRotation();
      const len = rotationRounds(rotation)[r]?.slots?.length || 0;
      if (to < 0 || to >= len) return;
      rb.sel = { r, s: to };
      return withSlot((slots) => slots.splice(to, 0, slots.splice(s, 1)[0]));
    }
    case "delete-slot":
      rb.sel = null;
      return rbEdit((rot) => {
        const round = rbRounds(rot)[r];
        rbSlots(round).splice(s, 1);
        rbShiftNotes(round, s);
      });
  }

}

/** Adds or removes a slot tag; the tag lives on the slot, so one slot can carry several. */
function rbToggleTag(key) {
  const { r, s } = rb.sel;
  rbEdit((rot) => {
    const slot = rbSlots(rbRounds(rot)[r])[s];
    if (!slot) return;
    const tags = rotationSlotTags(slot); // folds a legacy "free" / "precast" type into tags
    const next = tags.includes(key) ? tags.filter((x) => x !== key) : [...tags, key];
    if (slot.type === "free" || slot.type === "precast") delete slot.type;
    if (next.length) slot.tags = next;
    else delete slot.tags;
    if (!next.includes("custom")) delete slot.tagText;
  });
  if (key === "custom") {
    requestAnimationFrame(() => document.querySelector("#rotations-detail .rb-tagtext")?.focus());
  }
}

function rbRoundAction(name, r) {
  rb.sel = null;
  rb.note = null;
  rb.notePick = 0;
  rbEdit((rot) => {
    const rounds = rbRounds(rot);
    if (name === "up" && r > 0) rounds.splice(r - 1, 0, rounds.splice(r, 1)[0]);
    if (name === "down" && r < rounds.length - 1) rounds.splice(r + 1, 0, rounds.splice(r, 1)[0]);
    if (name === "copy") rounds.splice(r + 1, 0, rbClone(rounds[r]));
    if (name === "delete") rounds.splice(r, 1);
    if (!rounds.length) rounds.push({ note: "", slots: [] });
  });
}

/* Slot type buttons live in the tools bar; handled here so `rbAction` stays a plain switch. */
document.addEventListener("click", (e) => {
  const btn = e.target.closest("#rotations-detail [data-rb-type]");
  if (!btn || !rb.sel) return;
  const type = btn.dataset.rbType;
  const { r, s } = rb.sel;
  rbEdit((rot) => {
    const slot = rbSlots(rbRounds(rot)[r])[s];
    if (!slot) return;
    if (type === "normal") delete slot.type;
    else slot.type = type;
    const keep = type === "or3" || type === "double_or" ? 3 : type === "or" ? 2 : 1;
    if (Array.isArray(slot.cards) && slot.cards.length > keep) slot.cards = slot.cards.slice(0, keep);
  });
});

document.addEventListener("keydown", (e) => {
  if (!rb.uid || typeof activeBoard === "undefined" || activeBoard !== "rotations") return;
  if (rb.picker) {
    if (e.key === "Escape") rbClosePicker();
    return;
  }
  const tag = (e.target && e.target.tagName) || "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  const key = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && key === "z" && !e.shiftKey) {
    e.preventDefault();
    rbUndo();
  } else if ((e.ctrlKey || e.metaKey) && (key === "y" || (key === "z" && e.shiftKey))) {
    e.preventDefault();
    rbRedo();
  } else if (e.key === "Escape" && (rb.armed || rb.sel || rb.note)) {
    rb.armed = null;
    rb.sel = null;
    rb.note = null;
    rb.notePick = 0;
    rbRender();
  } else if ((e.key === "Delete" || e.key === "Backspace") && rb.sel) {
    e.preventDefault();
    rbAction("delete-slot");
  }
});

/* ---------------- character / psychube picker ---------------- */

function rbOpenPicker(kind, slot) {
  rb.picker = { kind, slot };
  const modal = document.getElementById("rb-picker-modal");
  if (!modal) return;
  const title = document.getElementById("rb-picker-title");
  if (title) title.textContent = t(kind === "character" ? "rotations.pickCharacter" : "rotations.pickPsychube");
  const search = document.getElementById("rb-picker-search");
  if (search) {
    search.value = "";
    search.placeholder = t(kind === "character" ? "rotations.searchCharacter" : "tierlist.searchPsychube");
  }
  rbRenderPicker();
  modal.style.display = "flex";
  if (search && !guideIsStacked()) search.focus();
}

function rbClosePicker() {
  rb.picker = null;
  const modal = document.getElementById("rb-picker-modal");
  if (modal) modal.style.display = "none";
}

function rbRecommendedPsychubeRanks(slotIndex) {
  const ranks = new Map();
  const rot = rbRotation();
  const members = rot ? rbMembers(rot) : [];
  const rawChar = members[slotIndex]?.character || "";
  if (!rawChar || typeof buildsData !== "object" || !buildsData) return ranks;
  const canonical = typeof resolveCharacterName === "function" ? resolveCharacterName(rawChar) || rawChar : rawChar;
  const build = buildsData[canonical] || buildsData[rawChar];
  const list = Array.isArray(build?.psychubes) ? build.psychubes : [];
  list.forEach((entry, idx) => {
    const name = typeof entry === "string" ? entry : entry && entry.name;
    if (!name) return;
    const norm = String(name).trim().toLowerCase();
    if (norm && !ranks.has(norm)) ranks.set(norm, idx);
  });
  return ranks;
}

function rbPickerItems(kind) {
  if (kind === "character") {
    const hideFuture = typeof isCnEnabled === "function" && !isCnEnabled("rotations");
    return guideCharacterNames()
      .filter((name) => !(hideFuture && futureSightChars.has(name)))
      .map((name) => ({
        value: name,
        label: displayCharName(name),
        search: `${name} ${displayCharName(name)}`.toLowerCase(),
        img: characterDb[name] || "",
        rarity: getCharacterRarity(name),
      }));
  }
  const recRanks = rb.picker ? rbRecommendedPsychubeRanks(rb.picker.slot) : new Map();
  const rankOf = (chube) => {
    const n = String(chube?.name || "").trim().toLowerCase();
    return recRanks.has(n) ? recRanks.get(n) : Infinity;
  };
  return Object.keys(psychubeDb)
    .map((key) => ({ key, chube: psychubeDb[key] }))
    .filter(({ chube }) => chube && chube.name)
    .sort((a, b) => {
      const ra = rankOf(a.chube);
      const rb2 = rankOf(b.chube);
      if (ra !== rb2) return ra - rb2;
      return (Number(b.chube.rarity) - Number(a.chube.rarity)) || (Number(b.chube.id) - Number(a.chube.id));
    })
    .map(({ key, chube }) => ({
      value: chube.name,
      label: psychubeName(key),
      search: `${chube.name} ${chube.nameCn || ""} ${psychubeName(key)}`.toLowerCase(),
      img: chube.iconUrl,
      rarity: Number(chube.rarity),
      recommended: rankOf(chube) !== Infinity,
    }));
}

function rbRenderPicker() {
  const grid = document.getElementById("rb-picker-grid");
  if (!grid || !rb.picker) return;
  const query = (document.getElementById("rb-picker-search")?.value || "").trim().toLowerCase();
  const items = rbPickerItems(rb.picker.kind).filter((item) => !query || item.search.includes(query));
  const none =
    rb.picker.kind === "psychube"
      ? `<button type="button" class="rb-pick is-none" data-value=""><span class="rb-pick-img"></span><span class="rb-pick-name">${escapeHtml(t("rotations.noPsychube"))}</span></button>`
      : "";
  grid.innerHTML =
    none +
    items
      .map(
        (item) => `<button type="button" class="rb-pick${item.recommended ? " is-recommended" : ""}" data-value="${escapeHtml(item.value)}" title="${escapeHtml(item.label)}" style="--rb-rarity:${rarityColor(item.rarity)}">
            ${item.recommended ? `<span class="rb-pick-rec" aria-hidden="true">★</span>` : ""}
            <span class="rb-pick-img"><img src="${escapeHtml(item.img)}" alt="" loading="lazy" /></span>
            <span class="rb-pick-name">${escapeHtml(item.label)}</span>
          </button>`
      )
      .join("");
}

function rbPickValue(value) {
  const picker = rb.picker;
  rbClosePicker();
  if (!picker) return;
  const i = picker.slot;
  rbEdit((rot) => {
    const members = rbMembers(rot);
    if (picker.kind === "character") {
      const prev = members[i].character;
      members[i] = { character: value, psychube: prev === value ? members[i].psychube : "", portrait: prev === value ? members[i].portrait : 0 };
    } else {
      members[i].psychube = value;
    }
    rbSetMembers(rot, members);
  }, { list: true });
  if (picker.kind === "character") {
    const shown = rbMembers(rbRotation() || {}).filter((m) => m.character);
    const at = shown.findIndex((m) => m.character === value);
    if (at >= 0) {
      rb.trayTab = at;
      rbRender();
    }
  }
}

/* ---------------- export / import ---------------- */

function rbFileName(rotation) {
  const base = String(rotation.id || rotation.name || "rotation")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${base || "rotation"}.rotation.json`;
}

function rbExport(rotation) {
  const payload = { kind: RB_FILE_KIND, version: 1, exportedAt: new Date().toISOString(), rotation: rbStrip(rotation) };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = rbFileName(rotation);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Every rotation a file may carry: the export file, a bare rotation, a list, or a whole rotations.json. */
function rbReadTransfer(data) {
  if (!data || typeof data !== "object") return [];
  if (data.kind === RB_FILE_KIND && data.rotation) return [data.rotation];
  if (Array.isArray(data)) return data.flatMap(rbReadTransfer);
  if (Array.isArray(data.rotations)) return data.rotations;
  if (Array.isArray(data.rounds) || Array.isArray(data.turns) || Array.isArray(data.members)) return [data];
  return [];
}

function rbText(value, max) {
  if (typeof value === "string") return value.slice(0, max);
  if (value && typeof value === "object") {
    const out = {};
    for (const lang of ["en", "cn", "vi"]) if (typeof value[lang] === "string") out[lang] = value[lang].slice(0, max);
    return Object.keys(out).length ? out : "";
  }
  return "";
}

function rbCleanCard(card) {
  if (!card || typeof card !== "object") return null;
  const out = {};
  for (const key of RB_CARD_KEYS) if (card[key] !== undefined) out[key] = card[key];
  if (out.special !== undefined && !(typeof out.special === "string" && RB_ART_PATH.test(out.special))) return null;
  if (out.icon !== undefined && !(typeof out.icon === "string" && RB_ART_PATH.test(out.icon))) delete out.icon;
  if (!out.special) {
    const name = resolveCharacterName(String(out.character || ""));
    if (!name) return null;
    out.character = name;
    out.skill = Number(out.skill) || 1;
  }
  if (out.frame !== undefined && !["normal", "ultimate"].includes(out.frame)) delete out.frame;
  if (out.preferred !== undefined) out.preferred = !!out.preferred;
  if (out.surface !== undefined && !(typeof out.surface === "string" && rotationCardSurface(out.surface))) delete out.surface;
  return out;
}

function rbCleanSpan(list, max) {
  return (Array.isArray(list) ? list : []).slice(0, max).map((n) => ({
    from: Math.max(0, Number(n && n.from) || 0),
    to: Math.max(0, Number(n && n.to) || 0),
    text: rbText(n && n.text, 300),
    style: "bracket",
  }));
}

/** Rewrites an imported rotation against this site's data; returns { rotation, dropped }. */
function rbNormalize(raw) {
  let dropped = 0;
  const members = (Array.isArray(raw.members) ? raw.members : []).slice(0, 4).map((m) => {
    const name = resolveCharacterName(typeof m === "string" ? m : (m && m.character) || "");
    if (!name || !characterDb[name]) {
      if (m) dropped++;
      return null;
    }
    const out = { character: name, psychube: typeof m === "object" && typeof m.psychube === "string" ? m.psychube.slice(0, 120) : "" };
    const portrait = Number(m && m.portrait);
    if (portrait >= 1 && portrait <= 5) out.portrait = Math.round(portrait);
    return out;
  }).filter(Boolean);

  const knownTypes = ["normal", "or", "double_or", "or3", "lb", "text", "tuning", "free", "precast"];
  const rounds = rotationRounds(raw).slice(0, 60).map((round) => ({
    note: rbText(round && round.note, 300),
    slots: (Array.isArray(round && round.slots) ? round.slots : []).slice(0, 30).map((slot) => {
      const out = {};
      if (slot && knownTypes.includes(slot.type) && slot.type !== "normal") out.type = slot.type;
      out.cards = (Array.isArray(slot && slot.cards) ? slot.cards : []).slice(0, 3).map(rbCleanCard).filter(Boolean);
      const tags = (Array.isArray(slot && slot.tags) ? slot.tags : []).filter((x) => ["ap-free", "precast", "custom"].includes(x));
      if (tags.length) out.tags = tags;
      if (slot && typeof slot.tagText === "string") out.tagText = slot.tagText.slice(0, 40);
      if (slot && typeof slot.text === "string") out.text = slot.text.slice(0, 200);
      return out;
    }),
    ...(Array.isArray(round && round.annotations) && round.annotations.length ? { annotations: rbCleanSpan(round.annotations, 12) } : {}),
  }));

  const rotation = {
    id: rbNewId(),
    name: String(raw.name || raw.id || t("rotations.newName")).slice(0, 80),
    archetypes: (Array.isArray(raw.archetypes) ? raw.archetypes : []).filter((x) => ROTATION_ARCHETYPES.includes(x)),
    tuning: RB_TUNINGS.includes(raw.tuning) ? raw.tuning : "",
    members,
    notes: rbText(raw.notes, 2000),
    rounds: rounds.length ? rounds : [{ note: "", slots: [] }],
  };
  if (/^#[0-9a-f]{6}$/i.test(String(raw.plaqueColor || ""))) rotation.plaqueColor = raw.plaqueColor;
  if (Array.isArray(raw.roundNotes) && raw.roundNotes.length) rotation.roundNotes = rbCleanSpan(raw.roundNotes, 12);
  return { rotation, dropped };
}

async function rbImportFiles(files) {
  let added = 0;
  let dropped = 0;
  let failed = 0;
  let lastUid = null;
  for (const file of Array.from(files || [])) {
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error("too big");
      const list = rbReadTransfer(JSON.parse(await file.text()));
      if (!list.length) throw new Error("empty");
      for (const raw of list.slice(0, 100)) {
        if (!raw || typeof raw !== "object") continue;
        const result = rbNormalize(raw);
        dropped += result.dropped;
        lastUid = rbAddCustom(result.rotation);
        added++;
      }
    } catch (err) {
      failed++;
    }
  }
  if (added) {
    let message = t("rotations.imported", { n: added });
    if (dropped) message += ` ${t("rotations.importDropped", { n: dropped })}`;
    showToast(message);
    openRotationDetail(lastUid);
    rbRenderList();
  } else if (failed) {
    showToast(t("rotations.importFailed"));
  }
}

/* ---------------- plan view actions ---------------- */

/**
 * Called from renderRotationsDetail after a plan is drawn: puts Edit / Export /
 * Duplicate above it. A preset offers "Copy & edit", because presets are read-only.
 */
function rbDecoratePlan(host, rotation) {
  host.classList.remove("is-building");
  const bar = document.createElement("div");
  bar.className = "rb-plan-actions";
  const buttons = rotation.isCustom
    ? [
        ["edit", "✎ " + t("rotations.edit"), "btn-primary"],
        ["duplicate", t("rotations.duplicate"), "btn-secondary"],
        ["share", "🔗 " + t("rotations.shareLink"), "btn-secondary"],
        ["compare", "⇄ " + t("rotations.compare"), "btn-secondary"],
        ["png", "⤓ " + t("rotations.exportPng"), "btn-secondary"],
        ["export", "⤓ " + t("rotations.exportFile"), "btn-secondary"],
      ]
    : [
        ["copy", "✎ " + t("rotations.copyToEdit"), "btn-secondary"],
        ["compare", "⇄ " + t("rotations.compare"), "btn-secondary"],
        ["png", "⤓ " + t("rotations.exportPng"), "btn-secondary"],
        ["export", "⤓ " + t("rotations.exportFile"), "btn-secondary"],
      ];
  bar.innerHTML = buttons
    .map(([key, label, cls]) => `<button type="button" class="btn ${cls} btn-sm" data-rb-plan="${key}">${escapeHtml(label)}</button>`)
    .join("");
  bar.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-rb-plan]");
    if (!btn) return;
    const key = btn.dataset.rbPlan;
    if (key === "edit") rbOpen(rotation.uid);
    else if (key === "duplicate") rbDuplicate(rotation, { edit: false });
    else if (key === "copy") rbDuplicate(rotation, { edit: true });
    else if (key === "export") rbExport(rotation);
    else if (key === "share" && typeof rtCopyShareLink === "function") rtCopyShareLink(btn, rotation);
    else if (key === "png" && typeof rtExportPng === "function") rtExportPng(rotation, btn);
    else if (key === "compare" && typeof rtOpenCompare === "function") rtOpenCompare(host, rotation);
  });
  host.insertBefore(bar, host.firstChild);
}

/* ---------------- toolbar + picker wiring ---------------- */

function setupRotationBuilder() {
  const create = document.getElementById("rotations-create-btn");
  if (create) create.addEventListener("click", rbCreate);
  window.addEventListener("resize", rbFitPanel);

  const importBtn = document.getElementById("rotations-import-btn");
  const importInput = document.getElementById("rotations-import-input");
  if (importBtn && importInput) {
    importBtn.addEventListener("click", () => importInput.click());
    importInput.addEventListener("change", async () => {
      await rbImportFiles(importInput.files);
      importInput.value = "";
    });
  }

  const modal = document.getElementById("rb-picker-modal");
  if (modal) {
    modal.addEventListener("click", (e) => {
      if (e.target === modal) return rbClosePicker();
      const pick = e.target.closest(".rb-pick");
      if (pick) rbPickValue(pick.dataset.value || "");
    });
  }
  // Searching or adding presets is a fresh list again, so its cards may animate.
  document.addEventListener(
    "input",
    (e) => {
      if (e.target && e.target.id === "rotations-search") document.getElementById("rotations-list")?.classList.remove("is-quiet");
    },
    true
  );

  const close = document.getElementById("rb-picker-close");
  if (close) close.addEventListener("click", rbClosePicker);
  const search = document.getElementById("rb-picker-search");
  if (search) search.addEventListener("input", rbRenderPicker);
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setupRotationBuilder);
else setupRotationBuilder();
