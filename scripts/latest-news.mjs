// Rulează pe GitHub (Actions). Salvează în data/latest.json:
//  - ultimul jurnal RFI România (audio): metoda 1 pagina postului, metoda 2 (rezervă) lista de episoade a podcastului;
//  - știrile de azi de la Euronews România (text, pentru citire cu voce pe site).
// Folosire: node scripts/latest-news.mjs [rfi|euronews|euronews-3h]   (fără argument = ambele; euronews-3h = doar dacă intervalul curent de 3 ore nu e încă actualizat)
// Dacă nu găsește nimic nou, păstrează ce era salvat (nu dă eroare).
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const UA = "ascultaro-bot/1.0 (proiect personal; audio romanesc)";

const SOURCES = [
  {
    id: "rfi-jurnale",
    nume: "Jurnal RFI România",
    page: "https://www.rfi.fr/ro/jurnale/",
    audio: /(?:https?:)?\/\/[A-Za-z0-9.-]+\/rfi\/sounds\/ro\/(\d{4})\/(\d{2})\/(\d{2})\/[A-Za-z0-9-]+\.mp3/g,
    title: /Jurnalul de [^<>,]+, \d{1,2} [^<>,]+ \d{4}, \d{1,2}h\d{2}/i,
    appleId: "416981529", // podcastul "Podcasturi, emisiuni radio și producții originale - RFI România"
    titlu: /jurnal/i,
  },
];

