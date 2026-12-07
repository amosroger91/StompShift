from stompshift import hlx


def test_parse_chain_and_cab(hlx_path):
    p = hlx.parse(hlx_path)
    assert p.name == "Synthetic Worship" and p.device == "HX Stomp" and p.tempo == 72
    assert [b.name for b in p.blocks] == ["Red Comp", "Minotaur", "Essex A30", "70s Chorus", "Simple Delay",
                                          "Transistor Tape", "Plateaux", "Simple EQ"]
    amp = p.blocks[2]
    assert amp.category == "Amp" and amp.cab.name == "2x12 Blue Bell"
    assert p.input_gate == {"noiseGate": True, "threshold": -60, "decay": 0.4}


def test_snapshots_apply_states_and_controllers(hlx_path):
    p = hlx.parse(hlx_path)
    assert [s.name for s in p.snapshots] == ["Verse", "Lead"]
    lead = p.with_snapshot(1)
    by = {b.name: b for b in lead.blocks}
    assert by["Minotaur"].enabled and by["70s Chorus"].enabled
    assert by["Plateaux"].params["Mix"] == 0.6
    verse = p.with_snapshot(0)
    assert not {b.name: b for b in verse.blocks}["Minotaur"].enabled


def test_tempo_synced_delay_time(hlx_path):
    p = hlx.parse(hlx_path)
    d = next(b for b in p.blocks if b.name == "Simple Delay")
    # SyncSelect1 is 1-based into the sync list: 8 = "1/8 Dotted" = 0.75 beat -> 625 ms at 72 BPM
    assert hlx.delay_time_ms(d, 72) == 625.0
    assert hlx.note_beats("1/4 Triplet") == 2 / 3


def test_norm_and_display(hlx_path):
    p = hlx.parse(hlx_path)
    amp = p.blocks[2]
    assert amp.norm("Drive") == 0.35
    assert amp.display("Drive") == "3.5"
