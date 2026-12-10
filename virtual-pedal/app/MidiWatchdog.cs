using System.Diagnostics;

namespace StompShift.VirtualPedal;

/// <summary>
/// The optional StompShift MIDI watchdog (midi-watchdog/install.ps1): a scheduled task running as SYSTEM that
/// restarts a hung Windows MIDI service. When it is installed this app asks it for a restart instead of showing
/// an admin prompt, and asks it for a check when closing (closing a virtual device is what hangs the service,
/// microsoft/MIDI#1047, and a hung service also blocks the real pedal's port).
/// </summary>
static class MidiWatchdog
{
    const string TaskName = "StompShift MIDI watchdog";
    static readonly string Dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "StompShift", "midi-watchdog");

    public static bool Installed => File.Exists(Path.Combine(Dir, "watchdog.ps1"));

    /// <summary>Start the task now (it checks the service, and restarts it if a request is waiting).</summary>
    public static bool RunNow()
    {
        try
        {
            using var p = Process.Start(new ProcessStartInfo("schtasks.exe", $"/run /tn \"{TaskName}\"")
            { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true });
            if (p == null) return false;
            p.WaitForExit(5000);
            Program.Log($"watchdog run: exit {p.ExitCode}");
            return p.ExitCode == 0;
        }
        catch (Exception ex) { Program.Log("watchdog run failed: " + ex.Message); return false; }
    }

    /// <summary>Ask the watchdog to restart midisrv and wait until a new midisrv process is running.</summary>
    public static async Task<bool> RestartService()
    {
        if (!Installed) return false;
        int before = MidisrvPid();
        try { File.WriteAllText(Path.Combine(Dir, "requests", "restart"), DateTime.UtcNow.ToString("o")); }
        catch (Exception ex) { Program.Log("watchdog request failed: " + ex.Message); return false; }
        if (!RunNow()) return false;
        for (int i = 0; i < 60; i++)
        {
            await Task.Delay(500);
            int now = MidisrvPid();
            if (now != 0 && now != before) { Program.Log($"watchdog restarted midisrv ({before} -> {now})"); await Task.Delay(1500); return true; }
        }
        Program.Log("watchdog did not restart midisrv within 30 s");
        return false;
    }

    static int MidisrvPid()
    {
        try { var ps = Process.GetProcessesByName("midisrv"); try { return ps.Length > 0 ? ps[0].Id : 0; } finally { foreach (var p in ps) p.Dispose(); } }
        catch { return 0; }
    }
}
