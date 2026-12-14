"""Line planning, cost model: how many trains per hour on each line so that every passenger has a seat,
at minimum operating cost.

  min   sum_l c_l * f_l                                  operating cost per hour
  s.t.  sum_{l : e in l} cap_l * f_l >= d_e   for all e  demand on every track section, each direction
        f_l in {0, 1, ..., 4}                            trains per hour on line l

  c_l   = running minutes of line l (both directions) * cost per train minute of its class   (data/costs.json)
  cap_l = seats of one train of line l
  d_e   = passengers per peak hour on section e: demand (data/demand.json) routed on the shortest path"""
import json, math, heapq, pulp

w = json.load(open("data/world.json")); cost = json.load(open("data/costs.json")); dem = json.load(open("data/demand.json"))
st = {s["id"]: s for s in w["stations"]}

def length(l):
    pts = [(st[l["a"]]["x"], st[l["a"]]["y"]), *map(tuple, l.get("via", [])), (st[l["b"]]["x"], st[l["b"]]["y"])]
    return sum(math.dist(p, q) for p, q in zip(pts, pts[1:]))
L = {frozenset((l["a"], l["b"])): length(l) for l in w["links"]}
served = {frozenset((a, b)) for sv in w["services"] for a, b in zip(sv["route"], sv["route"][1:])}  # passengers ride only where lines run
run = lambda a, b: math.ceil(L[frozenset((a, b))] / 3)

def path(a, b):  # shortest path (Dijkstra) on map length
    q, seen = [(0, a, [a])], set()
    while q:
        d, u, p = heapq.heappop(q)
        if u == b: return p
        if u in seen: continue
        seen.add(u)
        for e, le in L.items():
            if u in e and e in served: v = next(iter(e - {u})); heapq.heappush(q, (d + le, v, p + [v]))

# d_e: passengers per peak hour on each directed section
d = {}
for o in dem["od"]:
    p = path(o["from"], o["to"])
    for a, b in zip(p, p[1:]): d[a, b] = d.get((a, b), 0) + o["trips"] * cost["peak_hour_share"]

lines = w["services"]; cls = lambda sv: sv["id"].split()[0]
c = {sv["id"]: 2 * sum(run(a, b) for a, b in zip(sv["route"], sv["route"][1:])) * cost["operate_per_train_min"][cls(sv)] for sv in lines}
cap = {sv["id"]: cost["seats"][cls(sv)] for sv in lines}
covers = lambda sv, a, b: any({x, y} == {a, b} for x, y in zip(sv["route"], sv["route"][1:]))

m = pulp.LpProblem("line_planning", pulp.LpMinimize)
f = {l: m.add_variable(f"f_{l.replace(' ', '')}", lowBound=0, upBound=4, cat="Integer") for l in c}
m += pulp.lpSum(c[l] * f[l] for l in c)
for (a, b), de in d.items():
    m += pulp.lpSum(cap[sv["id"]] * f[sv["id"]] for sv in lines if covers(sv, a, b)) >= de
r = m.solve(pulp.HiGHS(msg=False)); print("solver status", r)

F = {l: round(f[l].value()) for l in c}
sections = [{"a": a, "b": b, "demand": round(de), "seats": sum(cap[sv["id"]] * F[sv["id"]] for sv in lines if covers(sv, a, b))} for (a, b), de in d.items()]
out = {"objective": "min Σ_l c_l · f_l", "constraints": ["Σ_{l ∋ e} cap_l · f_l ≥ d_e   ∀ sections e", "f_l ∈ {0,…,4}"],
       "total_cost_per_hour": round(pulp.value(m.objective)),
       "lines": [{"id": l, "route": sv["route"], "c": c[l], "cap": cap[l], "f": F[l]} for sv in lines for l in [sv["id"]]],
       "sections": sections}
json.dump(out, open("data/lineplan.json", "w"), indent=1)
for x in out["lines"]: print(x["id"], "f =", x["f"], " c =", x["c"], " cap =", x["cap"])
for s in sections: print(s["a"], "->", s["b"], s["demand"], "<=", s["seats"])
print("cost per hour", out["total_cost_per_hour"])
