import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
DATA = Path(__file__).parent / "data"


@pytest.fixture
def hlx_path():
    return DATA / "synthetic_worship.hlx"


@pytest.fixture
def base_record():
    """A pedal-shaped base record (synthetic: open-stomp default record with the constant byte 8 = 0x62)."""
    from open_stomp import Preset
    raw = bytearray(Preset().to_raw())
    raw[8] = 0x62
    raw[82:90] = bytes([6, 0, 1, 2, 7, 3, 4, 5])
    return bytes(raw)
