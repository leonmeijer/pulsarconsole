"""Payload sizes are measured before decoding, independent of presentation."""

import pytest

from app.schemas.message import MessagePayload
from app.services.message_browser import MessageBrowserService


@pytest.mark.parametrize(
    ("body", "kind", "value"),
    [
        (b"", "text", ""),
        ("café ☕".encode(), "text", "café ☕"),
        ('{ "id" : "é" }\n'.encode(), "json", {"id": "é"}),
        (b"false", "json", False),
        (b"\x00\xff", "binary", "AP8="),
    ],
)
def test_payload_size(body, kind, value):
    message = MessagePayload(**MessageBrowserService.decode_message_payload(body))
    assert message.type == kind
    assert message.content == value
    assert message.size == len(body)
    if kind != "binary":
        assert message.raw == body.decode()
