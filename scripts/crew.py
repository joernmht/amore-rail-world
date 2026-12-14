"""Crew rescheduling after a disruption, after Potthoff, Huisman & Desaulniers (2010), model (1)-(4),
solved over a finite library of completions K^delta (as in the FrontierOR released variant), not by column generation.

Our case: drivers were planned on data/timetable.json; the trains now run as in data/solution.json (delays from the
single-track model). At the rescheduling time T0 some planned connections are broken. For every unfinished duty
delta choose exactly one completion k (3); every task i not yet started is driven or cancelled (2).

  min  sum_delta sum_k c_k^delta x_k^delta + sum_i f_i y_i                          (1)
  s.t. sum_delta sum_k a_ik^delta x_k^delta + y_i >= 1     for all tasks i           (2)
       sum_k x_k^delta = 1                                 for all duties delta      (3)
       x, y binary                                                                   (4)"""
import json, pulp

T0, MC, DEPTH, OVERTIME = 420, 5, 4, 60      # rescheduling 07:00, min. connection, max tasks per completion, horizon
C_CHANGE, C_TASK, C_TRANSFER, F_CANCEL = 100, 20, 10, 1000   # duty change, new task, new transfer, cancel A-to-B task

plan = {t["id"]: t for t in json.load(open("data/timetable.json"))["trains"]}
now = {t["id"]: t for t in json.load(open("data/solution.json"))["trains"]}
task = lambda tt, i: (tt[i]["stops"][0]["station"], tt[i]["stops"][0]["dep"], tt[i]["stops"][-1]["station"], tt[i]["stops"][-1]["arr"])

# original crew schedule on the planned timetable: greedy chaining, driver's base = first departure station
duties = []
for i in sorted(plan, key=lambda i: task(plan, i)[1]):
    ds, dt, as_, at = task(plan, i)
    free = [d for d in duties if d["at"] == ds and d["free"] + MC <= dt]
    d = min(free, key=lambda d: d["free"]) if free else None
    if not d: d = {"id": f"D{len(duties) + 1}", "base": ds, "tasks": [], "start": dt}; duties.append(d)
    d["tasks"].append(i); d["at"], d["free"], d["end"] = as_, at, at

# state at T0 under the modified timetable: done tasks, the driver's current station cs and time he is free
N = [i for i in now if task(now, i)[1] >= T0]                      # tasks not started
Delta = []
for d in duties:
    rest = [i for i in d["tasks"] if task(now, i)[1] >= T0]
    if not rest: continue                                         # finished duty
    past = [i for i in d["tasks"] if task(now, i)[1] < T0]
    cs, free = (task(now, past[-1])[2], task(now, past[-1])[3]) if past else (task(now, rest[0])[0], T0)
    Delta.append({**d, "rest": rest, "cs": cs, "free": free, "horizon": d["end"] + OVERTIME})

def cost(d, k):
    if k == d["rest"]: return 0
    new_tasks = sum(i not in d["rest"] for i in k)
    old_pairs = set(zip(d["rest"], d["rest"][1:]))
    return C_CHANGE + C_TASK * new_tasks + C_TRANSFER * sum(p not in old_pairs for p in zip(k, k[1:]))

def completions(d):   # finite K^delta: empty, unchanged if still feasible, all chains of <= DEPTH tasks from cs
    K = [[]]
    def grow(seq, st, t):
        for i in N:
            ds, dt, as_, at = task(now, i)
            if ds == st and dt >= t + (MC if seq or d["free"] > T0 else 0) and at <= d["horizon"] and i not in seq:
                K.append(seq + [i])
                if len(seq) + 1 < DEPTH: grow(seq + [i], as_, at)
    grow([], d["cs"], d["free"])
    return K

m = pulp.LpProblem("OCRSP", pulp.LpMinimize)
x, K = {}, {}
for d in Delta:
    K[d["id"]] = completions(d)
    for k_i, k in enumerate(K[d["id"]]): x[d["id"], k_i] = m.add_variable(f"x_{d['id']}_{k_i}", cat="Binary")
y = {i: m.add_variable(f"y_{i.replace(' ', '')}", cat="Binary") for i in N}
c = {(d["id"], k_i): cost(d, k) for d in Delta for k_i, k in enumerate(K[d["id"]])}
m += pulp.lpSum(c[v] * x[v] for v in x) + pulp.lpSum(F_CANCEL * y[i] for i in N)                       # (1)
for i in N: m += pulp.lpSum(x[d["id"], k_i] for d in Delta for k_i, k in enumerate(K[d["id"]]) if i in k) + y[i] >= 1   # (2)
for d in Delta: m += pulp.lpSum(x[d["id"], k_i] for k_i in range(len(K[d["id"]]))) == 1                 # (3)
m.solve(pulp.HiGHS(msg=False))

broken = [d["id"] for d in Delta if not any(k == d["rest"] for k in K[d["id"]])]
out = {"paper": "Potthoff, Huisman, Desaulniers (2010), Transportation Science 44(4)", "T0": T0,
       "formulas": ["min Σδ Σk c_k^δ x_k^δ + Σi f_i y_i", "Σδ Σk a_ik^δ x_k^δ + y_i ≥ 1   ∀ tasks i",
                    "Σk x_k^δ = 1   ∀ duties δ", "x, y ∈ {0,1}"],
       "n_tasks": len(N), "n_duties": len(Delta), "n_columns": len(x), "broken": broken,
       "cancelled": [i for i in N if y[i].value() > .5], "cost": round(pulp.value(m.objective)), "duties": []}
for d in Delta:
    k = next(K[d["id"]][k_i] for k_i in range(len(K[d["id"]])) if x[d["id"], k_i].value() > .5)
    out["duties"].append({"id": d["id"], "base": d["base"], "at": d["cs"], "old": d["rest"], "new": k, "changed": k != d["rest"],
                          "cost": cost(d, k), "path": [task(now, k[0])[0]] + [task(now, i)[2] for i in k] if k else [d["cs"]],
                          "old_path": [task(now, d["rest"][0])[0]] + [task(now, i)[2] for i in d["rest"]]})
out["cancelled_paths"] = [[task(now, i)[0], task(now, i)[2]] for i in out["cancelled"]]
json.dump(out, open("data/crew.json", "w"), indent=1, ensure_ascii=False)
print(f"{len(N)} tasks, {len(Delta)} duties, {len(x)} columns; broken duties: {broken}")
for d in out["duties"]:
    if d["changed"]: print(d["id"], "was", d["old"], "now", d["new"], "cost", d["cost"])
print("cancelled", out["cancelled"], "objective", out["cost"])
