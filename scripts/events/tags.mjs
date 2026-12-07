/**
 * The Timeline's ten event tags. An event keeps its source `category`; the tag says what the
 * player does in it. A `tag` written in content/patch_overviews/ wins over this guess.
 */
export const EVENT_TAGS = ["Event Story", "Character Story", "Anecdote", "Warm Up", "Freebies", "Mini-Game", "Content", "Bonus", "Shop", "Event Rerun"];

const BY_CATEGORY = {
  "Version Event": "Event Story",
  "Character Story": "Character Story",
  Anecdote: "Anecdote",
  "Warm Up": "Warm Up",
  "Sign-In": "Freebies",
  "Event Rerun": "Event Rerun",
};

const RULES = [
  ["Bonus", /roaring revelry|roar carnival|^double |euphoria and lucidity|greetings from the suitcase/],
  ["Shop", /roar jukebox|garments? (shop|sale)|series garments|new garments|past garments|theme pack|^new packs/],
  ["Freebies", /log[- ]?in|sign[- ]?in|^free |claim|in the suitcase|suitcase friendship|portrait of the past|days by the shore/],
  ["Content", /mane's bulletin|flashback|uttu|phototaxis|series of dusks/],
  ["Mini-Game", /mini-game|critter|arcade|puppet arena|party gameplay/],
  ["Event Story", /silver jubilee|book of deeds/],
];

export function eventTag({ category, name, title, subtitle }) {
  if (BY_CATEGORY[category]) return BY_CATEGORY[category];
  const text = [name || title, subtitle].filter(Boolean).join(" ").toLowerCase().replace(/\u2019/g, "'");
  const hit = RULES.find(([, re]) => re.test(text));
  if (hit) return hit[0];
  // What the wiki calls Side Events are mini-games; its Time-Limited events are combat modes.
  return category === "Time-Limited" ? "Content" : "Mini-Game";
}
