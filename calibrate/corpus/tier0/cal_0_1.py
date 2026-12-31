"""cal_0_1: small, typed helpers."""
from dataclasses import dataclass


@dataclass(frozen=True)
class Record:
    key: str
    value: int


def total(records: list[Record]) -> int:
    """Sum record values."""
    return sum(r.value for r in records)


def by_key(records: list[Record], key: str) -> list[Record]:
    """Filter records whose key matches."""
    return [r for r in records if r.key == key]


def clamp01(x: float) -> float:
    """Clamp a float into [0, 1]."""
    if x < 0.0:
        return 0.0
    if x > 1.0:
        return 1.0
    return x


CONST_1 = 1
