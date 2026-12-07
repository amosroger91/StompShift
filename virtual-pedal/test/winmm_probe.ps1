# Talks to the running virtual pedal through WinMM (the MIDI API Chrome uses on Windows): asks for the firmware
# version and product name with the pedal's documented SysEx and prints the replies. Read-only.
#   powershell -File virtual-pedal/test/winmm_probe.ps1 [-Port STOMPBOX]
param([string]$Port = 'STOMPBOX (StompShift virtual)')
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Threading;
public static class Probe {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct INCAPS { public ushort m, p; public uint v; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string name; public uint s; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct OUTCAPS { public ushort m, p; public uint v; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string name; public ushort t, vo, n, cm; public uint s; }
  [StructLayout(LayoutKind.Sequential)] struct HDR { public IntPtr data; public uint len, rec; public IntPtr user; public uint flags; public IntPtr next, res; public uint off; [MarshalAs(UnmanagedType.ByValArray, SizeConst=8)] public IntPtr[] r2; }
  [DllImport("winmm.dll")] static extern uint midiInGetNumDevs();
  [DllImport("winmm.dll")] static extern uint midiOutGetNumDevs();
  [DllImport("winmm.dll", CharSet=CharSet.Unicode)] static extern uint midiInGetDevCapsW(IntPtr id, ref INCAPS c, uint sz);
  [DllImport("winmm.dll", CharSet=CharSet.Unicode)] static extern uint midiOutGetDevCapsW(IntPtr id, ref OUTCAPS c, uint sz);
  [DllImport("winmm.dll")] static extern uint midiInOpen(out IntPtr h, uint id, IntPtr cb, IntPtr inst, uint flags);
  [DllImport("winmm.dll")] static extern uint midiOutOpen(out IntPtr h, uint id, IntPtr cb, IntPtr inst, uint flags);
  [DllImport("winmm.dll")] static extern uint midiInPrepareHeader(IntPtr h, IntPtr hdr, uint sz);
  [DllImport("winmm.dll")] static extern uint midiInUnprepareHeader(IntPtr h, IntPtr hdr, uint sz);
  [DllImport("winmm.dll")] static extern uint midiInAddBuffer(IntPtr h, IntPtr hdr, uint sz);
  [DllImport("winmm.dll")] static extern uint midiOutPrepareHeader(IntPtr h, IntPtr hdr, uint sz);
  [DllImport("winmm.dll")] static extern uint midiOutUnprepareHeader(IntPtr h, IntPtr hdr, uint sz);
  [DllImport("winmm.dll")] static extern uint midiOutLongMsg(IntPtr h, IntPtr hdr, uint sz);
  [DllImport("winmm.dll")] static extern uint midiInStart(IntPtr h);
  [DllImport("winmm.dll")] static extern uint midiInReset(IntPtr h);
  [DllImport("winmm.dll")] static extern uint midiInClose(IntPtr h);
  [DllImport("winmm.dll")] static extern uint midiOutClose(IntPtr h);

  static int Find(string name, bool input) {
    uint n = input ? midiInGetNumDevs() : midiOutGetNumDevs();
    for (int i = 0; i < n; i++) {
      string s;
      if (input) { var c = new INCAPS(); midiInGetDevCapsW((IntPtr)i, ref c, (uint)Marshal.SizeOf(c)); s = c.name; }
      else { var c = new OUTCAPS(); midiOutGetDevCapsW((IntPtr)i, ref c, (uint)Marshal.SizeOf(c)); s = c.name; }
      if (s == name) return i;
    }
    return -1;
  }

  // Sends each request, returns the hex of the SysEx that came back for each.
  public static string[] Ask(string port, byte[][] requests, int waitMs) {
    int ii = Find(port, true), oi = Find(port, false);
    if (ii < 0 || oi < 0) throw new Exception("port not found: " + port);
    IntPtr hin, hout;
    uint r = midiInOpen(out hin, (uint)ii, IntPtr.Zero, IntPtr.Zero, 0); if (r != 0) throw new Exception("midiInOpen " + r);
    r = midiOutOpen(out hout, (uint)oi, IntPtr.Zero, IntPtr.Zero, 0); if (r != 0) { midiInClose(hin); throw new Exception("midiOutOpen " + r); }
    int hsz = Marshal.SizeOf(typeof(HDR));
    var results = new string[requests.Length];
    try {
      midiInStart(hin);
      for (int q = 0; q < requests.Length; q++) {
        IntPtr buf = Marshal.AllocHGlobal(1024), ih = Marshal.AllocHGlobal(hsz);
        var h = new HDR { data = buf, len = 1024, r2 = new IntPtr[8] }; Marshal.StructureToPtr(h, ih, false);
        midiInPrepareHeader(hin, ih, (uint)hsz); midiInAddBuffer(hin, ih, (uint)hsz);
        IntPtr ob = Marshal.AllocHGlobal(requests[q].Length), oh = Marshal.AllocHGlobal(hsz);
        Marshal.Copy(requests[q], 0, ob, requests[q].Length);
        var o = new HDR { data = ob, len = (uint)requests[q].Length, rec = (uint)requests[q].Length, r2 = new IntPtr[8] }; Marshal.StructureToPtr(o, oh, false);
        midiOutPrepareHeader(hout, oh, (uint)hsz); midiOutLongMsg(hout, oh, (uint)hsz);
        var t0 = DateTime.Now; HDR got;
        do { Thread.Sleep(10); got = (HDR)Marshal.PtrToStructure(ih, typeof(HDR)); } while ((got.flags & 1) == 0 && (DateTime.Now - t0).TotalMilliseconds < waitMs);
        var bytes = new byte[got.rec]; Marshal.Copy(buf, bytes, 0, (int)got.rec);
        results[q] = (got.flags & 1) != 0 ? BitConverter.ToString(bytes).Replace("-", " ") : "(no reply)";
        midiOutUnprepareHeader(hout, oh, (uint)hsz);
        midiInReset(hin); midiInUnprepareHeader(hin, ih, (uint)hsz);
        midiInStart(hin);
      }
    } finally { midiInReset(hin); midiInClose(hin); midiOutClose(hout); }
    return results;
  }
}
'@
$req = @(
  [byte[]](0xF0, 0x00, 0x21, 0x7A, 0x00, 0xF7),   # firmware version (short frame: no 0x70 id)
  [byte[]](0xF0, 0x00, 0x21, 0x7A, 0x60, 0xF7)    # product name
)
$replies = [Probe]::Ask($Port, $req, 2000)
"version request -> $($replies[0])"
"product request -> $($replies[1])"
if ($replies -match 'no reply') { exit 1 }
