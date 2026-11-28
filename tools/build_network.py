"""Construit game/data/network.json a partir du GTFS Grand Reims Mobilites.

Usage : python -I tools/build_network.py data/raw/gtfs game/data/network.json 2026-12-08

Sortie : coordonnees locales en metres (x = est, z = -nord), origine = cathedrale.
Contenu : la ligne O1 (trajet principal de chaque sens, horaires du jour choisi)
et le tram (tous les trajets du jour, toutes variantes de trace).
"""
import json
import math
import sys
from datetime import date

import pandas as pd

LAT0, LON0 = 49.25362, 4.03404  # cathedrale Notre-Dame de Reims
KX = math.radians(1) * 6371000 * math.cos(math.radians(LAT0))
KZ = math.radians(1) * 6371000


def to_local(lat, lon):
    return round((lon - LON0) * KX, 1), round(-(lat - LAT0) * KZ, 1)


def hms(t):
    h, m, s = (int(v) for v in t.split(":"))
    return h * 3600 + m * 60 + s


def active_services(g, day):
    cal = pd.read_csv(f"{g}/calendar.txt", dtype=str)
    cd = pd.read_csv(f"{g}/calendar_dates.txt", dtype=str)
    ymd = day.strftime("%Y%m%d")
    dow = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"][day.weekday()]
    on = set(cal[(cal.start_date <= ymd) & (cal.end_date >= ymd) & (cal[dow] == "1")].service_id)
    on |= set(cd[(cd.date == ymd) & (cd.exception_type == "1")].service_id)
    on -= set(cd[(cd.date == ymd) & (cd.exception_type == "2")].service_id)
    return on


def main(g, out, day_str):
    day = date.fromisoformat(day_str)
    stops = pd.read_csv(f"{g}/stops.txt", dtype={"stop_id": str, "parent_station": str})
    routes = pd.read_csv(f"{g}/routes.txt", dtype=str).set_index("route_id")
    trips = pd.read_csv(f"{g}/trips.txt", dtype=str)
    st = pd.read_csv(f"{g}/stop_times.txt", dtype=str,
                     usecols=["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"])
    shapes = pd.read_csv(f"{g}/shapes.txt", dtype={"shape_id": str})

    services = active_services(g, day)
    trips = trips[trips.service_id.isin(services)]
    print(f"{day_str} : {len(services)} services actifs, {len(trips)} trajets")

    stop_xy = {r.stop_id: to_local(r.stop_lat, r.stop_lon) for r in stops.itertuples()}
    stop_name = dict(zip(stops.stop_id, stops.stop_name))

    st = st[st.trip_id.isin(trips.trip_id)].copy()
    st["seq"] = st.stop_sequence.astype(int)
    st = st.sort_values(["trip_id", "seq"])
    st_by_trip = {k: v for k, v in st.groupby("trip_id")}
    trips = trips[trips.trip_id.isin(st_by_trip)]

    # Beaucoup de trajets n'ont pas de shape_id : on leur donne le trace le plus court
    # (meme ligne, meme sens) qui passe par tous leurs arrets.
    cand = {}
    for r in trips[trips.shape_id.notna()].itertuples():
        names = {stop_name[s] for s in st_by_trip[r.trip_id].stop_id}
        cand.setdefault((r.route_id, r.direction_id), []).append((names, len(names), r.shape_id))
    filled = []
    for r in trips.itertuples():
        if isinstance(r.shape_id, str):
            filled.append(r.shape_id)
            continue
        names = {stop_name[s] for s in st_by_trip[r.trip_id].stop_id}
        opts = [c for c in cand.get((r.route_id, r.direction_id), []) if names <= c[0]]
        filled.append(min(opts, key=lambda c: c[1])[2] if opts else None)
    n_missing = trips.shape_id.isna().sum()
    trips = trips.assign(shape_id=filled)
    print(f"  trace attribue a {n_missing - trips.shape_id.isna().sum()}/{n_missing} trajets qui n'en avaient pas")
    trips = trips[trips.shape_id.notna()]

    used_shapes = {}

    def shape_ref(sid):
        if sid not in used_shapes:
            s = shapes[shapes.shape_id == sid].sort_values("shape_pt_sequence")
            used_shapes[sid] = [list(to_local(a, b)) for a, b in zip(s.shape_pt_lat, s.shape_pt_lon)]
        return sid

    def pattern(trip_id):
        rows = st_by_trip[trip_id]
        return tuple(rows.stop_id)

    def times(trip_id):
        rows = st_by_trip[trip_id]
        return [[hms(a), hms(d)] for a, d in zip(rows.arrival_time, rows.departure_time)]

    def stop_list(pat):
        return [{"id": s, "name": stop_name[s], "x": stop_xy[s][0], "z": stop_xy[s][1]} for s in pat]

    # --- Ligne O1 : trace principal de chaque sens --------------------------------
    o1 = trips[trips.route_id == "O1"]
    o1_dirs = []
    for d in ["0", "1"]:
        td = o1[o1.direction_id == d]
        main_shape = td.shape_id.value_counts().index[0]
        td = td[td.shape_id == main_shape]
        pats = td.trip_id.map(pattern)
        main_pat = pats.value_counts().index[0]
        td = td[pats == main_pat]
        tl = sorted(({"id": t, "t": times(t)} for t in td.trip_id), key=lambda x: x["t"][0][1])
        o1_dirs.append({
            "dir": int(d),
            "headsign": td.trip_headsign.iloc[0],
            "shape": shape_ref(main_shape),
            "stops": stop_list(main_pat),
            "trips": tl,
        })
        print(f"O1 sens {d} -> {td.trip_headsign.iloc[0]} : {len(tl)} departs, {len(main_pat)} arrets")

    # --- Tram : tous les trajets du jour ------------------------------------------
    tt = trips[trips.route_id == "TRAM"]
    patterns = {}
    tram_trips = []
    for r in tt.itertuples():
        pat = pattern(r.trip_id)
        key = (r.shape_id, pat)
        if key not in patterns:
            patterns[key] = {"shape": shape_ref(r.shape_id), "dir": int(r.direction_id),
                             "headsign": r.trip_headsign, "stops": stop_list(pat)}
        tram_trips.append({"p": list(patterns).index(key), "t": times(r.trip_id)})
    tram_trips.sort(key=lambda x: x["t"][0][1])
    print(f"TRAM : {len(tram_trips)} trajets, {len(patterns)} variantes de parcours")

    data = {
        "origin": {"lat": LAT0, "lon": LON0},
        "date": day_str,
        "feed": "Grand Reims Mobilites (GTFS, licence ouverte Etalab)",
        "shapes": used_shapes,
        "o1": {"color": "#" + routes.loc["O1", "route_color"], "name": routes.loc["O1", "route_long_name"],
               "dirs": o1_dirs},
        "tram": {"color": "#" + routes.loc["TRAM", "route_color"], "patterns": list(patterns.values()),
                 "trips": tram_trips},
    }
    with open(out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"-> {out}")


if __name__ == "__main__":
    main(*sys.argv[1:4])
