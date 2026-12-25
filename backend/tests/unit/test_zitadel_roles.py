"""Zitadel roles grant access only within the configured organization."""

from app.config import settings
from app.services.auth import AuthService


def test_zitadel_role_mapping_filters_grants_by_org(monkeypatch):
    monkeypatch.setattr(settings, "oidc_zitadel_org_id", "123")
    claim = "urn:zitadel:iam:org:project:roles"
    assert AuthService._extract_groups(
        {
            claim: {
                "viewer": {"123": "tenant.example"},
                "admin": {"456": "other.example"},
                "unscoped": "123",
            }
        },
        claim,
    ) == ["viewer"]
    assert AuthService._extract_groups({claim: ["admin"]}, claim) == []
