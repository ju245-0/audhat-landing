# Shared-module promotion proposal

Proposed change: promote `activities.dictation.phonetic.levenshtein_distance` to a shared utility
(for example `core/text_distance.py`) used by both dictation and recall_answer.

Reason: recall_answer currently reaches into the dictation package through
`activities/recall_answer/spelling_adapter.py`.
Potential benefit: no cross-activity import; one place for spelling-distance changes.
Potential risk: any behavior change affects the dictation activity's scoring.
Affected modules: activities/dictation/phonetic.py, activities/recall_answer/spelling_adapter.py.

Status: not applied. The dictation activity is intentionally left unmodified.
