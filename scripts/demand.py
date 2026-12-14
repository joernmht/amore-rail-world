"""Travel demand between our towns: a simple gravity model, T_ij = k * P_i * P_j / d_ij^2."""
import json, itertools

POP = {"BE": 3_700_000, "LE": 620_000, "DD": 565_000, "HA": 240_000}   # inhabitants (rounded, real cities)
KM = {("BE", "LE"): 150, ("BE", "DD"): 165, ("LE", "DD"): 100,
      ("HA", "LE"): 40, ("HA", "BE"): 170, ("HA", "DD"): 140}  # real road distance, km
K = 1.2e-4  # calibration: Berlin-Leipzig ~ 12,000 trips/day per direction

od = []
for a, b in itertools.combinations(POP, 2):
    d = KM.get((a, b)) or KM[(b, a)]
    t = round(K * POP[a] * POP[b] / d**2 / 100) * 100
    od.append({"from": a, "to": b, "trips": t})
    od.append({"from": b, "to": a, "trips": t})

json.dump({"unit": "trips per day", "model": "gravity: k·Pi·Pj/d²", "od": od},
          open("data/demand.json", "w"), indent=1)
for o in od:
    print(o)
