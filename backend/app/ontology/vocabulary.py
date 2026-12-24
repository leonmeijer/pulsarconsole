"""Resolve a pinned, entirely local LinkML release. No network imports."""

import asyncio
import json
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
from urllib.parse import quote

from rdflib import OWL, RDF, SH, Graph, Literal, Namespace, URIRef

from app.core.indentiadb import IndentiaDB, StoreError

ROOT = Path(__file__).parent
ONTO = Namespace("https://id.indentia.ai/ontology/")
TYPE = RDF.type.n3()
XSD = "http://www.w3.org/2001/XMLSchema#"
TBOX = "<https://id.indentia.ai/sources/_/ontology>"
REFERENCE = "<https://id.indentia.ai/sources/_/reference>"


@lru_cache
def release(root: Path = ROOT):
    raw = (root / "ontology.lock.json").read_bytes()
    lock = json.loads(raw)
    modules = lock["modules"]
    if [(m["layer"], m["file"]) for m in modules] != [
        ("L2", "pulsar.ttl"),
        ("L3", "console.ttl"),
    ] or lock["shapes"]["file"] != "shapes.ttl":
        raise StoreError("Unexpected module closure")
    tbox = Graph()
    reference = Graph()
    pin = URIRef(lock["id"])
    reference.add((pin, ONTO.lockDigest, Literal(sha256(raw).hexdigest())))
    for item in [*modules, lock["shapes"]]:
        data = (root / item["file"]).read_bytes()
        if sha256(data).hexdigest() != item["sha256"]:
            raise StoreError(f"Ontology digest mismatch for {item['file']}")
        graph = Graph().parse(data=data, format="turtle")
        if "layer" not in item:
            if list(graph.triples((None, OWL.imports, None))):
                raise StoreError("Unexpected shape import")
            reference += graph
            reference.add((pin, ONTO.artefactDigest, Literal(item["sha256"])))
            continue
        node = URIRef(item["id"])
        version = URIRef(item["versionIRI"])
        imports = (
            {(node, OWL.imports, URIRef(modules[0]["versionIRI"]))}
            if item["layer"] == "L3"
            else set()
        )
        if (
            set(graph.triples((None, OWL.imports, None))) != imports
            or set(graph.subjects(RDF.type, OWL.Ontology)) != {node}
            or set(graph.objects(node, OWL.versionIRI)) != {version}
            or set(graph.objects(node, ONTO.layer)) != {Literal(item["layer"])}
        ):
            raise StoreError("Invalid ontology import or pin")
        reference.add((version, ONTO.inLockfile, pin))
        reference.add((pin, ONTO.resolvedVersion, version))
        reference.add((version, ONTO.artefactDigest, Literal(item["sha256"])))
        tbox += graph
    declared = {
        str(n)
        for cls in [OWL.Class, OWL.DatatypeProperty, OWL.ObjectProperty]
        for n in tbox.subjects(RDF.type, cls)
    }
    if set(lock["terms"].values()) != declared or len(declared) != len(lock["terms"]):
        raise StoreError("Unknown or duplicate vocabulary terms")
    profiles = {"I": Graph(), "T": Graph(), "B": Graph()}
    for subject in set(reference.subjects()):
        if not any((subject, RDF.type, t) in reference for t in (SH.NodeShape, SH.PropertyShape)):
            continue
        category = str(reference.value(subject, ONTO.shapeClass))
        if category not in profiles or any(
            set(reference.objects(subject, p)) != {Literal(v)}
            for p, v in (
                (ONTO.shaclProfile, "core"),
                (ONTO.validationEngine, "pyshacl"),
                (ONTO.failMode, "closed"),
            )
        ):
            raise StoreError("Unsupported SHACL execution profile")
        for triple in reference.triples((subject, None, None)):
            profiles[category].add(triple)
    return lock["terms"], tbox, reference, profiles


def term(key: str) -> str:
    return f"<{release()[0][key]}>"


def kind(subject: str, name: str) -> str:
    return f"{subject} {TYPE} {term(name)} ."


def link(subject: str, predicate: str, obj: str) -> str:
    return f"{subject} {term(predicate)} {obj} ."


def resource(db: IndentiaDB, cls: str, identifier: object) -> str:
    domain = release()[0][cls].split("/")[-2]
    return f"<{db.base}{domain}/{cls.lower()}/{db.tenant}/pulsar-console/{quote(str(identifier), safe='')}>"


def triples(graph: Graph) -> set[str]:
    return {f"{s.n3()} {p.n3()} {o.n3()} ." for s, p, o in graph}


def check(data: Graph, category: str) -> None:
    from pyshacl import validate

    ok, report, _ = validate(
        data, shacl_graph=release()[3][category], do_owl_imports=False, abort_on_first=True
    )
    if not ok:
        # Never log data values from the validation report.
        path = next(report.objects(None, SH.resultPath), "node")
        raise StoreError(f"SHACL {category} validation failed at {path}")


async def validate_instances(statements: set[str]) -> None:
    def run():
        data = Graph().parse(data="\n".join(statements), format="turtle")
        check(data, "I")
        check(data, "B")

    if statements:
        await asyncio.to_thread(run)
