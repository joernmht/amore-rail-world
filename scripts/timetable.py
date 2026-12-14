"""Hourly timetable 06:00-09:00 for our three lines, both directions.
Running time = track length / 3 (about 1 minute per 3 map units), rounded up."""
import json, math

w = json.load(open("data/world.json"))
st = {s["id"]: s for s in w["stations"]}

def run_min(a, b):
    l = next(l for l in w["links"] if {l["a"], l["b"]} == {a, b})
    pts = [(st[a]["x"], st[a]["y"]), *map(tuple, l.get("via", [])), (st[b]["x"], st[b]["y"])]
    return math.ceil(sum(math.dist(p, q) for p, q in zip(pts, pts[1:])) / 3)

# service, from, to, minute past the hour (each direction)
LINES = [("ICE 1", "BE", "LE", 0, 5), ("ICE 2", "BE", "DD", 15, 5), ("RE 3", "LE", "DD", 30, 5), ("RB 4", "HA", "LE", 40, 15)]  # last: return leaves this much later (single track: after the first has arrived)
trains = []
for sv, a, b, m, back in LINES:
    r = run_min(a, b)
    for k, (o, d) in enumerate([(a, b), (b, a)]):
        for h in range(6, 9):
            dep = h * 60 + m + back * k
            trains.append({"id": f"{sv}-{len([t for t in trains if t['service'] == sv]) + 1}", "service": sv,
                           "stops": [{"station": o, "dep": dep}, {"station": d, "arr": dep + r}]})
    print(sv, a, "-", b, r, "min")
json.dump({"trains": trains}, open("data/timetable.json", "w"), indent=1)
print(len(trains), "trains")
