/*
 * Filter groups shown as dropdowns, in the style of the navbar's.
 *
 * The group in index.html stays the source of truth: a menu row presses the group's own button
 * and copies its state, so the board's code knows nothing about the menu. Phones keep the plain
 * group behind the Filters button, unless `phone` is set.
 */
const FILTER_DROPDOWNS = [
  { group: "filter-ownership-group", title: "filter.ownership" },
  { group: "filter-rarity-group", title: "field.rarity", multi: true },
  { group: "builds-owned-group", title: "filter.ownership", none: "filter.all" },
  { group: "builds-rarity-group", title: "field.rarity", multi: true },
  { group: "builds-afflatus-group", title: "filter.afflatus", multi: true },
  { group: "timeline-style-group", title: "timeline.view", phone: true },
  { group: "timeline-dir-group", title: "timeline.direction", phone: true },
  { group: "roster-filter-rarity-group", title: "field.rarity", multi: true, phone: true },
  { group: "chubes-filter-rarity-group", title: "field.rarity", multi: true, phone: true },
  { group: "team-filter-rarity-group", title: "field.rarity", multi: true, phone: true },
  { group: "team-select-char-filter-group", title: "field.rarity", multi: true, phone: true },
  { group: "team-select-chube-filter-group", title: "field.rarity", multi: true, phone: true },
  { group: "planner-picker-rarity", title: "field.rarity", multi: true, phone: true },
];

function buildFilterDropdown({ group: id, title, multi, none, phone }) {
  const group = document.getElementById(id);
  if (!group) return;
  const buttons = [...group.querySelectorAll("button")];
  const isOn = (btn) => btn.classList.contains("active") || btn.classList.contains("is-active");
  const textOf = (btn) => (btn.dataset.afflatus ? t(`afflatus.${btn.dataset.afflatus}`) : btn.textContent.trim());
  const clear = () => buttons.filter(isOn).forEach((btn) => btn.click());

  const wrap = document.createElement("div");
  wrap.id = `${id}-dropdown`;
  wrap.className = `filter-dropdown${phone ? " on-phone" : ""}`;
  wrap.innerHTML = `
    <button type="button" class="btn btn-secondary lang-dropdown-btn" popovertarget="${id}-menu" aria-haspopup="menu" aria-expanded="false">
      <span class="filter-dropdown-label"></span><span class="dropdown-caret" aria-hidden="true">▾</span>
    </button>
    <div class="lang-dropdown-menu filter-dropdown-menu" id="${id}-menu" popover role="menu">
      <div class="nav-dropdown-head" data-i18n="${title}">${escapeHtml(t(title))}</div>
      <div class="nav-dropdown-body"></div>
    </div>`;
  const watch = new MutationObserver(() => wrap.isConnected && sync());
  const trigger = wrap.querySelector(".lang-dropdown-btn");
  const label = wrap.querySelector(".filter-dropdown-label");
  const menu = wrap.querySelector(".filter-dropdown-menu");
  const head = wrap.querySelector(".nav-dropdown-head");
  const body = wrap.querySelector(".nav-dropdown-body");

  const addRow = (role, className, onPress) => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = `lang-dropdown-item ${className}`;
    row.setAttribute("role", role);
    row.innerHTML = `${multi && role !== "menuitem" ? '<span class="filter-dropdown-mark"></span>' : ""}<span class="filter-dropdown-text"></span>`;
    row.addEventListener("click", () => {
      onPress();
      sync();
      if (!multi) menu.hidePopover();
    });
    body.append(row);
    return row;
  };
  const noneRow = none && addRow("menuitemradio", "", clear);
  const rows = buttons.map((btn) => {
    const press = () => { if (multi || !isOn(btn)) btn.click(); };
    const row = addRow(multi ? "menuitemcheckbox" : "menuitemradio", multi ? "is-multi" : "", press);
    const img = btn.querySelector("img");
    if (img) row.querySelector(".filter-dropdown-text").before(img.cloneNode());
    return row;
  });
  const clearRow = multi && addRow("menuitem", "filter-dropdown-clear", clear);

  function setRow(row, text, on) {
    const el = row.querySelector(".filter-dropdown-text");
    if (el.textContent !== text) el.textContent = text;
    row.classList.toggle("active", on);
    row.setAttribute("aria-checked", String(on));
  }

  function sync() {
    wrap.hidden = group.style.display === "none";
    const on = buttons.filter((btn) => isOn(btn) && !btn.hidden);
    buttons.forEach((btn, i) => {
      setRow(rows[i], textOf(btn), isOn(btn));
      rows[i].hidden = btn.hidden;
    });
    if (noneRow) setRow(noneRow, t(none), !on.length);
    if (clearRow) {
      clearRow.querySelector(".filter-dropdown-text").textContent = t("action.clear");
      clearRow.disabled = !on.length;
    }
    const text = !on.length ? t(none || title) : on.length > 2 ? `${t(title)} (${on.length})` : on.map(textOf).join(" ");
    if (label.textContent !== text) label.textContent = text;
    trigger.title = t(title);
  }

  menu.addEventListener("beforetoggle", (e) => {
    const open = e.newState === "open";
    wrap.classList.toggle("open", open);
    trigger.setAttribute("aria-expanded", String(open));
  });
  // The popover is in the top layer, so it is placed by hand under its button.
  const place = () => {
    // A group that is re-rendered leaves its old dropdown behind: drop its listeners.
    if (!wrap.isConnected) {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      watch.disconnect();
      return;
    }
    if (!menu.matches(":popover-open")) return;
    const at = trigger.getBoundingClientRect();
    menu.style.top = `${at.bottom + 6}px`;
    menu.style.left = `${Math.max(8, Math.min(at.left, document.documentElement.clientWidth - menu.offsetWidth - 8))}px`;
  };
  menu.addEventListener("toggle", place);
  window.addEventListener("resize", place);
  window.addEventListener("scroll", place, { capture: true, passive: true });

  group.before(wrap);
  group.classList.add(phone ? "is-dropdown" : "is-dropdown-wide");
  watch.observe(group, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
  watch.observe(head, { childList: true }); // rewritten when the language changes
  sync();
}

