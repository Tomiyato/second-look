"""Generate golden scoring vectors from the course simulation's own edge code.

The app's JavaScript port of the scoring rule (src/lib/scoring.js) is tested
against these vectors, so the expected values come from the original Python
`Edge.ranking()` rather than from the port itself.

Usage (reads the course folder, writes nothing there; -B stops __pycache__):

    python -B tools/make_golden.py "<course>/sim" > test/fixtures/scoring_golden.json

The course folder is read-only. Needs Python 3 with paho-mqtt importable
(edge_app imports common.mqtt_io, which imports paho); no broker is used.
"""
import json
import random
import sys

sim_dir = sys.argv[1]
sys.dont_write_bytecode = True
sys.path.insert(0, sim_dir)
from edge.edge_app import Edge  # noqa: E402


class FakeBus:
    run_id = "golden"

    def subscribe(self, topic, handler):
        pass

    def publish(self, *args, **kwargs):
        pass

    def now(self):
        return 0.0


def case(rng, idx):
    n = rng.randint(1, 6)
    grid = [0.0, 0.2, 0.25, 0.45, 0.5, 0.6, 0.75, 0.85, 0.9, 1.0]
    embryos = []
    for k in range(n):
        h = rng.choice(grid) if rng.random() < 0.6 else round(rng.random(), 4)
        embryos.append({"embryo_id": f"P01-E{k + 1}", "h_image": h})
    imaged = [e["embryo_id"] for e in embryos if rng.random() < 0.75]
    h_clinical = rng.choice([0.0, 0.15, 0.25, 0.4, 0.5, 0.6, 0.7, 1.0, round(rng.random(), 4)])
    valid = rng.choice([0, 20, 20, 20, 37])
    in_range = rng.randint(0, valid) if valid else 0
    stale = rng.random() < 0.2
    alarm = rng.random() < 0.2
    # A few deliberate ties and near-ties between the top two embryos.
    if n >= 2 and idx % 7 == 0:
        embryos[1]["h_image"] = embryos[0]["h_image"]
        for e in embryos[:2]:
            if e["embryo_id"] not in imaged:
                imaged.append(e["embryo_id"])
    return embryos, imaged, h_clinical, valid, in_range, stale, alarm


def run(seed=20261215, count=300):
    rng = random.Random(seed)
    lab = {"robot": {"id": "R1"}, "stations": {"I1": {"kind": "incubator"}}}
    out = []
    for idx in range(count):
        embryos, imaged, h_clinical, valid, in_range, stale, alarm = case(rng, idx)
        cohorts = {"patients": [{"patient_id": "P01", "dish_id": "P01-D1", "incubator": "I1",
                                 "h_clinical": h_clinical, "embryos": embryos}]}
        edge = Edge(FakeBus(), lab, {}, cohorts)
        st = edge.inc["I1"]
        st["valid"], st["in_range"], st["stale"] = valid, in_range, stale
        st["alarm"]["co2_pct"]["active"] = alarm
        edge.patients["P01"]["imaged"] = set(imaged)
        r = edge.ranking("P01")
        out.append({
            "input": {
                "embryos": [{"id": e["embryo_id"],
                             "hImage": e["h_image"] if e["embryo_id"] in imaged else None,
                             "hImageIfImaged": e["h_image"]} for e in embryos],
                "hClinical": h_clinical,
                "culture": {"validSamples": valid, "inRangeSamples": in_range,
                            "stale": stale, "alarmActive": alarm},
            },
            "expected": {
                "ranking": [{"id": row["embryo_id"], "score": row["score"]} for row in r["ranking"]],
                "delta": r["delta"], "u": r["u"], "ambiguous": r["ambiguous"],
                "missingImages": r["missing"],
            },
        })
    return {"source": "edge/edge_app.py Edge.ranking()", "seed": seed, "cases": out}


if __name__ == "__main__":
    json.dump(run(), sys.stdout, indent=1)
