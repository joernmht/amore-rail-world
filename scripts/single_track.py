"""Single track = shared resource. Find conflicts in the timetable, then let a MILP decide
the order of trains on each single-track section with minimal total delay.

Variables:  dep[i,k], arr[i,k]  times of train i at its k-th stop (never earlier than planned)
            y[i,j,s] = 1 if train i uses section s before train j (binary)
Objective:  minimise the sum of arrival delays at all stops."""
import json, itertools, pulp

w = json.load(open("data/world.json"))
tt = json.load(open("data/timetable.json"))["trains"]
single = {frozenset((l["a"], l["b"])) for l in w["links"] if l.get("tracks", 1) < 2}
H, DWELL, M = 2, 2, 1000  # headway after a train has cleared the section (min), min. dwell, big-M

# every use of a single-track section: (train, stop index, section, planned from, to)
uses = [(i, k, frozenset((p[k]["station"], p[k + 1]["station"])), p[k]["dep"], p[k + 1]["arr"])
        for i, tr in enumerate(tt) for p in [tr["stops"]] for k in range(len(p) - 1)
        if frozenset((p[k]["station"], p[k + 1]["station"])) in single]

conflicts = []
for (i, k, s, a0, a1), (j, l, s2, b0, b1) in itertools.combinations(uses, 2):
    if s == s2 and a0 < b1 + H and b0 < a1 + H:
        a, b = sorted(s)
        conflicts.append({"a": a, "b": b, "trains": [tt[i]["id"], tt[j]["id"]], "from": max(a0, b0), "to": min(a1, b1)})
json.dump({"conflicts": conflicts}, open("data/conflicts.json", "w"), indent=1)

m = pulp.LpProblem("single_track", pulp.LpMinimize)
dep, arr = {}, {}
for i, tr in enumerate(tt):
    p = tr["stops"]
    for k, x in enumerate(p):
        if "dep" in x: dep[i, k] = m.add_variable(f"dep_{i}_{k}", lowBound=x["dep"])
        if "arr" in x: arr[i, k] = m.add_variable(f"arr_{i}_{k}", lowBound=x["arr"])
    for k in range(len(p) - 1):
        m += arr[i, k + 1] - dep[i, k] == p[k + 1]["arr"] - p[k]["dep"]          # running time
        if k > 0: m += dep[i, k] >= arr[i, k] + DWELL                             # dwell
m += pulp.lpSum(arr[i, k] - tt[i]["stops"][k]["arr"] for (i, k) in arr)          # total delay

for (i, k, s, a0, a1), (j, l, s2, b0, b1) in itertools.combinations(uses, 2):
    if s != s2 or abs(a0 - b0) > 60: continue                                     # only nearby pairs
    y = m.add_variable(f"y_{i}_{j}_{k}_{l}", cat="Binary")
    m += dep[j, l] >= arr[i, k + 1] + H - M * (1 - y)                              # i first, then j
    m += dep[i, k] >= arr[j, l + 1] + H - M * y                                    # j first, then i

m.solve(pulp.HiGHS(msg=False))
print(len(conflicts), "conflicts")
sol = []
for i, tr in enumerate(tt):
    stops = []
    for k, x in enumerate(tr["stops"]):
        n = {"station": x["station"]}
        if (i, k) in arr: n["arr"] = round(arr[i, k].value())
        if (i, k) in dep: n["dep"] = round(dep[i, k].value())
        stops.append(n)
    sol.append({**tr, "stops": stops})
    d = stops[-1]["arr"] - tr["stops"][-1]["arr"]
    if d: print(tr["id"], f"+{d} min")
total = round(pulp.value(m.objective))
json.dump({"total_delay_min": total, "trains": sol}, open("data/solution.json", "w"), indent=1)
print("total delay", total, "min")
