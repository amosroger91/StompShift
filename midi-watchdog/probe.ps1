# Opens and closes every WinMM MIDI port (the API Chrome and Edge use for Web MIDI), then prints "ok <ports>".
# Sends nothing. Run by watchdog.ps1 in a child process: when the Windows MIDI service is wedged
# (microsoft/MIDI#1047), midiInOpen / midiOutOpen never return, and the watchdog ends this process after a timeout.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class WdProbe {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct INCAPS { public ushort m, p; public uint v; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string name; public uint s; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct OUTCAPS { public ushort m, p; public uint v; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string name; public ushort t, vo, n, cm; public uint s; }
  [DllImport("winmm.dll")] static extern uint midiInGetNumDevs();
  [DllImport("winmm.dll")] static extern uint midiOutGetNumDevs();
  [DllImport("winmm.dll", CharSet=CharSet.Unicode)] static extern uint midiInGetDevCapsW(IntPtr id, ref INCAPS c, uint sz);
  [DllImport("winmm.dll", CharSet=CharSet.Unicode)] static extern uint midiOutGetDevCapsW(IntPtr id, ref OUTCAPS c, uint sz);
  [DllImport("winmm.dll")] static extern uint midiInOpen(out IntPtr h, IntPtr id, IntPtr cb, IntPtr inst, uint flags);
  [DllImport("winmm.dll")] static extern uint midiInClose(IntPtr h);
  [DllImport("winmm.dll")] static extern uint midiOutOpen(out IntPtr h, IntPtr id, IntPtr cb, IntPtr inst, uint flags);
  [DllImport("winmm.dll")] static extern uint midiOutClose(IntPtr h);

  public static string Run() {
    var names = new System.Collections.Generic.List<string>();
    uint ni = midiInGetNumDevs(), no = midiOutGetNumDevs();
    for (int i = 0; i < ni; i++) {
      var c = new INCAPS(); midiInGetDevCapsW((IntPtr)i, ref c, (uint)Marshal.SizeOf(c));
      IntPtr h; uint r = midiInOpen(out h, (IntPtr)i, IntPtr.Zero, IntPtr.Zero, 0);
      if (r == 0) midiInClose(h);
      names.Add("in:" + c.name + "=" + r);
    }
    for (int i = 0; i < no; i++) {
      var c = new OUTCAPS(); midiOutGetDevCapsW((IntPtr)i, ref c, (uint)Marshal.SizeOf(c));
      if (c.name.IndexOf("GS Wavetable", StringComparison.OrdinalIgnoreCase) >= 0) continue;   // software synth, not via the service
      IntPtr h; uint r = midiOutOpen(out h, (IntPtr)i, IntPtr.Zero, IntPtr.Zero, 0);
      if (r == 0) midiOutClose(h);
      names.Add("out:" + c.name + "=" + r);
    }
    return string.Join(", ", names);
  }
}
'@
"ok $([WdProbe]::Run())"
