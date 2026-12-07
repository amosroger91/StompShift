"""Keep the accuracy report (tests/accuracy.py) from regressing."""
import accuracy as A


def _score(rows):
    s = [r for r in rows if r[1] is not None]
    return sum(1 for r in s if r[1]), len(s)


def test_identity_matches_line6():
    good, n = _score(A.identity())
    assert good == n, [r for r in A.identity() if r[1] is False]


def test_gain_targets_at_default_settings():
    good, n = _score(A.gain_rows())
    assert good == n, [r for r in A.gain_rows() if r[1] is False]


def test_capture_choice_pool_and_holdout():
    for holdout in (False, True):
        good, n = _score(A.capture_rows(holdout))
        assert good / n >= 0.97, [r for r in A.capture_rows(holdout) if r[1] is False]
