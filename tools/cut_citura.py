"""Decoupe les annonces vocales du tram Citura (2018) dans la video « Annonce Vocal tramway Omsi citura
2018.mp4 » et ecrit les extraits + un manifeste pour le jeu.

    python -I tools/cut_citura.py "<chemin de la video>" game/audio/citura [game/audio/voix]

Les arrets absents de la video (la plupart de la O1, Schneiter, Polyclinique) peuvent recevoir un extrait
fourni a part, par exemple genere avec la voix Acapela « Claire » : deposer un fichier par arret dans
game/audio/voix (noms dans game/audio/voix/A_GENERER.txt, cree au premier lancement) et relancer.

Les deux jingles (game/audio/jingles, 2,5 s chacun) sont publies avec le jeu. La voix (game/audio/citura)
n'est pas versionnee : chacun la regenere a partir de sa propre copie de la video. Sans elle, le jeu dit
les noms d'arrets en synthese vocale entre les deux jingles.

Les temps ont ete releves par detection des silences, comparaison avec les deux jingles et
reconnaissance vocale (grammaire des noms de stations). Dans la video, chaque station est annoncee
« jingle A, nom, jingle B » ; les terminus le sont aussi precedes de « Terminus ».
"""
import json
import os
import subprocess
import sys
import tempfile

import numpy as np
import scipy.io.wavfile as wf

DUREE_VIDEO = 194.05
SR = 44100

# (nom GTFS du jeu, debut, fin) en secondes dans la video
STATIONS = [
    ("KENNEDY", 3.50, 4.07), ("LANGLET", 10.70, 11.29), ("LEON BLUM", 17.62, 18.44),
    ("MEDIATHEQUE", 24.48, 25.91),          # dit « Mediatheque Croix-Rouge »
    ("OPERA-CATHEDRALE", 32.10, 32.75),     # dit « Opera »
    ("SAINT JOHN PERSE", 39.21, 40.28), ("ST THOMAS", 46.65, 47.37), ("VESLE", 74.51, 75.04),
    ("ARAGO", 95.82, 96.41), ("BELGES", 103.20, 103.82), ("CAMPUS CRX ROUGE", 109.82, 111.21),
    ("COMEDIE", 117.70, 118.32), ("COURLANCY", 124.91, 125.60), ("DANTON-RAUSEO", 131.18, 132.37),
    ("DE FERMAT", 138.64, 139.43), ("FRANCHET ESPEREY", 166.46, 167.59), ("GARE CENTRE", 173.92, 174.95),
    ("GEORGES HEBERT", 181.11, 182.00), ("JEAN MACE", 188.32, 189.07),
    # terminus : noms pris dans la serie « Terminus + nom »
    ("GARE CHAMP. TGV", 59.06, 60.70), ("HOPITAL DEBRE", 62.41, 63.65), ("NEUFCHATEL", 67.79, 68.61),
]
JINGLE_A = (0.24, 2.81)   # avec la resonance finale
JINGLE_B = (5.03, 7.36)
TERMINUS = (50.91, 51.72)


def slug(name):
    out = "".join(c.lower() if c.isalnum() else "_" for c in name)
    return "_".join(p for p in out.split("_") if p)


def extract_audio(video):
    tmp = os.path.join(tempfile.mkdtemp(), "audio.wav")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", video, "-vn", "-ac", "1", "-ar", str(SR), tmp], check=True)
    sr, x = wf.read(tmp)
    return x.astype(np.float32) / 32768


def cut(x, t0, t1, pad0, pad1, fade_out, rms_db):
    a, b = max(0, int((t0 - pad0) * SR)), min(len(x), int((t1 + pad1) * SR))
    seg = x[a:b].copy()
    fi, fo = int(0.01 * SR), int(fade_out * SR)
    seg[:fi] *= np.linspace(0, 1, fi)
    seg[-fo:] *= np.linspace(1, 0, fo)
    loud = seg[np.abs(seg) > 0.02]
    rms = np.sqrt((loud ** 2).mean()) if len(loud) else 1e-3
    gain = min(10 ** (rms_db / 20) / rms, 10 ** (-1 / 20) / (np.abs(seg).max() + 1e-9))
    return (seg * gain * 32767).astype(np.int16)


