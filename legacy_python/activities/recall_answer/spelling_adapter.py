from activities.dictation.phonetic import levenshtein_distance


def spelling_distance(left: str, right: str) -> int:
    """Adapter over the dictation activity's spelling comparison (the original is not modified)."""
    return levenshtein_distance(left, right)
