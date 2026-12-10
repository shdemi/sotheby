/**
 * Rotation tools (the Rotations board): share links for the user's own rotations,
 * favourites and pins, the PNG export, the "my characters" filter, the AP count and
 * the side-by-side compare. Loaded after app.js and rotation-builder.js; classic
 * script, shares their globals.
 */

/* ---------------- 1. share links ----------------
 * A preset is shared by its id (`/sim?r=<id>`). A rotation the user built has no id
 * on the server, so the whole rotation travels in the link's hash:
 * `/sim?lang=en#rc=<code>`. The code is the stripped rotation as JSON, deflated
 * ("z" prefix) when the browser has CompressionStream, else plain ("j"), then
 * base64url. The hash never reaches a server, so nothing is stored anywhere. */

const RT_SHARE_PREFIX = "rc=";
const RT_OPEN_KEY = "r1999_rotation_open_v1";

function rtB64url(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function rtFromB64url(text) {
  const clean = String(text || "").replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(clean + "===".slice((clean.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function rtPipe(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

/** The share code of a rotation: the stored plan, without ids or list bookkeeping. */
async function rotationShareCode(rotation) {
  const plain = rbStrip(rotation);
  delete plain.id;
  const raw = new TextEncoder().encode(JSON.stringify(plain));
  if (typeof CompressionStream === "function") {
    try {
      return "z" + rtB64url(await rtPipe(raw, new CompressionStream("deflate-raw")));
    } catch (e) {
      // Fall through to the plain form.
    }
  }
  return "j" + rtB64url(raw);
}

/** A rotation back from its code, cleaned like an imported file (rbNormalize). */
async function rotationFromShareCode(code) {
  const text = String(code || "").trim();
  if (!text) return null;
  const body = rtFromB64url(text.slice(1));
  const bytes = text[0] === "z" ? await rtPipe(body, new DecompressionStream("deflate-raw")) : body;
  const data = JSON.parse(new TextDecoder().decode(bytes));
  const result = data && typeof data === "object" ? rbNormalize(data) : null;
  return result ? result.rotation : null;
}

async function rotationShareUrl(rotation) {
  const code = await rotationShareCode(rotation);
  return `${window.location.origin}/sim?lang=${encodeURIComponent(currentLang)}#${RT_SHARE_PREFIX}${code}`;
}

/** The code in this page's hash, or "". */
function rtShareCodeInHash() {
  const hash = String(window.location.hash || "").replace(/^#/, "");
  return hash.startsWith(RT_SHARE_PREFIX) ? hash.slice(RT_SHARE_PREFIX.length) : "";
}

/** The /sim page: a shared rotation replaces the default view. */
async function rtApplySharedRotation(sim) {
  const code = rtShareCodeInHash();
  if (!code) return sim;
  try {
    const rotation = await rotationFromShareCode(code);
    if (rotation) return { ...sim, mode: "rotation", rotation, shared: true };
  } catch (e) {
    console.warn("Could not read the shared rotation", e);
  }
  return sim;
}

/** "Save to my rotations" on the /sim page: adds a copy, then opens it in the app. */
function rtSaveSharedRotation(rotation) {
  const copy = rbClone(rotation);
  copy.id = rbNewId();
  const uid = rbAddCustom(copy);
  try {
    sessionStorage.setItem(RT_OPEN_KEY, uid);
  } catch (e) {}
  return uid;
}

/** After "Save to my rotations", the app opens on that rotation once. */
function rtOpenSavedRotation() {
  let uid = "";
  try {
    uid = sessionStorage.getItem(RT_OPEN_KEY) || "";
    sessionStorage.removeItem(RT_OPEN_KEY);
  } catch (e) {}
  if (!uid || !rotationEntry(uid)) return;
  openRotationsModal();
  openRotationDetail(uid);
}

/** Copies the share link of the user's own rotation; the button shows the outcome. */
async function rtCopyShareLink(button, rotation) {
  const label = button.textContent;
  let ok = false;
  try {
    ok = await guideCopyText(await rotationShareUrl(rotation));
  } catch (e) {
    ok = false;
  }
  button.textContent = ok ? t("rotations.linkCopied") : t("builds.copyFailed");
  button.classList.toggle("is-done", ok);
  setTimeout(() => {
    button.textContent = label;
    button.classList.remove("is-done");
  }, 1600);
}

/* ---------------- 2. search, filters and sort ----------------
 * The toolbar filter keeps one Set (rotationArchetypeFilter). Team types go in as
 * they are; the extra rows added here put title colours in as "h:#HEX" and
 * characters as "c:<name>", so the menu's own Clear and count cover them too. */

const RT_SORT_KEY = "r1999_rotation_sort_v1";
const RT_OWNED_VALUE = "o:owned";
const RT_SORTS = ["default", "newest", "name"];
let rtSort = (() => {
  try {
    return localStorage.getItem(RT_SORT_KEY) || "default";
  } catch (e) {
    return "default";
  }
})();

/** Does a rotation pass the toolbar filter? Any ticked team type, any ticked colour, every ticked character. */
function rtFilterMatch(rotation, active) {
  if (!active || !active.size) return true;
  const types = [];
  const hues = [];
  const chars = [];
  active.forEach((value) => {
    if (value === RT_OWNED_VALUE) return;
    if (value.startsWith("h:")) hues.push(value.slice(2));
    else if (value.startsWith("c:")) chars.push(value.slice(2));
    else types.push(value);
  });
  if (types.length && !rotationArchetypes(rotation).some((tag) => types.includes(tag))) return false;
  if (hues.length && !hues.includes(rotationPlaqueColor(rotation).toUpperCase())) return false;
  if (chars.length) {
    const names = rotationMembers(rotation).map((m) => m.character);
    if (!chars.every((name) => names.includes(name))) return false;
  }
  if (active.has(RT_OWNED_VALUE) && rtOwnedReady() && rtMissing(rotation).length) return false;
  return true;
}

/** When an entry joined the list, read off its uid (both kinds carry a base-36 Date.now()). */
function rtEntryTime(rotation) {
  const uid = String((rotation && rotation.uid) || "");
  let m = /^preset-.*-([0-9a-z]{6,})$/.exec(uid);
  if (m) return parseInt(m[1], 36) || 0;
  m = /my-([0-9a-z]{8})/.exec(uid);
  return m ? parseInt(m[1], 36) || 0 : 0;
}

/** The list in the chosen order. "default" is the user's own list order. */
function rtSortRotations(list) {
  const rows = list.map((rotation, index) => ({ rotation, index }));
  const byName = (a, b) =>
    String(a.rotation.name || a.rotation.id || "").localeCompare(String(b.rotation.name || b.rotation.id || ""), undefined, { sensitivity: "base" });
  rows.sort((a, b) => {
    const pin = typeof rtPinRank === "function" ? rtPinRank(a.rotation) - rtPinRank(b.rotation) : 0;
    if (pin) return pin;
    if (rtSort === "newest") return rtEntryTime(b.rotation) - rtEntryTime(a.rotation) || a.index - b.index;
    if (rtSort === "name") return byName(a, b) || a.index - b.index;
    if (rtSort === "fav" && typeof rtIsFavourite === "function") {
      return Number(rtIsFavourite(b.rotation)) - Number(rtIsFavourite(a.rotation)) || a.index - b.index;
    }
    return a.index - b.index;
  });
  return rows.map((row) => row.rotation);
}

/** The sort menu in the list head; its labels follow the language. */
function rtSyncSort() {
  const select = document.getElementById("rotations-sort");
  if (!select) return;
  const sorts = typeof rtIsFavourite === "function" ? [...RT_SORTS, "fav"] : RT_SORTS;
  if (!sorts.includes(rtSort)) rtSort = "default";
  const keys = { default: "rotations.sortDefault", newest: "rotations.sortNewest", name: "rotations.sortName", fav: "rotations.sortFav" };
  const html = sorts.map((key) => `<option value="${key}"${key === rtSort ? " selected" : ""}>${escapeHtml(t(keys[key]))}</option>`).join("");
  if (select.dataset.html !== html) {
    select.innerHTML = html;
    select.dataset.html = html;
  }
  select.value = rtSort;
  select.title = t("rotations.sort");
  select.setAttribute("aria-label", t("rotations.sort"));
  if (!select.dataset.wired) {
    select.dataset.wired = "1";
    select.addEventListener("change", () => {
      rtSort = select.value;
      try {
        localStorage.setItem(RT_SORT_KEY, rtSort);
      } catch (e) {}
      const list = document.getElementById("rotations-list");
      if (list) list.classList.add("is-quiet");
      renderRotations();
    });
  }
}

/** Title colour and character rows under the team types in the toolbar filter. */
function rtDecorateRotationFilters() {
  rtSyncSort();
  const host = document.getElementById("rotations-filters");
  const menu = host && host.querySelector(".timeline-filter-menu");
  if (!menu) return;
  const active = rotationArchetypeFilter;

  const names = [];
  rotationEntries().forEach((rotation) =>
    rotationMembers(rotation).forEach((m) => {
      if (m.character && !names.includes(m.character)) names.push(m.character);
    })
  );
  names.sort((a, b) => displayCharName(a).localeCompare(displayCharName(b)));
  // A ticked character that left the list can no longer be unticked, so drop it.
  [...active].forEach((value) => {
    if (value.startsWith("c:") && !names.includes(value.slice(2))) active.delete(value);
  });

  const colours = (typeof RB_TITLE_COLORS !== "undefined" ? RB_TITLE_COLORS : [])
    .map(
      ([key, hex]) => `<label class="rt-filter-hue" title="${escapeHtml(t(`afflatus.${key}`))}">
        <input type="checkbox" value="h:${hex}" />
        <span class="rt-filter-swatch" style="background:${hex}"></span><span>${escapeHtml(t(`afflatus.${key}`))}</span>
      </label>`
    )
    .join("");
  const faces = names
    .map(
      (name) => `<label class="rt-filter-face" title="${escapeHtml(displayCharName(name))}">
        <input type="checkbox" value="c:${escapeHtml(name)}" />
        <img src="${escapeHtml(characterDb[name] || "")}" alt="${escapeHtml(displayCharName(name))}" loading="lazy" />
      </label>`
    )
    .join("");
  const ownedReady = rtOwnedReady();
  if (!ownedReady) active.delete(RT_OWNED_VALUE);
  const html = `
    <div class="rt-filter-row">
      <div class="cn-dropdown-title nav-dropdown-head">${escapeHtml(t("rotations.ownedTitle"))}</div>
      <div class="rt-filter-hues">
        <label class="rt-filter-hue rt-filter-owned${ownedReady ? "" : " is-disabled"}">
          <input type="checkbox" value="${RT_OWNED_VALUE}"${ownedReady ? "" : " disabled"} />
          <span>${escapeHtml(t("rotations.ownedOnly"))}</span>
        </label>
        ${ownedReady ? "" : `<span class="rt-filter-hint">${escapeHtml(t("rotations.ownedHint"))}</span>`}
      </div>
    </div>
    <div class="rt-filter-row">
      <div class="cn-dropdown-title nav-dropdown-head">${escapeHtml(t("rotations.titleColor"))}</div>
      <div class="rt-filter-hues">${colours}</div>
    </div>
    ${
      names.length
        ? `<div class="rt-filter-row">
             <div class="cn-dropdown-title nav-dropdown-head">${escapeHtml(t("rotations.filterChars"))}</div>
             <div class="rt-filter-faces">${faces}</div>
           </div>`
        : ""
    }`;

  let extra = menu.querySelector(".rt-filter-extra");
  if (!extra) {
    extra = document.createElement("div");
    extra.className = "rt-filter-extra";
    menu.insertBefore(extra, menu.querySelector(".rotations-clear"));
  }
  if (extra.dataset.html !== html) {
    extra.innerHTML = html;
    extra.dataset.html = html;
  }
  extra.querySelectorAll("input").forEach((box) => {
    box.checked = active.has(box.value);
  });
  const clear = menu.querySelector(".rotations-clear");
  if (clear) clear.disabled = active.size === 0;
  const label = host.querySelector(".rotation-filter-label");
  if (label) label.textContent = t("rotations.filters") + (active.size ? ` (${active.size})` : "");
}

/* ---------------- 3. favourites and pins ----------------
 * One key per rotation: "p:<presetId>" for a site preset (so a star given in the
 * Presets window follows it into the list), "u:<uid>" for the user's own. Pinned
 * rotations always lead the list and the Presets window, whatever the sort. */

const RT_MARKS_KEY = "r1999_rotation_marks_v1";
const rtMarks = (() => {
  try {
    const raw = JSON.parse(localStorage.getItem(RT_MARKS_KEY) || "{}");
    return {
      fav: new Set(Array.isArray(raw.fav) ? raw.fav.filter((k) => typeof k === "string") : []),
      pin: new Set(Array.isArray(raw.pin) ? raw.pin.filter((k) => typeof k === "string") : []),
    };
  } catch (e) {
    return { fav: new Set(), pin: new Set() };
  }
})();

function rtSaveMarks() {
  try {
    localStorage.setItem(RT_MARKS_KEY, JSON.stringify({ fav: [...rtMarks.fav], pin: [...rtMarks.pin] }));
  } catch (e) {}
}

function rtMarkKey(rotation) {
  if (!rotation) return "";
  if (rotation.isCustom) return `u:${rotation.uid}`;
  const presetId = rotation.presetId || rotation.id;
  return presetId ? `p:${presetId}` : "";
}

function rtIsFavourite(rotation) {
  return rtMarks.fav.has(rtMarkKey(rotation));
}

function rtIsPinned(rotation) {
  return rtMarks.pin.has(rtMarkKey(rotation));
}

/** 0 for a pinned rotation, 1 for the rest: the sorts compare this first. */
function rtPinRank(rotation) {
  return rtIsPinned(rotation) ? 0 : 1;
}

const RT_STAR_SVG = `<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M8 1.6l1.9 4 4.4.5-3.3 3 .9 4.3L8 11.2l-3.9 2.2.9-4.3-3.3-3 4.4-.5z" fill="currentColor"/></svg>`;
const RT_PIN_SVG = `<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M10.6 1.5l3.9 3.9-1.4.5-2.4 2.4.3 3.1-1.3 1.3-2.6-2.6-3.6 3.6-.8-.8 3.6-3.6-2.6-2.6 1.3-1.3 3.1.3 2.4-2.4z" fill="currentColor"/></svg>`;

/** The star and pin buttons on a list or preset card. */
function rtMarksHtml(rotation) {
  const key = rtMarkKey(rotation);
  if (!key) return "";
  const fav = rtMarks.fav.has(key);
  const pin = rtMarks.pin.has(key);
  const favLabel = t(fav ? "rotations.unfavourite" : "rotations.favourite");
  const pinLabel = t(pin ? "rotations.unpin" : "rotations.pin");
  return `<span class="rt-marks">
      <button type="button" class="rt-mark is-pin${pin ? " is-on" : ""}" data-rt-mark="pin" data-rt-key="${escapeHtml(key)}" aria-pressed="${pin}" title="${escapeHtml(pinLabel)}" aria-label="${escapeHtml(pinLabel)}">${RT_PIN_SVG}</button>
      <button type="button" class="rt-mark is-fav${fav ? " is-on" : ""}" data-rt-mark="fav" data-rt-key="${escapeHtml(key)}" aria-pressed="${fav}" title="${escapeHtml(favLabel)}" aria-label="${escapeHtml(favLabel)}">${RT_STAR_SVG}</button>
    </span>`;
}

/** One listener per list: a mark never opens the card it sits on. */
function rtWireMarks(host, rerender) {
  if (!host || host.dataset.rtMarks) return;
  host.dataset.rtMarks = "1";
  host.addEventListener(
    "click",
    (e) => {
      const btn = e.target.closest("[data-rt-mark]");
      if (!btn || !host.contains(btn)) return;
      e.preventDefault();
      e.stopPropagation();
      const set = btn.dataset.rtMark === "pin" ? rtMarks.pin : rtMarks.fav;
      const key = btn.dataset.rtKey;
      if (set.has(key)) set.delete(key);
      else set.add(key);
      rtSaveMarks();
      rerender();
    },
    true
  );
}

/** Presets window: pinned presets first, the rest in the site's order. */
function rtSortPresets(list) {
  return list
    .map((preset, index) => ({ preset, index }))
    .sort((a, b) => rtPinRank(a.preset) - rtPinRank(b.preset) || a.index - b.index)
    .map((row) => row.preset);
}

function rtQuietRenderRotations() {
  const list = document.getElementById("rotations-list");
  if (list) list.classList.add("is-quiet");
  renderRotations();
  renderRotationPresets();
}

function setupRotationTools() {
  rtWireMarks(document.getElementById("rotations-list"), rtQuietRenderRotations);
  rtWireMarks(document.getElementById("rotation-presets-list"), rtQuietRenderRotations);
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setupRotationTools);
else setupRotationTools();

/* ---------------- 4. PNG export ----------------
 * The plan is drawn offscreen at a fixed desktop width with the app's own markup
 * and CSS, then html2canvas takes it. The picture is always the Gray theme: the
 * clone html2canvas renders gets data-theme="gray", so the live page never
 * switches theme. */

const RT_EXPORT_WIDTH = 1100;

function rtSlug(text) {
  return (
    String(text || "rotation")
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 60) || "rotation"
  );
}

async function rtExportPng(rotation, button) {
  if (!rotation || typeof html2canvas !== "function") {
    if (button) button.textContent = t("rotations.exportFailed");
    return;
  }
  const label = button ? button.textContent : "";
  if (button) {
    button.disabled = true;
    button.textContent = t("rotations.exporting");
  }
  const stage = document.createElement("div");
  stage.className = "rotations-detail rt-export-stage";
  const plaqueBg = rotationPlaqueColor(rotation);
  stage.style.setProperty("--rot-plaque-bg", plaqueBg);
  stage.style.setProperty("--rot-tag-color", brightenPlaqueToTagColor(plaqueBg));
  stage.style.width = `${RT_EXPORT_WIDTH}px`;
  stage.innerHTML = `${rotationPlanHtml(rotation, { share: false })}
    <div class="rt-export-foot">sothebymansion.com</div>`;
  // The plan prints at 100% whatever the reader's size slider says.
  stage.querySelectorAll(".rot-scale-control, .rt-ap-limit").forEach((el) => el.remove());
  const rounds = stage.querySelector(".rot-rounds-body") || stage.querySelector(".rot-rounds-column");
  if (rounds) rounds.style.setProperty("--rot-scale", "1");
  document.body.appendChild(stage);

  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    await waitForExportImages(stage);
    fitRotationTuningNotes(stage);
    fitRotationTagPlates(stage);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    drawRotationConnectors(stage);
    if (typeof drawRoundNoteRail === "function") drawRoundNoteRail(stage);

    const maxDim = Math.max(stage.offsetWidth, stage.offsetHeight);
    const scale = maxDim * 2 > 8000 ? Math.max(1, Math.floor((8000 / maxDim) * 100) / 100) : 2;
    const canvas = await html2canvas(stage, {
      backgroundColor: null,
      scale,
      useCORS: true,
      logging: false,
      scrollX: 0,
      scrollY: 0,
      windowWidth: Math.max(window.innerWidth, RT_EXPORT_WIDTH + 100),
      onclone: (clonedDoc) => {
        clonedDoc.documentElement.setAttribute("data-theme", "gray"); // the PNG is always Gray
        clonedDoc.querySelectorAll(".rt-export-stage img").forEach((img) => img.removeAttribute("loading"));
      },
    });
    let blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) blob = await (await fetch(canvas.toDataURL("image/png"))).blob();
    deliverExportBlob(blob, `${rtSlug(rotation.name || rotation.id)}.png`);
    if (button) button.textContent = t("rotations.exportSaved");
  } catch (error) {
    console.error("Rotation PNG export failed", error);
    if (button) button.textContent = t("rotations.exportFailed");
  } finally {
    stage.remove();
    if (button) {
      setTimeout(() => {
        button.textContent = label;
        button.disabled = false;
      }, 1600);
    }
  }
}

/* ---------------- 5. characters I own ----------------
 * Ownership is the Suitcase roster (userRoster[name].owned), the same data the
 * Planner and Team tabs use, so nothing new is stored. Until the user owns at
 * least one character there is nothing to compare against, so nothing is dimmed
 * and the filter stays off. */

function rtOwnedReady() {
  return typeof userRoster === "object" && !!userRoster && Object.values(userRoster).some((c) => c && c.owned);
}

function rtIsMissingChar(name) {
  return rtOwnedReady() && !(userRoster[name] && userRoster[name].owned);
}

/** Team members the user does not own yet (empty while the roster is unused). */
function rtMissing(rotation) {
  if (!rtOwnedReady()) return [];
  return rotationMembers(rotation)
    .map((m) => m.character)
    .filter((name) => name && rtIsMissingChar(name));
}

/** The "missing N" tag on a list card; its title names who. */
function rtMissingTagHtml(rotation) {
  const missing = rtMissing(rotation);
  if (!missing.length) return "";
  const names = missing.map((name) => displayCharName(name)).join(", ");
  return `<span class="rotation-card-tag is-missing" title="${escapeHtml(t("rotations.missingWho", { names }))}">${escapeHtml(
    t("rotations.missing", { n: missing.length })
  )}</span>`;
}

/* ---------------------------------------------------------------------------
 * 6. AP per round
 *
 * Only what a guide already says is counted, using the slot captions the plan
 * draws: an AP slot (normal or OR) costs 1, a "1/4 AP" slot costs 1/4, and a
 * slot tagged AP Free or Precast, an Energy card, a text box or a tuning box
 * costs nothing. How many AP a round gives depends on the team and the stage,
 * so the site claims no fixed number: the user can set a limit, and a round
 * that goes over it is marked. With no limit, the count is just shown. */

const RT_AP_LIMIT_KEY = "r1999_rotation_ap_limit_v1";
const RT_AP_LIMITS = [3, 4, 5, 6, 7, 8];

function rtSlotAp(slot) {
  if (!slot) return 0;
  const type = rotationSlotLayout(slot);
  if (type === "text" || type === "tuning") return 0;
  const tags = rotationSlotTags(slot);
  if (tags.includes("ap-free") || tags.includes("precast")) return 0;
  const cards = Array.isArray(slot.cards) ? slot.cards.filter(Boolean) : [];
  if (cards.length && cards.every((card) => rotationCardIsEnergy(card))) return 0;
  return type === "lb" ? 0.25 : 1;
}

function rtRoundAp(round) {
  const slots = Array.isArray(round && round.slots) ? round.slots : [];
  return slots.reduce((sum, slot) => sum + rtSlotAp(slot), 0);
}

function rtApText(ap) {
  const whole = Math.floor(ap);
  const quarters = Math.round((ap - whole) * 4);
  const frac = quarters ? ["", "¼", "½", "¾"][quarters] : "";
  return whole || !frac ? `${whole}${frac}` : frac;
}

function rtApLimit() {
  try {
    const n = Number(localStorage.getItem(RT_AP_LIMIT_KEY));
    return RT_AP_LIMITS.includes(n) ? n : 0;
  } catch (e) {
    return 0;
  }
}

/** The small "N AP" line under a round's number. */
function rtRoundApHtml(round) {
  const ap = rtRoundAp(round);
  const limit = rtApLimit();
  const over = limit && ap > limit;
  return `<span class="rot-round-ap${over ? " is-over" : ""}" data-ap="${ap}" title="${escapeHtml(
    t("rotations.apTitle")
  )}">${escapeHtml(rtApText(ap))} AP</span>`;
}

/** The AP-per-round picker in the rounds header. */
function rtApLimitHtml() {
  const limit = rtApLimit();
  const options = [`<option value="0">${escapeHtml(t("rotations.apLimitOff"))}</option>`]
    .concat(RT_AP_LIMITS.map((n) => `<option value="${n}"${n === limit ? " selected" : ""}>${n} AP</option>`))
    .join("");
  return `<label class="rt-ap-limit" title="${escapeHtml(t("rotations.apLimitHint"))}">
      <span>${escapeHtml(t("rotations.apLimit"))}</span>
      <select class="rt-ap-limit-select">${options}</select>
    </label>`;
}

/** Re-marks every round on the page when the limit changes; nothing re-renders. */
function rtApplyApLimit(root = document) {
  const limit = rtApLimit();
  root.querySelectorAll(".rot-round-ap").forEach((el) => {
    el.classList.toggle("is-over", !!limit && Number(el.dataset.ap) > limit);
  });
  root.querySelectorAll(".rt-ap-limit-select").forEach((sel) => {
    sel.value = String(limit);
  });
}

function rtWireApLimit(host) {
  host.querySelectorAll(".rt-ap-limit-select").forEach((sel) => {
    sel.addEventListener("change", () => {
      try {
        localStorage.setItem(RT_AP_LIMIT_KEY, sel.value);
      } catch (e) {}
      rtApplyApLimit(document);
    });
  });
}

/* ---------------------------------------------------------------------------
 * 7. Compare two rotations
 *
 * The plan pane splits in two: the open rotation on the left, any other one
 * from the list on the right (stacked on a phone). Each side is a read-only
 * plan at a smaller card size, with the AP count per round, so two teams or two
 * versions of one team can be read round by round. Nothing is stored. */

const RT_COMPARE_SCALE = 0.62;

function rtCompareFill(col, rotation) {
  const plaqueBg = rotationPlaqueColor(rotation);
  col.style.setProperty("--rot-plaque-bg", plaqueBg);
  col.style.setProperty("--rot-tag-color", brightenPlaqueToTagColor(plaqueBg));
  col.innerHTML = rotationPlanHtml(rotation, { share: false });
  col.querySelectorAll(".rot-scale-control, .rt-ap-limit").forEach((el) => el.remove());
  const rounds = col.querySelector(".rot-rounds-body") || col.querySelector(".rot-rounds-column");
  if (rounds) rounds.style.setProperty("--rot-scale", String(RT_COMPARE_SCALE));
  const fit = () => {
    fitRotationTuningNotes(col);
    fitRotationTagPlates(col);
    drawRotationConnectors(col);
    if (typeof drawRoundNoteRail === "function") drawRoundNoteRail(col);
  };
  requestAnimationFrame(fit);
  Promise.resolve(waitForExportImages(col)).then(() => requestAnimationFrame(fit));
}

function rtOpenCompare(host, rotation) {
  const others = rotationEntries().filter((r) => r.uid !== rotation.uid);
  const options = others.length
    ? others.map((r) => `<option value="${escapeHtml(r.uid)}">${escapeHtml(r.name || r.id || "")}</option>`).join("")
    : `<option value="" disabled selected>${escapeHtml(t("rotations.compareNone"))}</option>`;
  host.innerHTML = `<div class="rt-compare">
      <div class="rt-compare-bar">
        <button type="button" class="btn btn-secondary btn-sm" data-rt-compare-close>‹ ${escapeHtml(t("rotations.compareBack"))}</button>
        <label class="rt-compare-with">
          <span>${escapeHtml(t("rotations.compareWith"))}</span>
          <select class="rt-compare-pick"${others.length ? "" : " disabled"}>${options}</select>
        </label>
      </div>
      <div class="rt-compare-grid">
        <div class="rt-compare-col" data-side="a"></div>
        <div class="rt-compare-col" data-side="b"></div>
      </div>
    </div>`;
  host.scrollTop = 0;
  const [colA, colB] = host.querySelectorAll(".rt-compare-col");
  rtCompareFill(colA, rotation);
  const pick = host.querySelector(".rt-compare-pick");
  const showB = () => {
    const other = pick.value ? rotationEntry(pick.value) : null;
    if (other) rtCompareFill(colB, other);
    else colB.innerHTML = guideEmptyState("rotations.compareNone");
  };
  showB();
  pick.addEventListener("change", showB);
  host.querySelector("[data-rt-compare-close]").addEventListener("click", () => renderRotationsDetail());
}
