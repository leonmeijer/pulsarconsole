"""Contract checks for the packaged offline semantic release."""

import json
from hashlib import sha256
from pathlib import Path

import pytest
from rdflib import OWL, RDF, RDFS, Graph

from app.config import settings
from app.core.indentiadb import IndentiaDB, StoreError
from app.ontology.compiler import compile_bundle
from app.ontology.vocabulary import ROOT, check, release, term


def test_reproducible_linkml_artifacts():
    for name, data in compile_bundle().items():
        assert data == (ROOT / name).read_bytes(), name
    terms, ontology, _, _ = release()
    check(ontology, "T")
    assert len(set(terms.values())) == len(terms)
    assert not list(ontology.triples((None, OWL.equivalentClass, None)))
    for cls in (OWL.Class, OWL.DatatypeProperty, OWL.ObjectProperty):
        for node in ontology.subjects(RDF.type, cls):
            for prop in (RDFS.label, RDFS.comment):
                assert {value.language for value in ontology.objects(node, prop)} == {"nl", "en"}
    with pytest.raises(KeyError):
        term("unknownRuntimeProperty")
    invalid = Graph().parse(
        data=f"<https://example.test/1> a {term('TopicStats')} .", format="turtle"
    )
    missing = Graph().parse(
        data=f"<https://example.test/a> {term('hasRole')} <https://example.test/missing> .",
        format="turtle",
    )
    with pytest.raises(StoreError, match="SHACL B"):
        check(missing, "B")
    with pytest.raises(StoreError, match="SHACL I"):
        check(invalid, "I")


def test_no_mutable_or_remote_imports(tmp_path: Path):
    for name, data in compile_bundle().items():
        (tmp_path / name).write_bytes(data)
    profile = tmp_path / "console.ttl"
    profile.write_bytes(
        profile.read_bytes().replace(b"apache-pulsar/1.0.0", b"apache-pulsar/latest")
    )
    with pytest.raises(StoreError, match="digest"):
        release(tmp_path)
    lock = tmp_path / "ontology.lock.json"
    changed = json.loads(lock.read_text())
    changed["modules"][1]["sha256"] = sha256(profile.read_bytes()).hexdigest()
    lock.write_text(json.dumps(changed))
    with pytest.raises(StoreError, match="import"):
        release(tmp_path)


@pytest.mark.parametrize(
    "slug", ["_", "00000000-0000-0000-0000-000000000000", "foo/bar", "Invalid"]
)
def test_reserved_or_invalid_tenant(slug, monkeypatch):
    monkeypatch.setattr(settings, "indentia_tenant_slug", slug)
    with pytest.raises(StoreError, match="registered"):
        IndentiaDB()


async def test_lookup_schema_and_missing_metadata():
    import httpx

    from app.services.pulsar_admin import PulsarAdminService

    def serve(req):
        if req.url.path.endswith("/missing/schema"):
            return httpx.Response(404)
        if req.url.path.endswith("/missing"):
            return httpx.Response(307, headers={"Location": "http://other.example/"})
        if req.url.path.endswith("/schema"):
            return httpx.Response(
                200, json={"type": "AVRO", "version": 0, "data": "raw schema not required"}
            )
        return httpx.Response(200, json={"httpUrl": "http://broker:8080/"})

    client = PulsarAdminService(admin_url="http://pulsar")
    async with httpx.AsyncClient(
        base_url="http://pulsar", transport=httpx.MockTransport(serve)
    ) as http:
        client._client = http
        assert await client.topic_metadata("a", "default", "orders") == {
            "broker": "broker:8080",
            "schema": ("AVRO", "0"),
        }
        assert await client.topic_metadata("a", "default", "missing") == {}
