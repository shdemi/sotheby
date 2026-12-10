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
