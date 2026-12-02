"""Ubica en el mapa las estaciones nuevas de INDOMET.

Busca cada estación que reportó en los últimos 60 días y todavía no está en data/estaciones.csv,
usando el buscador público de OpenStreetMap, y la guarda solo si cae dentro de su propia provincia.
Si no la encuentra, no escribe nada: se vuelve a intentar en la próxima recolección.
Nunca hace fallar la corrida: cualquier problema se anota en el registro y se sigue.
Uso: python recolector/ubicar.py [ruta de estaciones.csv]
"""
import csv, datetime, json, re, subprocess, sys, time, unicodedata, urllib.parse, urllib.request
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
OBS = RAIZ / "data" / "observaciones.csv"
EST = Path(sys.argv[1]) if len(sys.argv) > 1 else RAIZ / "data" / "estaciones.csv"
PROVINCIAS = RAIZ / "sitio" / "mapa-provincias.json"
CAMPOS = ["estacion", "provincia", "lat", "lon", "ubicacion"]
MAX_BUSQUEDAS = 40  # OpenStreetMap pide no más de una búsqueda por segundo y uso moderado

ALIAS = {"elias pina": "la estrelleta", "el seibo": "el seybo", "nagua": "maria trinidad sanchez",
         "salcedo": "hermanas mirabal", "bahoruco": "baoruco"}


def norm(s):
    s = unicodedata.normalize("NFD", s.lower())
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return " ".join(re.sub(r"[^a-z ]", " ", s).split())


def dentro(anillos, lon, lat):
    for r in anillos:
        c = False
        for k in range(len(r) - 1):
            (x1, y1), (x2, y2) = r[k], r[k + 1]
            if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1:
                c = not c
        if c:
            return True
    return False


def cerca(anillos, lon, lat, km=4):
    d = km / 111
    return any(dentro(anillos, lon + a, lat + b) for a in (-d, 0, d) for b in (-d, 0, d))


def limpio(n):
    n = re.sub(r"\(EM.*$", "", n)
    n = re.sub(r"\((INDRHI|HINDRI)\).*$", "", n)
    n = n.replace("ARPT. DEL ", "Aeropuerto del ").replace("ARPT. DE ", "Aeropuerto de ").replace("ARPT. ", "Aeropuerto ")
    n = re.sub(r",\s*(NORTE|ESTE|SUR|OESTE)\b", "", n).replace(" HOSP.MUNICIPAL", "")
    return " ".join(n.split()).strip(" ,").title()


def buscar(q):
    url = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(
        {"q": q, "countrycodes": "do", "format": "json", "limit": 5})
    time.sleep(1.1)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "station-map-builder/1.0"})
        with urllib.request.urlopen(req, timeout=30) as r:
            texto = r.read().decode()
    except Exception:
        # En algunas Mac Python no trae certificados; curl sí.
        texto = subprocess.run(["curl", "-sS", "--max-time", "30", "-A", "station-map-builder/1.0", url],
                               capture_output=True, text=True).stdout
    return [(float(x["lat"]), float(x["lon"])) for x in json.loads(texto)]


def main():
    filas = list(csv.DictReader(OBS.open(encoding="utf-8")))
    ultimo = max(f["fecha"] for f in filas)
    desde = (datetime.date.fromisoformat(ultimo) - datetime.timedelta(days=60)).isoformat()
    conocidas = list(csv.DictReader(EST.open(encoding="utf-8"))) if EST.exists() else []
    ya = {c["estacion"] for c in conocidas}
    provincia = {}
    for f in sorted(filas, key=lambda f: f["fecha"]):
        if f["fecha"] >= desde and f["estacion"] and f["provincia"]:
            provincia[f["estacion"]] = f["provincia"]
    nuevas = sorted({f["estacion"] for f in filas if f["fecha"] >= desde and f["estacion"]} - ya)
    if not nuevas:
        print("Todas las estaciones recientes ya están en el mapa.")
        return
    dom = json.loads(PROVINCIAS.read_text(encoding="utf-8"))
    poligonos = {norm(ft["properties"]["n"]): [p[0] for p in ft["geometry"]["coordinates"]] for ft in dom["features"]}
    agregadas, busquedas = [], 0
    for est in nuevas:
        prov = provincia.get(est, "")
        anillos = poligonos.get(ALIAS.get(norm(prov), norm(prov)), []) if prov else []
        if not anillos:
            print(f"Sin provincia conocida, no se ubica todavía: {est}")
            continue
        nombre, hallado = limpio(est), None
        for q in (f"{nombre}, {prov.title()}, República Dominicana", f"{nombre}, República Dominicana"):
            if busquedas >= MAX_BUSQUEDAS:
                break
            busquedas += 1
            try:
                resultados = buscar(q)
            except Exception as e:
                print(f"No se pudo buscar {est}: {e}")
                resultados = []
            hallado = next(((la, lo) for la, lo in resultados if cerca(anillos, lo, la)), None)
            if hallado:
                agregadas.append({"estacion": est, "provincia": prov, "lat": f"{hallado[0]:.4f}",
                                  "lon": f"{hallado[1]:.4f}", "ubicacion": "OpenStreetMap: " + q})
                break
        if not hallado:
            print(f"No se encontró dentro de su provincia, se reintenta luego: {est} ({prov})")
    if agregadas:
        with EST.open("w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=CAMPOS)
            w.writeheader()
            w.writerows(conocidas + agregadas)
    for a in agregadas:
        print(f"Ubicada: {a['estacion']} ({a['provincia']}) en {a['lat']}, {a['lon']}")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # el mapa nunca debe tumbar la recolección
        print("AVISO: no se pudieron ubicar estaciones nuevas:", e)
