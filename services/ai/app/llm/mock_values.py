"""Builds a valid example object for ANY Pydantic model from its field types and
constraints (mock mode, AD-13). Mock answers therefore always have the exact shape the
real model must produce, and can't drift when a schema changes.

Rules: a field's `examples=[...]` wins; otherwise a value is made from the type and its
limits (min/max length, ge/gt/le/lt). Fields with a regex `pattern` need an example.
"""

import enum
import types
import uuid
from datetime import UTC, date, datetime
from typing import Annotated, Any, Literal, Union, get_args, get_origin

from pydantic import BaseModel
from pydantic.fields import FieldInfo

FIXED_TIME = datetime(2026, 1, 15, 10, 0, tzinfo=UTC)


class MockSchemaError(TypeError):
    pass


def _limits(metadata: list[Any]) -> dict[str, Any]:
    found: dict[str, Any] = {}
    for item in metadata:
        for key in ("min_length", "max_length", "ge", "gt", "le", "lt", "pattern"):
            value = getattr(item, key, None)
            if value is not None:
                found[key] = value
    return found


def _number(limits: dict[str, Any], *, integer: bool) -> int | float:
    step = 1 if integer else 0.01
    low: float | None = limits.get("ge", limits["gt"] + step if "gt" in limits else None)
    high: float | None = limits.get("le", limits["lt"] - step if "lt" in limits else None)
    if low is not None and high is not None:
        middle = (low + high) / 2
        return int(middle) if integer else round(middle, 2)
    default = 1 if integer else 0.5
    if low is not None:
        value = low
    elif high is not None:
        value = min(high, default)
    else:
        value = default
    return int(value) if integer else float(value)


def _text(name: str, limits: dict[str, Any]) -> str:
    if "pattern" in limits:
        raise MockSchemaError(f"field '{name}' has a pattern: add examples=[...] to it")
    text = f"Example {name.replace('_', ' ')}"
    minimum = int(limits.get("min_length", 0))
    if len(text) < minimum:
        text = (text + " text") * (minimum // len(text) + 1)
    return text[: int(limits.get("max_length", len(text)))]


def value_for(annotation: Any, name: str, metadata: list[Any] | None = None) -> Any:
    metadata = list(metadata or [])
    origin = get_origin(annotation)

    if origin is Annotated:
        inner, *extra = get_args(annotation)
        return value_for(inner, name, metadata + [m for m in extra if not isinstance(m, str)])
    if origin in (Union, types.UnionType):
        options = [a for a in get_args(annotation) if a is not type(None)]
        return value_for(options[0], name, metadata) if options else None
    if origin is Literal:
        return get_args(annotation)[0]

    limits = _limits(metadata)
    if origin in (list, set, frozenset, tuple):
        args = get_args(annotation)
        if origin is tuple and args and args[-1] is not Ellipsis:
            return [value_for(arg, name) for arg in args]
        count = max(1, int(limits.get("min_length", 1)))
        return [value_for(args[0] if args else str, f"{name} {i + 1}") for i in range(count)]
    if origin is dict:
        _, value_type = get_args(annotation) or (str, str)
        return {"key": value_for(value_type, name)}

    if isinstance(annotation, type):
        if issubclass(annotation, BaseModel):
            return example_for(annotation)
        if issubclass(annotation, enum.Enum):
            return next(iter(annotation)).value
        if annotation is bool:
            return True
        if annotation is int:
            return _number(limits, integer=True)
        if annotation is float:
            return _number(limits, integer=False)
        if annotation is str:
            return _text(name, limits)
        if annotation is uuid.UUID:
            return str(uuid.uuid5(uuid.NAMESPACE_URL, name))
        if annotation is datetime:
            return FIXED_TIME.isoformat()
        if annotation is date:
            return FIXED_TIME.date().isoformat()
    if annotation is Any:
        return f"example {name}"
    raise MockSchemaError(f"no mock value for field '{name}' of type {annotation!r}")


def _field_value(name: str, field: FieldInfo) -> Any:
    if field.examples:
        return field.examples[0]
    return value_for(field.annotation, name, field.metadata)


def example_for(model: type[BaseModel]) -> dict[str, Any]:
    return {name: _field_value(name, field) for name, field in model.model_fields.items()}


def build_example[T: BaseModel](model: type[T]) -> T:
    """A validated instance of `model` (raises MockSchemaError if it can't build one)."""
    try:
        return model.model_validate(example_for(model))
    except ValueError as error:
        raise MockSchemaError(f"mock example for {model.__name__} is invalid: {error}") from error
