// Rulează pe GitHub (Actions). Citește pagina postului și salvează ultimul buletin în data/latest.json
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const SOURCES = [
  {
    id: "rfi-jurnale",
    nume: "Jurnal RFI România",
    page: "https://www.rfi.fr/ro/jurnale/",
    audio: /https:\/\/aod-rfi\.akamaized\.net\/rfi\/sounds\/ro\/(\d{4})\/(\d{2})\/(\d{2})\/[A-Za-z0-9-]+\.mp3/g,
    title: /Jurnalul de [^<>,]+, \d{1,2} [^<>,]+ \d{4}, \d{1,2}h\d{2}/i,
  },
];

export function extract(htmlRaw, s) {
  const html = htmlRaw.replace(/\\\//g, "/").replace(/&amp;/g, "&");
  const found = [...html.matchAll(s.audio)];
  if (!found.length) throw new Error("niciun fișier audio găsit în pagină");
  let best = found[0]; // primul din pagină = cel mai nou; la dată mai mare câștigă data
  for (const m of found) if (m[1] + m[2] + m[3] > best[1] + best[2] + best[3]) best = m;
  const t = html.match(s.title);
  return { url: best[0], date: `${best[1]}-${best[2]}-${best[3]}`, title: t ? t[0] : s.nume };
}

async function main() {
  fs.mkdirSync("data", { recursive: true });
  const file = "data/latest.json";
  const out = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  let failed = false;
  for (const s of SOURCES) {
    try {
      const r = await fetch(s.page, { headers: { "User-Agent": "Mozilla/5.0 (compatible; ascultaro-bot/1.0)", "Accept-Language": "ro" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      out[s.id] = extract(await r.text(), s);
      console.log(s.id, "->", out[s.id].title, out[s.id].url);
    } catch (e) {
      failed = true;
      console.error(s.id, "EȘUAT:", e.message);
    }
  }
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
  if (failed) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
