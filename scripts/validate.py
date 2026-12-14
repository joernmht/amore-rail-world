"""Eval for our world: is what the agent wrote into data/world.json and data/timetable.json valid?
Pydantic models check the format (types, ranges, ids); validators check the meaning (links between
existing stations, routes that run on real tracks, stations on towns, times that go forward).
Writes data/validation.json: one row per check, and the objects that fail (for the map)."""
import json, math
from typing import Literal, Optional
from pydantic import BaseModel, Field, ValidationError, model_validator

Id = Field(pattern=r"^[A-Z]{2}$")

class Town(BaseModel):
    x: float = Field(ge=0, le=160); y: float = Field(ge=0, le=90); size: int = Field(ge=1, le=4)

class Station(BaseModel):
    id: str = Id; name: str = Field(min_length=2); x: float = Field(ge=0, le=160); y: float = Field(ge=0, le=90)
    size: int = Field(ge=1, le=4); label: Optional[Literal["n"]] = None; platforms: int = Field(ge=1, le=12)

class Link(BaseModel):
    a: str = Id; b: str = Id; tracks: Literal[1, 2]; via: list[tuple[float, float]] = []

class Service(BaseModel):
    id: str; route: list[str] = Field(min_length=2); trains: int = Field(ge=1); minutes: int = Field(gt=0)

class Terrain(BaseModel):
    towns: list[Town] = []

class World(BaseModel):
    name: str; size: tuple[int, int]; terrain: Terrain; stations: list[Station]; links: list[Link]; services: list[Service]

    @model_validator(mode="after")
    def meaning(self):
        self._issues = issues = []          # (check, object, message): soft checks, reported one by one
        ids = [s.id for s in self.stations]
        for d in {i for i in ids if ids.count(i) > 1}: issues.append(("unique ids", d, f"station id {d} used twice"))
        for l in self.links:
            for e in (l.a, l.b):
                if e not in ids: issues.append(("links between stations", f"{l.a}-{l.b}", f"{e} is not a station"))
        edges = {frozenset((l.a, l.b)) for l in self.links}
        for sv in self.services:
            for a, b in zip(sv.route, sv.route[1:]):
                if frozenset((a, b)) not in edges: issues.append(("routes on tracks", sv.id, f"no track {a}-{b}"))
        for s in self.stations:
            if not any(math.hypot(t.x - s.x, t.y - s.y) < 1 for t in self.terrain.towns): issues.append(("station on a town", s.id, f"{s.name} has no town under it"))
        for s, t in ((s, t) for i, s in enumerate(self.stations) for t in self.stations[i + 1:]):
            if math.hypot(s.x - t.x, s.y - t.y) < 15: issues.append(("stations spread out", f"{s.id}-{t.id}", f"{s.name} and {t.name} closer than 15"))
        return self

class Stop(BaseModel):
    station: str = Id; arr: Optional[int] = Field(None, ge=0); dep: Optional[int] = Field(None, ge=0)

class Train(BaseModel):
    id: str; service: str; stops: list[Stop] = Field(min_length=2)

class Timetable(BaseModel):
    trains: list[Train]

CHECKS = ["format world.json", "unique ids", "links between stations", "routes on tracks", "station on a town",
          "stations spread out", "format timetable.json", "trains on tracks", "times go forward", "services exist"]
rows, bad = {c: [] for c in CHECKS}, set()
try:
    w = World.model_validate(json.load(open("data/world.json")))
    for c, obj, msg in w._issues: rows[c].append(msg); bad.add(obj)
except ValidationError as e:
    w = None
    for er in e.errors(): rows["format world.json"].append(f"{'.'.join(map(str, er['loc']))}: {er['msg']}")
try:
    tt = Timetable.model_validate(json.load(open("data/timetable.json")))
    edges = {frozenset((l.a, l.b)) for l in (w.links if w else [])}; svs = {s.id for s in (w.services if w else [])}
    for tr in (tt.trains if w else []):  # meaning needs a valid world
        if tr.service not in svs: rows["services exist"].append(f"{tr.id}: unknown service {tr.service}")
        t = -1
        for a, b in zip(tr.stops, tr.stops[1:]):
            if frozenset((a.station, b.station)) not in edges: rows["trains on tracks"].append(f"{tr.id}: no track {a.station}-{b.station}"); bad.add(tr.id)
        for s in tr.stops:
            for v in (s.arr, s.dep):
                if v is not None:
                    if v < t: rows["times go forward"].append(f"{tr.id} at {s.station}: time goes backwards"); bad.add(tr.id)
                    t = v
except ValidationError as e:
    for er in e.errors(): rows["format timetable.json"].append(f"{'.'.join(map(str, er['loc']))}: {er['msg']}")

out = {"tool": "Pydantic " + __import__("pydantic").VERSION,
       "checks": [{"name": c, "ok": not rows[c], "skipped": w is None and not c.startswith("format"), "errors": rows[c][:4], "n": len(rows[c])} for c in CHECKS], "bad": sorted(bad)}
json.dump(out, open("data/validation.json", "w"), indent=1, ensure_ascii=False)
for c in out["checks"]: print("SKIP" if c["skipped"] else "OK  " if c["ok"] else "FAIL", c["name"], *c["errors"][:2])
