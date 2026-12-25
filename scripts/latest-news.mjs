// Rulează pe GitHub (Actions). Citește pagina postului și salvează ultimul buletin în data/latest.json
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const SOURCES = [
  {
    id: "rfi-jurnale",
    nume: "Jurnal RFI România",
    page: "https://www.rfi.fr/ro/jurnale/",
    audio: /(?:https?:)?\/\/[A-Za-z0-9.-]+\/rfi\/sounds\/ro\/(\d{4})\/(\d{2})\/(\d{2})\/[A-Za-z0-9-]+\.mp3/g,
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
  return { url: best[0].replace(/^\/\//, "https://").replace(/^http:/i, "https:"), date: `${best[1]}-${best[2]}-${best[3]}`, title: t ? t[0] : s.nume };
}

async function main() {
  fs.mkdirSync("data", { recursive: true });
  const file = "data/latest.json";
  const out = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  let failed = false;
  for (const s of SOURCES) {
    try {
      const r = await fetch(s.page, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36", "Accept": "text/html,application/xhtml+xml", "Accept-Language": "ro-RO,ro;q=0.9" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const html = await r.text();
      try {
        out[s.id] = extract(html, s);
      } catch (err) {
        const mp3 = [...html.replace(/\\\//g, "/").matchAll(/[^"'\s<>()]+\.mp3[^"'\s<>()]*/gi)].map((m) => m[0]).slice(0, 8);
        const tt = (html.match(/<title[^>]*>([^<]*)/i) || [])[1];
        console.error("DIAG status:", r.status, "| lungime:", html.length, "| titlu pagina:", tt);
        console.error("DIAG apariții: mp3=" + (html.match(/\.mp3/gi) || []).length, "akamaized=" + (html.match(/akamaized/gi) || []).length, "sounds/ro=" + (html.match(/sounds\/ro/gi) || []).length, "jurnal=" + (html.match(/jurnal/gi) || []).length);
        console.error("DIAG linkuri mp3 găsite:", JSON.stringify(mp3));
        console.error("DIAG început pagină:", JSON.stringify(html.slice(0, 300)));
        throw err;
      }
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
