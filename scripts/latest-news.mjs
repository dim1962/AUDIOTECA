// Rulează pe GitHub (Actions). Caută ultimul buletin și îl salvează în data/latest.json
// Metoda 1: pagina postului. Metoda 2 (rezervă): lista oficială de episoade a podcastului.
// Dacă nu găsește nimic nou, păstrează ultimul buletin salvat (nu dă eroare).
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

async function main() {
  fs.mkdirSync("data", { recursive: true });
  const file = "data/latest.json";
  const out = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  let defect = false;
  for (const s of SOURCES) {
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
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
  if (defect) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
