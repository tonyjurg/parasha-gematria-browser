"""Join the published verse TF-IDF features to the browser's pinned portions."""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from tf.core.data import Data
from tf.core.timestamp import Timestamp

from data_codec import expand_document
from export_parashot import ROOT, digest

SUFFIX = "hechrechi_full_ketiv_torah"
BUCKETS = 32


def load_features(repository, manifest):
    result = {}
    with TemporaryDirectory() as scratch:
        for kind in ("tfidf", "idf", "df", "match"):
            name = f"gem_{kind}_{SUFFIX}.tf"
            source = repository / "tf/2021" / name
            if digest(source) != manifest["features"][name]:
                raise ValueError(f"Feature checksum mismatch: {name}")
            # Let Text-Fabric decode its compressed ranges and implicit slot IDs.
            # Its binary cache belongs in scratch space, outside the source checkout.
            path = Path(scratch) / name
            path.write_bytes(source.read_bytes())
            feature = Data(path.as_posix(), Timestamp(silent="deep"))
            if not feature.load(silent="deep"):
                raise ValueError(f"Could not read {name}")
            result[kind] = feature.data
    return result


def export_map(repository, data_dir):
    manifest = json.loads((repository / "provenance/2021/torah-edges.json").read_text())
    lock = json.loads((ROOT / "source-lock.json").read_text())
    inputs = manifest["inputs"]
    if (inputs["bhsa"]["commit"] != lock["bhsa"]["commit"]
            or any(lock["gematria"]["sha256"].get(k) != v for k, v in inputs["gematria"].items())):
        raise ValueError("The score features and browser use different source data")
    features = load_features(repository, manifest)
    edges = features["match"]
    groups = {}
    connected = defaultdict(set)
    seen = set()
    for portion in range(1, 55):
        doc = expand_document(json.loads((data_dir / f"{portion:02}.json").read_bytes()))
        method = doc["methods"].index("hechrechi")
        words = {w["id"]: w for w in doc["words"]}
        for verse in doc["verses"]:
            counts = Counter()
            rows = {}
            for slot in verse["words"]:
                w = words[slot]
                value = w["values"]["full_ketiv"][method]
                if w["forms"]["ketiv"]["start"] != slot or not value:
                    continue
                seen.add(slot)
                counts[value] += 1
                linked = int(slot in edges)
                if linked:
                    connected[value].add(slot)
                score = features["tfidf"][slot]
                _, chapter, number = verse["ref"]
                rows[value] = [portion, chapter, number, score, linked]
                if value not in groups:
                    groups[value] = {"df": features["df"][slot], "idf": features["idf"][slot], "verses": []}
            for value, row in rows.items():
                groups[value]["verses"].append([*row, counts[value]])
    if seen != set(features["tfidf"]) or any(len(g["verses"]) != g["df"] for g in groups.values()):
        raise ValueError("Browser verse coverage differs from the Torah features")
    # Each connected value forms a complete graph. One flag per verse can thus
    # preserve the published links, including borderline scores rounded to 0.500.
    for nodes in connected.values():
        for slot in nodes:
            if len(edges[slot]) != len(nodes) - 1 or slot in edges[slot] or not nodes.issuperset(edges[slot]):
                raise ValueError("Cannot represent this edge scope with verse flags")
    buckets = [{} for _ in range(BUCKETS)]
    for value, group in sorted(groups.items()):
        group["verses"].sort(key=lambda row: (-row[3], *row[:3]))
        buckets[value % BUCKETS][value] = group
    target = data_dir / "torah-map"
    target.mkdir(exist_ok=True)
    for index, bucket in enumerate(buckets):
        (target / f"{index}.json").write_text(json.dumps(bucket, separators=(",", ":")) + "\n", encoding="utf-8")
    (target / "source.json").write_text(json.dumps({
        "repository": manifest["metadata"]["website"], "license": manifest["metadata"]["license"],
        "bhsaCommit": inputs["bhsa"]["commit"], "features": manifest["features"],
        "summary": manifest["summary"]
    }, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gematria_repository", type=Path)
    args = parser.parse_args()
    export_map(args.gematria_repository, ROOT / "site/data")