FILTER_DROPDOWNS.forEach(buildFilterDropdown);

/*
 * Native <select> controls shown as the same popover dropdown (used in Appearance > Options & Styling).
 * The <select> stays in the DOM as the source of truth (hidden via .is-dropdown), so existing
 * change listeners and `.value` reads/writes continue to work seamlessly.
 */
let _selectDropdownSeq = 0;

function buildSelectDropdown(selectOrId, titleKey) {
  const select = typeof selectOrId === "string" ? document.getElementById(selectOrId) : selectOrId;
  if (!select || select.dataset.dropdownUpgraded) return null;
  select.dataset.dropdownUpgraded = "1";

  const uid = select.id || `select-dd-${++_selectDropdownSeq}`;
  const menuId = `${uid}-menu`;
  const wrap = document.createElement("div");
  wrap.id = `${uid}-dropdown`;
  wrap.className = "filter-dropdown select-dropdown on-phone";
  wrap.innerHTML = `
    <button type="button" class="btn btn-secondary lang-dropdown-btn select-dropdown-btn" popovertarget="${menuId}" aria-haspopup="listbox" aria-expanded="false">
      <span class="filter-dropdown-label"></span><span class="dropdown-caret" aria-hidden="true">▾</span>
    </button>
    <div class="lang-dropdown-menu filter-dropdown-menu select-dropdown-menu" id="${menuId}" popover role="listbox">
      ${titleKey ? `<div class="nav-dropdown-head" data-i18n="${titleKey}">${escapeHtml(t(titleKey))}</div>` : ""}
      <div class="nav-dropdown-body"></div>
    </div>`;

  const trigger = wrap.querySelector(".lang-dropdown-btn");
  const label = wrap.querySelector(".filter-dropdown-label");
  const menu = wrap.querySelector(".filter-dropdown-menu");
  const head = wrap.querySelector(".nav-dropdown-head");
  const body = wrap.querySelector(".nav-dropdown-body");

  const optionLabel = (opt) => {
    const i18nEl = opt.querySelector?.("[data-i18n]");
    if (i18nEl) return t(i18nEl.dataset.i18n);
    if (opt.dataset?.i18n) return t(opt.dataset.i18n);
    return opt.textContent.trim();
  };

  let rows = [];
  function rebuildRows() {
    body.innerHTML = "";
    rows = [...select.options].map((opt) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "lang-dropdown-item";
      row.setAttribute("role", "option");
      row.dataset.value = opt.value;
      row.innerHTML = `<span class="filter-dropdown-text"></span>`;
      row.addEventListener("click", () => {
        if (select.value !== opt.value) {
          select.value = opt.value;
          select.dispatchEvent(new Event("change", { bubbles: true }));
        }
        sync();
        menu.hidePopover();
      });
      body.append(row);
      return row;
    });
  }

  function sync() {
    if (!wrap.isConnected) return;
    if (rows.length !== select.options.length) rebuildRows();
    const curVal = select.value;
    let activeText = "";
    [...select.options].forEach((opt, i) => {
      const text = optionLabel(opt);
      const on = opt.value === curVal;
      const row = rows[i];
      if (!row) return;
      const el = row.querySelector(".filter-dropdown-text");
      if (el && el.textContent !== text) el.textContent = text;
      row.classList.toggle("active", on);
      row.setAttribute("aria-selected", String(on));
      if (on) activeText = text;
    });
    if (label.textContent !== activeText) label.textContent = activeText;
    if (titleKey) trigger.title = t(titleKey);
  }

  const place = (e) => {
    if (!wrap.isConnected) {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      watch.disconnect();
      return;
    }
    if (e && e.type === "scroll" && (e.target === menu || menu.contains(e.target))) return;
    if (!menu.matches(":popover-open")) return;
    const at = trigger.getBoundingClientRect();
    const menuW = Math.max(menu.offsetWidth, at.width);
    const menuH = menu.offsetHeight;
    const spaceBelow = window.innerHeight - at.bottom - 10;
    const top = spaceBelow >= Math.min(menuH, 180) || at.top < menuH
      ? at.bottom + 6
      : Math.max(8, at.top - menuH - 6);
    menu.style.minWidth = `${Math.max(110, Math.round(at.width))}px`;
    menu.style.top = `${top}px`;
    menu.style.left = `${Math.max(8, Math.min(at.left, document.documentElement.clientWidth - menuW - 8))}px`;
  };

  menu.addEventListener("beforetoggle", (e) => {
    const open = e.newState === "open";
    wrap.classList.toggle("open", open);
    trigger.setAttribute("aria-expanded", String(open));
    if (open) sync();
  });
  menu.addEventListener("toggle", () => {
    place();
    if (menu.matches(":popover-open")) {
      const activeRow = body.querySelector(".lang-dropdown-item.active");
      if (activeRow) activeRow.scrollIntoView({ block: "nearest" });
    }
  });
  window.addEventListener("resize", place);
  window.addEventListener("scroll", place, { capture: true, passive: true });

  select.addEventListener("change", sync);
  select._syncDropdown = sync;

  const watch = new MutationObserver(() => wrap.isConnected && sync());
  select.before(wrap);
  select.classList.add("is-dropdown");
  rebuildRows();
  watch.observe(select, { subtree: true, childList: true, characterData: true, attributes: true });
  if (head) watch.observe(head, { childList: true });
  sync();
  return wrap;
}

function syncSelectDropdown(selectOrId) {
  const select = typeof selectOrId === "string" ? document.getElementById(selectOrId) : selectOrId;
  if (select && typeof select._syncDropdown === "function") select._syncDropdown();
}

window.buildSelectDropdown = buildSelectDropdown;
window.syncSelectDropdown = syncSelectDropdown;

const SELECT_DROPDOWNS = [
  { select: "select-chess-pieces-position", title: "styling.position" },
];
SELECT_DROPDOWNS.forEach(({ select, title }) => buildSelectDropdown(select, title));
