import time


def monotonic_seconds() -> float:
    """Monotonic clock (time.monotonic_ns) in seconds; never wall-clock."""
    return time.monotonic_ns() / 1_000_000_000
