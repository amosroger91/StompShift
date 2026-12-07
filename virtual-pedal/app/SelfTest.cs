namespace StompShift.VirtualPedal;

/// <summary>
/// `StompShift-Virtual-Pedal.exe --selftest [report.txt]`: checks that need no window and no MIDI runtime
/// (UMP → MIDI 1.0 decoding of the packets Windows hands the device, the embedded page files), then reports
/// what this PC has (SDK runtime, virtual transport). Exit code 0 = all decoding checks passed.
/// </summary>
static class SelfTest
{
    public static int Run(string? reportPath)
    {
        var lines = new List<string>(); int fails = 0;
        void Check(string name, bool ok) { lines.Add($"{(ok ? "PASS" : "FAIL")} {name}"); if (!ok) fails++; }
        static string Hex(byte[]? b) => b == null ? "null" : Convert.ToHexString(b);

        var v = new VirtualStomp();
        // type 2: program change ch 2 (C1 05), control change (B1 14 7F)
        Check("UMP type 2 program change", Hex(v.UmpToMidi1(0x20C10500, 0)) == "C105");
        Check("UMP type 2 control change", Hex(v.UmpToMidi1(0x20B1147F, 0)) == "B1147F");
        // other group is ignored
        Check("UMP group 1 ignored", v.UmpToMidi1(0x21C10500, 0) == null);
        // type 3: F0 00 21 7A 70 0B 00 01 F7 = 7 data bytes: start(6) + end(1)
        var a = v.UmpToMidi1(0x30160021, 0x7A700B00);
        var b = v.UmpToMidi1(0x30310100, 0x00000000);
        Check("UMP SysEx7 start returns nothing yet", a == null);
        Check("UMP SysEx7 start+end reassembled", Hex(b) == "F000217A700B0001F7");
        // complete in one packet: F0 7E 7F 06 01 F7
        Check("UMP SysEx7 complete", Hex(v.UmpToMidi1(0x30047E7F, 0x06010000)) == "F07E7F0601F7");
        // start, continue, end
        v.UmpToMidi1(0x30160102, 0x03040506);
        v.UmpToMidi1(0x30260708, 0x090A0B0C);
        Check("UMP SysEx7 start/continue/end", Hex(v.UmpToMidi1(0x30310D00, 0)) == "F0010203040506" + "0708090A0B0C" + "0DF7");
        Check("UMP SysEx7 continue without start ignored", v.UmpToMidi1(0x30260708, 0x090A0B0C) == null);
        // type 4 (MIDI 2.0) program change program 7 ch 2, CC 20 full scale
        Check("UMP type 4 program change", Hex(v.UmpToMidi1(0x40C10001, 0x07000000)) == "C107");
        Check("UMP type 4 control change", Hex(v.UmpToMidi1(0x40B11400, 0xFFFFFFFF)) == "B1147F");

        var names = typeof(SelfTest).Assembly.GetManifestResourceNames();
        foreach (var need in new[] { "virtual-pedal/ui/index.html", "virtual-pedal/ui/vp.js", "virtual-pedal/ui/bridge.js", "virtual-pedal/ui/pedal-sim.js", "web/site/js/soran.js", "web/site/js/data.js", "web/site/data/soran_tables.json" })
            Check($"embedded {need}", names.Contains(need));

        try
        {
            var state = RuntimeSetup.Check(out var detail);
            lines.Add($"INFO Windows {Environment.OSVersion.Version}; MIDI SDK runtime: {state}{(detail.Length > 0 ? $" ({detail})" : "")}");
            if (state == RuntimeSetup.State.Ready)
                lines.Add($"INFO virtual device transport available: {Windows.Devices.Midi2.Transports.Virtual.MidiVirtualDeviceManager.IsTransportAvailable}");
        }
        catch (Exception ex) { lines.Add($"INFO runtime check threw {ex.GetType().Name} 0x{ex.HResult:X8}: {ex.Message}"); }
        lines.Add(fails == 0 ? "OK" : $"{fails} FAILED");

        var text = string.Join(Environment.NewLine, lines);
        if (reportPath != null) File.WriteAllText(reportPath, text);
        return fails == 0 ? 0 : 1;
    }
}