// ---------- Euronews România: știrile de azi (titlu + rezumat), de la cea mai recentă ----------
const NEWS = {
  id: "euronews-10",
  nume: "Euronews România",
  page: "https://www.euronews.ro/ultimele-stiri",
  base: "https://www.euronews.ro",
  max: 40, // cel mult atâtea știri
  min: 5, // dacă azi sunt mai puține (ex. după miezul nopții), completăm cu cele mai recente de ieri
};

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function decode(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
}
function textOf(html) {
  return decode(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

// "Acum 1 oră și 28 minute" apare lângă titlu: ne arată cât de veche e știrea
const ACUM_SRC = "Acum\\s+(\\d+|o|un|c[âa]teva)\\s+(minute|minut|or[eăa]|zile|zi)(?:\\s+[sșş]i\\s+(\\d+|o|un)\\s+(minute|minut|or[eăa]))?";
const num = (n) => (/^\d+$/.test(n) ? +n : /^c[âa]teva$/i.test(n) ? 3 : 1);
const unit = (u) => (/^minut/i.test(u) ? 1 : /^or/i.test(u) ? 60 : 1440);
function ageMinutes(txt) {
  const ms = [...txt.matchAll(new RegExp(ACUM_SRC, "gi"))];
  const m = ms[ms.length - 1];
  if (!m) return null;
  return num(m[1]) * unit(m[2]) + (m[3] ? num(m[3]) * unit(m[4]) : 0);
}
const stripAcum = (t) => t.replace(new RegExp("^" + ACUM_SRC + "\\s*", "i"), "").trim();
const dayRO = (d) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Bucharest" });

export function parseEuronews(htmlRaw, s = NEWS, now = new Date()) {
  const html = htmlRaw.replace(/\\\//g, "/");
  const abs = (u) => (u.startsWith("http") ? u : s.base + u).replace(/^http:/i, "https:");
  const byUrl = new Map();
  const put = (url, title, summary, t) => {
    title = stripAcum(title || "");
    summary = stripAcum(summary || "");
    const cur = byUrl.get(url) || { url, title: "", summary: "", t: null };
    if (!cur.title && title.length >= 20 && !/^cite[sșş]te/i.test(title)) cur.title = title;
    if (!cur.summary && summary.length >= 30 && summary !== cur.title) cur.summary = summary;
    if (!cur.t && t) cur.t = t;
    byUrl.set(url, cur);
  };
  // ora publicării: din <time datetime=...> sau din "Acum X ore", căutate înaintea cardului
  const timeOf = (before, inner) => {
    const tm = [...(before + inner).matchAll(/<time[^>]*datetime=["']([^"']+)["']/gi)].pop();
    if (tm && !isNaN(Date.parse(tm[1]))) return new Date(tm[1]).toISOString();
    const age = ageMinutes(textOf(before)) ?? ageMinutes(textOf(inner));
    return age == null ? null : new Date(now.getTime() - age * 60000).toISOString();
  };

  // A0) structura reală Euronews: <time>Acum 20 minute</time><article><h2><a>Titlu</a></h2><div><a>Rezumat</a></div>...</article>
  const linkRe = /<a\b[^>]*?href=["']((?:https?:\/\/(?:www\.)?euronews\.ro)?\/articole\/[^"'#?\s]+)[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;
  const pieces = html.split(/<article\b/i);
  const timeline = [];
  for (let k = 1; k < pieces.length; k++) {
    const tail = pieces[k - 1].slice(-1500); // ora cardului e chiar înaintea <article>
    const tm = [...tail.matchAll(/<time\b([^>]*)>([\s\S]*?)<\/time>/gi)].pop();
    if (!tm) continue;
    const art = pieces[k].split(/<\/article>/i)[0];
    const links = [...art.matchAll(linkRe)];
    if (!links.length) continue;
    const dt = (tm[1].match(/datetime=["']([^"']+)["']/i) || [])[1];
    const t = dt && !isNaN(Date.parse(dt)) ? new Date(dt).toISOString() : (() => { const a = ageMinutes(textOf(tm[2])); return a == null ? null : new Date(now.getTime() - a * 60000).toISOString(); })();
    const h = art.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i);
    const texts = links.map((m) => textOf(m[2])).filter(Boolean);
    const title = stripAcum(h ? textOf(h[1]) : texts[0] || "");
    const summary = stripAcum(texts.find((x) => x !== title && x.length >= 30) || "");
    if (title.length >= 20) timeline.push({ url: abs(links[0][1]), title, summary, t });
  }

  // A) rezervă: cardurile ca <a href="/articole/...">...</a> (pentru alte structuri de pagină)
  const re = linkRe;
  let prevEnd = 0;
  for (const m of timeline.length >= 3 ? [] : html.matchAll(re)) {
    const url = abs(m[1]);
    const inner = m[2];
    const before = html.slice(Math.max(prevEnd, m.index - 800), m.index);
    prevEnd = m.index + m[0].length;
    const h = inner.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i);
    const p = inner.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const title = h ? textOf(h[1]) : textOf(inner);
    let summary = p ? textOf(p[1]) : "";
    if (!summary) {
      // rezumatul poate fi imediat după link, în același card
      let after = html.slice(m.index + m[0].length, m.index + m[0].length + 900);
      const next = after.search(/href=["'][^"']*\/articole\//i);
      if (next > 0) after = after.slice(0, next);
      const pp = after.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
      if (pp) summary = textOf(pp[1]);
    }
    put(url, title, summary, timeOf(before, inner));
  }
  if (timeline.length >= 3) for (const x of timeline) byUrl.set(x.url, x);
  let items = [...byUrl.values()].filter((x) => x.title);

  // B) rezervă: date structurate JSON-LD din pagină
  if (items.length < 3) {
    const found = [];
    const walk = (n) => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(walk);
      const u = typeof n.url === "string" ? n.url : typeof n["@id"] === "string" ? n["@id"] : "";
      const t = n.headline || n.name;
      if (/\/articole\//.test(u) && typeof t === "string") {
        const d = Date.parse(n.datePublished || "");
        found.push({ url: abs(u.replace(/^https?:\/\/[^/]+/, "")), title: decode(t).trim(), summary: decode(String(n.description || "")).trim(), t: isNaN(d) ? null : new Date(d).toISOString() });
      }
      Object.values(n).forEach(walk);
    };
    for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
      try { walk(JSON.parse(m[1])); } catch (_) {}
    }
    const seen = new Set();
    items = found.filter((x) => x.title.length >= 20 && !seen.has(x.url) && seen.add(x.url));
  }

  if (items.length < 3) {
    const err = new Error("nu am găsit știri în pagină (s-a schimbat structura paginii?)");
    err.diag = `  lungime pagină: ${htmlRaw.length}; apariții "/articole/": ${(html.match(/\/articole\//g) || []).length}; început: ${htmlRaw.slice(0, 200).replace(/\s+/g, " ")}`;
    throw err;
  }

  // doar știrile din ziua de azi (ora României), în ordinea paginii = cea mai recentă prima
  let keep;
  if (!items.some((i) => i.t)) {
    console.log("  atenție: nu am găsit ora știrilor în pagină; le iau pe primele 12");
    keep = items.slice(0, 12);
  } else {
    const today = dayRO(now);
    keep = [];
    for (const it of items) {
      if (it.t && dayRO(new Date(it.t)) !== today) break;
      keep.push(it);
      if (keep.length >= s.max) break;
    }
    for (const it of items.slice(keep.length)) {
      if (keep.length >= s.min) break;
      keep.push(it);
    }
  }
  return keep.map(({ title, summary, url, t }) => (t ? { title, summary, url, t } : { title, summary, url }));
}

class Gol extends Error {} // pagina/lista e goală acum: nu e o defecțiune

// Metoda 1: citește pagina
export function fromPage(htmlRaw, s) {
  const html = htmlRaw.replace(/\\\//g, "/").replace(/&amp;/g, "&");
  const found = [...html.matchAll(s.audio)];
  if (!found.length) throw new Gol("pe pagină nu sunt înregistrări");
  let best = found[0]; // primul din pagină = cel mai nou; la dată mai mare câștigă data
  for (const m of found) if (m[1] + m[2] + m[3] > best[1] + best[2] + best[3]) best = m;
  const t = html.match(s.title);
  return {
    url: best[0].replace(/^\/\//, "https://").replace(/^http:/i, "https:"),
    date: `${best[1]}-${best[2]}-${best[3]}`,
    title: t ? t[0] : s.nume,
  };
}

// Metoda 2: lista de episoade (răspuns Apple)
export function fromApple(data, s) {
  const eps = (data.results || [])
    .filter((r) => r.episodeUrl && r.releaseDate)
    .map((r) => ({ url: r.episodeUrl, title: r.trackName || s.nume, when: new Date(r.releaseDate) }))
    .sort((a, b) => b.when - a.when);
  const hit = eps.find((e) => s.titlu.test(e.title));
  if (!hit) {
    const err = new Gol("niciun episod cu titlul căutat în podcast");
    err.recent = eps.slice(0, 12).map((e) => e.when.toISOString().slice(0, 16) + " | " + e.title);
    throw err;
  }
  return { url: hit.url.replace(/^http:/i, "https:"), date: hit.when.toISOString().slice(0, 10), title: hit.title };
}

async function get(u, accept) {
  const r = await fetch(u, { headers: { "User-Agent": UA, Accept: accept, "Accept-Language": "ro" } });
  if (!r.ok) throw new Error("HTTP " + r.status + " la " + new URL(u).hostname);
  return r;
}

// ex. "2026-12-27T18" = intervalul 18:00-21:00, ora României
export function slotRO(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Bucharest", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${String(Math.floor(parseInt(p.hour, 10) / 3) * 3).padStart(2, "0")}`;
}

async function main() {
  const file = "data/latest.json";
  const out = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  let defect = false;
  let only = process.argv[2]; // "rfi", "euronews", "euronews-3h" sau nimic (= ambele)
  let slot = null;
  if (only === "euronews-3h") {
    // Rulează de mai multe ori pe oră, dar actualizează o singură dată pe "interval de 3 ore" al României
    // (0-3, 3-6, 6-9, ... 21-24). Dacă GitHub întârzie sau sare o rulare, prima rulare următoare recuperează.
    slot = slotRO(new Date());
    if (out[NEWS.id] && out[NEWS.id].slot === slot) {
      console.log(`Intervalul ${slot} e deja actualizat; nimic de făcut.`);
      return;
    }
    only = "euronews";
  }
  fs.mkdirSync("data", { recursive: true });
  for (const s of only && only !== "rfi" ? [] : SOURCES) {
    const metode = [
      ["pagina", async () => fromPage(await (await get(s.page, "text/html")).text(), s)],
      ["podcast", async () => fromApple(await (await get(`https://itunes.apple.com/lookup?id=${s.appleId}&media=podcast&entity=podcastEpisode&limit=60`, "application/json")).json(), s)],
    ];
    let gasit = null, golMetode = 0;
    for (const [nume, f] of metode) {
      try {
        gasit = await f();
        console.log(s.id, `[${nume}] ->`, gasit.title, gasit.url);
        break;
      } catch (e) {
        if (e instanceof Gol) {
          golMetode++;
          console.log(s.id, `[${nume}] nimic nou:`, e.message);
          for (const l of e.recent || []) console.log("  episod recent:", l);
        } else {
          console.error(s.id, `[${nume}] EȘUAT:`, e.message);
        }
      }
    }
    if (gasit) out[s.id] = gasit;
    else if (golMetode === metode.length) console.log(s.id, "- nu există înregistrări noi; se păstrează ultimul buletin salvat");
    else defect = true; // cel puțin o metodă a căzut din alt motiv decât lipsa înregistrărilor
  }
  // Euronews: știrile de azi (text)
  if (!only || only === "euronews") {
    try {
      const items = parseEuronews(await (await get(NEWS.page, "text/html")).text());
      const prev = out[NEWS.id];
      const core = (l) => JSON.stringify((l || []).map(({ title, summary, url }) => ({ title, summary, url })));
      const same = prev && core(prev.items) === core(items);
      const nou = same ? { ...prev } : { date: new Date().toISOString().slice(0, 10), updated: new Date().toISOString(), source: NEWS.nume, items };
      nou.checked = new Date().toISOString(); // ora ultimei verificări (se schimbă la fiecare rulare, chiar fără știri noi)
      if (slot) nou.slot = slot; // intervalul de 3 ore pentru care s-a făcut verificarea
      out[NEWS.id] = nou;
      console.log(NEWS.id, "->", items.length, "știri;", same ? "neschimbate" : "actualizate");
    } catch (e) {
      console.error(NEWS.id, "EȘUAT:", e.message);
      if (e.diag) console.error(e.diag);
      defect = true;
    }
  }
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
  if (defect) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
