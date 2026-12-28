#!/usr/bin/env python3
"""Genereaza voce (Piper, romana) pentru stirile din data/latest.json.

Pentru fiecare stire (textul mic, iar daca lipseste, titlul) se face un fisier MP3 in data/audio/,
cu doua tonuri scurte (beep) la sfarsit. Fisierul are numele facut din textul stirii, deci o stire
deja citita nu se mai genereaza. Fisierele care nu mai apar in lista de azi se sterg.
Daca ceva nu merge, stirile ramase fara audio sunt citite de pagina cu vocea telefonului.
"""
import hashlib, json, os, re, subprocess, sys, tempfile

LATEST = "data/latest.json"
AUDIO_DIR = "data/audio"
KEY = "euronews-10"
MODEL = os.environ.get("PIPER_MODEL", "voices/ro_RO-mihai-medium.onnx")
PIPER_CMD = os.environ.get("PIPER_CMD", f"{sys.executable} -m piper").split()
MAX_NEW = int(os.environ.get("MAX_NEW", "60"))  # limita de siguranta pe o rulare

# cuvinte scrise cu majuscule care se citesc ca atare
CA_CUVANT = {"NATO", "OPEC", "UNICEF", "UNESCO", "ASUS", "IKEA", "FIFA", "UEFA", "COVID", "ANAF", "ANRE"}
EXPANDARE = {"SUA": "Statele Unite", "UE": "Uniunea Europeană", "ONU": "O N U", "ANM": "A N M", "PSD": "P S D",
             "PNL": "P N L", "USR": "U S R", "AUR": "A U R", "UDMR": "U D M R", "CCR": "C C R", "ÎCCJ": "Î C C J",
             "TVA": "T V A", "BNR": "B N R", "DNA": "D N A", "DIICOT": "Diicot", "MAI": "M A I", "MApN": "M A P N"}


def normalizeaza(t: str) -> str:
    t = re.sub(r"https?://\S+", " ", t)
    t = t.replace("&", " și ").replace("%", " la sută").replace("€", " euro").replace("$", " dolari")
    t = re.sub(r"\s+", " ", t).strip()

    def cuv(m):
        w = m.group(0)
        if w in EXPANDARE:
            return EXPANDARE[w]
        if w in CA_CUVANT or len(w) > 5:
            return w.capitalize() if len(w) > 5 else w
        return " ".join(w)  # sigla scurta necunoscuta: se citeste litera cu litera

    t = re.sub(r"\b[A-ZĂÂÎȘȚ]{2,}\b", cuv, t)
    if t and t[-1] not in ".!?…":
        t += "."
    return t


def sh(cmd, **kw):
    return subprocess.run(cmd, check=True, **kw)


def main():
    if not os.path.exists(LATEST):
        print("nu exista", LATEST); return 0
    data = json.load(open(LATEST, encoding="utf-8"))
    news = data.get(KEY)
    if not news or not news.get("items"):
        print("nu sunt stiri"); return 0
    os.makedirs(AUDIO_DIR, exist_ok=True)

    tmp = tempfile.mkdtemp()
    beep = os.path.join(tmp, "beep.wav")
    # beep in format WAV, ca sa se poata lipi de voce
    sh(["ffmpeg", "-y", "-loglevel", "error",
        "-f", "lavfi", "-i", "sine=frequency=660:duration=0.15:sample_rate=22050",
        "-f", "lavfi", "-i", "anullsrc=r=22050:cl=mono:d=0.03",
        "-f", "lavfi", "-i", "sine=frequency=880:duration=0.15:sample_rate=22050",
        "-filter_complex", "[0:a][1:a][2:a]concat=n=3:v=0:a=1,afade=t=out:st=0.28:d=0.05,volume=0.35[o]",
        "-map", "[o]", "-ac", "1", beep])

    noi = esuate = 0
    pastrate = set()
    for it in news["items"]:
        text = normalizeaza((it.get("summary") or "").strip() or (it.get("title") or "").strip())
        if len(text) < 5:
            it.pop("audio", None); continue
        h = hashlib.sha1((MODEL + "|" + text).encode("utf-8")).hexdigest()[:14]
        rel = f"{AUDIO_DIR}/{h}.mp3"
        if os.path.exists(rel) and os.path.getsize(rel) > 1000:
            it["audio"] = rel; pastrate.add(os.path.basename(rel)); continue
        if noi >= MAX_NEW:
            it.pop("audio", None); continue
        try:
            voice = os.path.join(tmp, "voce.wav")
            sh(PIPER_CMD + ["-m", MODEL, "-f", voice], input=text.encode("utf-8"),
               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            lst = os.path.join(tmp, "lista.txt")
            with open(lst, "w") as f:
                f.write(f"file '{voice}'\nfile '{beep}'\n")
            sh(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst,
                "-ar", "22050", "-ac", "1", "-codec:a", "libmp3lame", "-b:a", "40k", rel + ".tmp.mp3"])
            os.replace(rel + ".tmp.mp3", rel)
            it["audio"] = rel; pastrate.add(os.path.basename(rel)); noi += 1
            print("nou:", rel, "|", text[:60])
        except Exception as e:  # nu oprim tot din cauza unei stiri
            esuate += 1
            it.pop("audio", None)
            print("EȘUAT pentru o știre:", type(e).__name__, str(e)[:120], file=sys.stderr)

    # sterge fisierele care nu mai sunt folosite
    sterse = 0
    for f in os.listdir(AUDIO_DIR):
        if f.endswith(".mp3") and f not in pastrate:
            os.remove(os.path.join(AUDIO_DIR, f)); sterse += 1
        elif f.endswith(".tmp.mp3"):
            os.remove(os.path.join(AUDIO_DIR, f))

    json.dump(data, open(LATEST, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    open(LATEST, "a").write("\n")
    print(f"audio: {noi} noi, {len(pastrate) - noi} păstrate, {sterse} șterse, {esuate} eșuate")
    return 0


if __name__ == "__main__":
    sys.exit(main())