# Texte a faire dire a la synthese (Acapela Claire...) pour les arrets absents de la video
SPOKEN = {
    "DANEMARK": "Danemark", "BAUSSONNET": "Baussonnet", "ROMAINS": "Romains", "GARE CLAIRMARAIS": "Gare Clairmarais",
    "ETAPE": "Étape", "CHANZY": "Chanzy", "CONSERVATOIRE": "Conservatoire", "VENISE": "Venise",
    "ST MAURICE": "Saint-Maurice", "ST TIMOTHEE": "Saint-Timothée", "GOURAUD": "Gouraud", "CRAYERES": "Crayères",
    "I.U.T.": "I.U.T.", "MOULIN HOUSSE": "Moulin de la Housse", "LOGES COQUAULT": "Loges-Coquault",
    "SCHNEITER": "Schneiter", "POLYCLINIQUE": "Polyclinique",
}


def all_stops(net_path):
    if not os.path.exists(net_path):
        return []
    with open(net_path, encoding="utf-8") as fh:
        net = json.load(fh)
    names = [s["name"] for d in net["o1"]["dirs"] for s in d["stops"]]
    names += [s["name"] for p in net["tram"]["patterns"] for s in p["stops"]]
    return list(dict.fromkeys(names))


def import_voices(voix_dir, out_dir, manifest, net_path):
    """Extraits fournis a part (ex. generes avec la voix Acapela Claire) pour les arrets sans enregistrement.
    Un fichier par arret, nomme comme indique dans A_GENERER.txt (mp3, wav, ogg...)."""
    missing = [n for n in all_stops(net_path) if n not in manifest["stations"]]
    if not missing:
        return
    os.makedirs(voix_dir, exist_ok=True)
    lines = ["Arrets sans enregistrement dans la video Citura : texte a faire dire, puis nom du fichier a deposer ici.", ""]
    lines += [f"{SPOKEN.get(n, n.title()):24s} -> {slug(n)}.mp3" for n in missing]
    with open(os.path.join(voix_dir, "A_GENERER.txt"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")
    found = {os.path.splitext(f)[0].lower(): f for f in os.listdir(voix_dir) if not f.endswith(".txt")}
    added = 0
    for n in missing:
        f = found.get(slug(n))
        if not f:
            continue
        x = extract_audio(os.path.join(voix_dir, f))
        act = np.nonzero(np.abs(x) > np.abs(x).max() * 0.03)[0]  # retire les silences autour du mot
        if not len(act):
            continue
        t0, t1 = act[0] / SR, act[-1] / SR
        out = "voix_" + slug(n) + ".wav"
        wf.write(os.path.join(out_dir, out), SR, cut(x, t0, t1, 0.03, 0.08, 0.05, -17))
        manifest["stations"][n] = out
        added += 1
    print(f"{added} extraits ajoutes depuis {voix_dir} ; {len(missing) - added} arrets restent en synthese (liste : A_GENERER.txt)")


def main(video, out_dir, voix_dir="game/audio/voix", net_path="game/data/network.json"):
    os.makedirs(out_dir, exist_ok=True)
    x = extract_audio(video)
    if abs(len(x) / SR - DUREE_VIDEO) > 1:
        print(f"Attention : la video dure {len(x) / SR:.1f} s au lieu de {DUREE_VIDEO} s, les decoupes risquent d'etre fausses.")
    manifest = {"source": os.path.basename(video), "terminus": "terminus.wav", "stations": {}}
    # Les deux jingles (2,5 s) sont publies avec le jeu, en MP3 ; la voix reste locale.
    jingles = os.path.join(os.path.dirname(os.path.abspath(out_dir)), "jingles")
    os.makedirs(jingles, exist_ok=True)
    for name, span, fade in (("jingle_a", JINGLE_A, 0.4), ("jingle_b", JINGLE_B, 0.3)):
        tmp = os.path.join(jingles, name + ".wav")
        wf.write(tmp, SR, cut(x, *span, 0.02, 0.0, fade, -20))
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", tmp, "-codec:a", "libmp3lame", "-b:a", "128k",
                        os.path.join(jingles, name + ".mp3")], check=True)
        os.remove(tmp)
    wf.write(os.path.join(out_dir, "terminus.wav"), SR, cut(x, *TERMINUS, 0.08, 0.15, 0.05, -17))
    for name, t0, t1 in STATIONS:
        f = slug(name) + ".wav"
        wf.write(os.path.join(out_dir, f), SR, cut(x, t0, t1, 0.08, 0.15, 0.05, -17))
        manifest["stations"][name] = f
    print(f"{len(STATIONS)} stations, 2 jingles et « Terminus » -> {out_dir}")
    import_voices(voix_dir, out_dir, manifest, net_path)
    with open(os.path.join(out_dir, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    if len(sys.argv) not in (3, 4):
        sys.exit(__doc__)
    main(*sys.argv[1:])
