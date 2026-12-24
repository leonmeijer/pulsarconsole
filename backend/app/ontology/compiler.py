"""Offline LinkML subset used by this application. Regenerate with python -m app.ontology.compiler."""

import json
from hashlib import sha256
from pathlib import Path

import yaml
from rdflib import OWL, RDF, RDFS, SH, XSD, Graph, Literal, Namespace, URIRef

ROOT = Path(__file__).parent
ONTO = Namespace("https://id.indentia.ai/ontology/")
SHAPE = Namespace(ONTO["shape/_/pulsar-console/"])
TYPES = {
    "string": XSD.string,
    "double": XSD.double,
    "integer": XSD.integer,
    "datetime": XSD.dateTime,
}


def declare(graph, node, spec):
    for prop, field, suffix in [
        (RDFS.label, "title", "label_nl"),
        (RDFS.comment, "description", "comment_nl"),
    ]:
        graph.add((node, prop, Literal(spec[field], lang="en")))
        graph.add((node, prop, Literal(spec["annotations"][suffix], lang="nl")))


def shape(graph, node, cls, category="I"):
    graph.add((node, RDF.type, cls))
    for prop, value in [
        (ONTO.shapeClass, category),
        (ONTO.shaclProfile, "core"),
        (ONTO.validationEngine, "pyshacl"),
        (ONTO.failMode, "closed"),
    ]:
        graph.add((node, prop, Literal(value)))


def turtle(graph, prefixes):
    # All shapes are named. Stable ordering keeps digests independent of hash seed.
    for prefix, uri in prefixes.items():
        graph.bind(prefix, uri, replace=True)
    return (graph.serialize(format="turtle").rstrip() + "\n").encode()


def compile_bundle(root=ROOT):
    module, profile = (
        yaml.safe_load((root / f"{name}.yaml").read_text()) for name in ("pulsar", "console")
    )
    if (
        module["imports"] != ["linkml:types"]
        or profile["imports"] != ["linkml:types", "pulsar"]
        or profile["annotations"]["importVersion"] != module["annotations"]["versionIRI"]
    ):
        raise ValueError("Unpinned or unexpected LinkML import")
    domain, app, shapes = Graph(), Graph(), Graph()
    prefixes = {**module["prefixes"], "ionto": str(ONTO), "shape": str(SHAPE), "sh": str(SH)}
    lock = {
        "id": str(ONTO["lock/_/pulsar-console-" + profile["version"]]),
        "modules": [],
        "terms": {},
    }
    for graph, doc, layer, filename in [
        (domain, module, "L2", "pulsar.ttl"),
        (app, profile, "L3", "console.ttl"),
    ]:
        meta = doc["annotations"]
        node = URIRef(doc["id"])
        if meta["layer"] != layer or meta["versionIRI"] != doc["id"] + "/" + doc["version"]:
            raise ValueError("Invalid ontology layer or release")
        graph.add((node, RDF.type, OWL.Ontology))
        graph.add((node, OWL.versionIRI, URIRef(meta["versionIRI"])))
        graph.add((node, OWL.versionInfo, Literal(doc["version"])))
        for key, value in [
            ("moduleId", meta["moduleId"]),
            ("moduleVersion", doc["version"]),
            ("layer", layer),
            ("artefactKind", "owl"),
        ]:
            graph.add((node, ONTO[key], Literal(value)))
        if layer == "L3":
            graph.add((node, OWL.imports, URIRef(meta["importVersion"])))
        lock["modules"].append(
            {"id": str(node), "layer": layer, "versionIRI": meta["versionIRI"], "file": filename}
        )
    for name, spec in {**module["classes"], **module["slots"]}.items():
        prefix, term = (spec.get("class_uri") or spec["slot_uri"]).split(":")
        lock["terms"][name] = prefixes[prefix] + term

    def iri(name):
        return URIRef(lock["terms"][name])

    for name, spec in module["classes"].items():
        node = iri(name)
        domain.add((node, RDF.type, OWL.Class))
        if "is_a" in spec:
            domain.add((node, RDFS.subClassOf, iri(spec["is_a"])))
        declare(domain, node, spec)
    for name, spec in module["slots"].items():
        node = iri(name)
        target = spec["range"]
        domain.add(
            (node, RDF.type, OWL.DatatypeProperty if target in TYPES else OWL.ObjectProperty)
        )
        domain.add((node, RDFS.domain, iri(spec["domain"]) if "domain" in spec else RDFS.Resource))
        domain.add((node, RDFS.range, TYPES.get(target) or iri(target)))
        declare(domain, node, spec)
    for name, spec in profile["classes"].items():
        node = SHAPE[name]
        shape(shapes, node, SH.NodeShape)
        shapes.add((node, SH.targetClass, iri(spec["is_a"])))
        shapes.add((node, SH.nodeKind, SH.IRI))
        for slot in spec["slots"]:
            prop = SHAPE[slot]
            shapes.add((node, SH.property, prop))
            shape(shapes, prop, SH.PropertyShape)
            shapes.add((prop, SH.path, iri(slot)))
            if spec["slot_usage"][slot]["required"]:
                shapes.add((prop, SH.minCount, Literal(1)))
            field = module["slots"][slot]
            if not field.get("multivalued"):
                shapes.add((prop, SH.maxCount, Literal(1)))
            target = field["range"]
            if target in TYPES:
                shapes.add((prop, SH.datatype, TYPES[target]))
            else:
                shapes.add((prop, SH.nodeKind, SH.IRI))
    # Validate links only when both sides belong to the same snapshot.
    for field in profile["annotations"]["batchRelations"].split():
        prop = SHAPE["batch-" + field]
        shape(shapes, prop, SH.PropertyShape, "B")
        shapes.add((prop, SH.targetSubjectsOf, iri(field)))
        shapes.add((prop, SH.path, iri(field)))
        shapes.add((prop, SH["class"], iri(module["slots"][field]["range"])))
    # T-Box checks include constraints beyond Loom's min/max/datatype subset.
    for cls in (OWL.Class, OWL.DatatypeProperty, OWL.ObjectProperty):
        node = SHAPE[str(cls).split("#")[-1]]
        shape(shapes, node, SH.NodeShape, "T")
        shapes.add((node, SH.targetClass, cls))
        for field in (
            ["label", "comment"] if cls == OWL.Class else ["label", "comment", "domain", "range"]
        ):
            prop = SHAPE["term-" + field]
            shape(shapes, prop, SH.PropertyShape, "T")
            shapes.add((node, SH.property, prop))
            shapes.add((prop, SH.path, RDFS[field]))
            text = field in ("label", "comment")
            shapes.add((prop, SH.minCount, Literal(2 if text else 1)))
            if text:
                shapes.add((prop, SH.uniqueLang, Literal(True)))
            else:
                shapes.add((prop, SH.nodeKind, SH.IRI))
    files = {
        f"{name}.ttl": turtle(graph, prefixes)
        for name, graph in [("pulsar", domain), ("console", app), ("shapes", shapes)]
    }
    for item in lock["modules"]:
        item["sha256"] = sha256(files[item["file"]]).hexdigest()
    lock["shapes"] = {"file": "shapes.ttl", "sha256": sha256(files["shapes.ttl"]).hexdigest()}
    files["ontology.lock.json"] = (json.dumps(lock, indent=2, sort_keys=True) + "\n").encode()
    return files


if __name__ == "__main__":
    for name, data in compile_bundle().items():
        (ROOT / name).write_bytes(data)
