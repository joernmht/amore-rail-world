"""Hourly timetable 06:00-09:00 for our lines, both directions.
Running time = track length / 3 (about 1 minute per 3 map units), rounded up; 2 min dwell at intermediate stops."""
import json, math

w = json.load(open("data/world.json"))
st = {s["id"]: s for s in w["stations"]}
DWELL = 2

def run_min(a, b):
    l = next(l for l in w["links"] if {l["a"], l["b"]} == {a, b})
    pts = [(st[a]["x"], st[a]["y"]), *map(tuple, l.get("via", [])), (st[b]["x"], st[b]["y"])]
    if l["a"] != a: pts.reverse()
    return math.ceil(sum(math.dist(p, q) for p, q in zip(pts, pts[1:])) / 3)

# service, route, minute past the hour forward, minute past the hour back
# (single track Halle-Leipzig: RB 4 uses :40-:50 and :55-:05, RE 5 uses :10-:20 and :23-:33)
MIN = {"ICE 1": (0, 5), "ICE 2": (15, 20), "RE 3": (30, 35), "RB 4": (40, 55), "RE 5": (10, 55),
       "S 1": (0, 30), "RE 6": (25, 30), "RB 7": (5, 50), "RE 8": (20, 45), "RB 9": (10, 40), "RE 10": (35, 40), "RB 11": (0, 30)}  # commuter: track is full, so S 1 clashes with RB 4 and RE 5 on the single track
LINES = [(sv["id"], sv["route"], *MIN[sv["id"]]) for sv in w["services"]]  # routes come from world.json
trains = []
for sv, route, m_fw, m_bw in LINES:
    for r, m in ((route, m_fw), (route[::-1], m_bw)):
        for h in range(6, 9):
            t, stops = h * 60 + m, [{"station": r[0], "dep": h * 60 + m}]
            for a, b in zip(r, r[1:]):
                t += run_min(a, b)
                stops.append({"station": b, "arr": t})
                if b != r[-1]:
                    t += DWELL; stops[-1]["dep"] = t
            n = len([x for x in trains if x["service"] == sv]) + 1
            trains.append({"id": f"{sv}-{n}", "service": sv, "stops": stops})
    print(sv, "-".join(route), sum(run_min(a, b) for a, b in zip(route, route[1:])), "min running")
json.dump({"trains": trains}, open("data/timetable.json", "w"), indent=1)
print(len(trains), "trains")
