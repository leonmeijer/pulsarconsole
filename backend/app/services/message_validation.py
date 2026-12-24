"""Validate untrusted JSON in a short-lived process with a caller-enforced deadline."""

import json
import math
import sys
from typing import Any

from avro import schema
from avro.errors import AvroException
from jsonschema import FormatChecker
from jsonschema.exceptions import SchemaError
from jsonschema.validators import validator_for
from referencing import Registry, Resource
from referencing.exceptions import Unresolvable
from referencing.jsonschema import DRAFT202012


def unique_object(items: list[tuple[str, Any]]) -> dict[str, Any]:
    result = {}
    for key, value in items:
        if key in result:
            raise ValueError(f"Duplicate JSON field {key!r}.")
        result[key] = value
    return result


def finite_number(value: str) -> float:
    number = float(value)
    if not math.isfinite(number):
        raise ValueError("JSON numbers must be finite.")
    return number


def parse_json(raw: str) -> Any:
    return json.loads(
        raw,
        object_pairs_hook=unique_object,
        parse_float=finite_number,
        parse_constant=finite_number,
    )


def schema_validator(definition: dict | bool) -> Any:
    if not isinstance(definition, dict | bool):
        raise ValueError("Expected a JSON Schema object or boolean.")
    if isinstance(definition, dict) and "$schema" in definition:
        validator = validator_for(definition, default=None)
        if validator is None:
            raise ValueError("Unsupported JSON Schema dialect.")
    else:
        validator = validator_for(definition)
    validator.check_schema(definition)
    # An empty registry prevents network retrieval of schema references.
    return validator(definition, registry=Registry(), format_checker=FormatChecker())


def validate_json_schema(definition: dict | bool, value: Any) -> None:
    instance = schema_validator(definition)
    error = next(instance.iter_errors(value), None)
    if error:
        raise ValueError(f"{error.json_path} — {error.message}")


def check_schema(definition: dict | bool) -> None:
    schema_validator(definition)
    root = Resource.from_contents(definition, default_specification=DRAFT202012)
    pending = [(root, Registry().resolver_with_root(root))]
    while pending:
        resource, resolver = pending.pop()
        if isinstance(resource.contents, dict):
            for key in ("$ref", "$dynamicRef", "$recursiveRef"):
                if key in resource.contents:
                    try:
                        resolver.lookup(resource.contents[key])
                    except Unresolvable as exc:
                        raise ValueError("Schema references must resolve locally.") from exc
        # Walk the definitions themselves, never follow recursive references.
        pending.extend((child, resolver.in_subresource(child)) for child in resource.subresources())


def validate_avro(spec: schema.Schema, value: Any, path: str = "$") -> None:
    if isinstance(spec, schema.UnionSchema):
        for option in spec.schemas:
            try:
                validate_avro(option, value, path)
                return
            except ValueError:
                continue
        raise ValueError(f"{path} — expected {spec}.")
    if isinstance(spec, schema.RecordSchema) and isinstance(value, dict):
        extra = value.keys() - spec.fields_dict.keys()
        if extra:
            raise ValueError(f"{path} — unknown field {min(extra)!r}.")
        for field in spec.fields:
            if field.name not in value:
                raise ValueError(f"{path} — missing field {field.name!r}.")
            validate_avro(field.type, value[field.name], f"{path}.{field.name}")
        return
    if isinstance(spec, schema.ArraySchema) and isinstance(value, list):
        for index, item in enumerate(value):
            validate_avro(spec.items, item, f"{path}[{index}]")
        return
    if isinstance(spec, schema.MapSchema) and isinstance(value, dict):
        for key, item in value.items():
            validate_avro(spec.values, item, f"{path}.{key}")
        return
    # In Python bool is a subclass of int. JSON and Avro distinguish them.
    if (isinstance(value, bool) and spec.type != "boolean") or spec.validate(value) is None:
        raise ValueError(f"{path} — expected {spec}.")


def validate(raw: str | None, definition: str | None, registered: bool) -> None:
    if raw is None and definition is not None:
        check_schema(parse_json(definition))
        return
    value = parse_json(raw)
    if definition is None:
        return
    spec = parse_json(definition)
    if registered and isinstance(spec, dict) and spec.get("type") == "record":
        validate_avro(schema.parse(definition), value)
    else:
        validate_json_schema(spec, value)


if __name__ == "__main__":
    try:
        validate(**json.load(sys.stdin))
    except SchemaError as exc:
        print(f"Invalid JSON Schema — {exc.message[:320]}")
    except (ValueError, AvroException) as exc:
        print(str(exc)[:360])
    except Exception:
        print("Cannot validate this schema. Check its structure and local references.")
