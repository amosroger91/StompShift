using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using Windows.Devices.Midi2;

namespace StompShift.VirtualPedal;

/// <summary>
/// Windows 11 25H2 ships the MIDI service and its virtual-device transport, but the app-facing
/// Windows MIDI Services SDK runtime (Windows.Devices.Midi2) is still delivered out of band in Microsoft's
/// "Windows MIDI Services Tools" installer. This checks for it and, with the user's OK, downloads Microsoft's
/// installer from github.com/microsoft/MIDI, checks its SHA-256 and runs it (Windows asks for admin rights).
/// </summary>
static class RuntimeSetup
{
    // Pinned release: In-box Preview 16 (2026-12-07). Digests are the ones GitHub publishes for these assets.
    const string Release = "https://github.com/microsoft/MIDI/releases/download/inbox-preview-16/";
    const string ReleasePage = "https://github.com/microsoft/MIDI/releases/tag/inbox-preview-16";
    static readonly (string File, string Sha256, long Size) X64 =
        ("Windows.MIDI.Services.Tools.0.99.108-preview.16-x64.exe", "166f123440b315bd1a4169c67344aa6ae410c6d71255e4e8ab5fa9ad0671d956", 233318192);
    static readonly (string File, string Sha256, long Size) Arm64 =
        ("Windows.MIDI.Services.Tools.0.99.108-preview.16-arm64.exe", "3dbf07214f471cd83bce9f47a7c59c88e26b6b11ca56d64fb04e078a8ca9d918", 290198448);

    public enum State { Ready, RuntimeMissing, ServiceUnavailable, UnsupportedWindows }

    public static State Check(out string detail)
    {
        detail = "";
        if (Environment.OSVersion.Version.Build < 26100)
        {
            detail = $"Windows build {Environment.OSVersion.Version.Build}. Windows MIDI Services needs Windows 11 24H2/25H2 or later.";
            return State.UnsupportedWindows;
        }
        try
        {
            if (!MidiApi.EnsureServiceAvailable())
            {
                detail = "The Windows MIDI service (midisrv) could not be started.";
                return State.ServiceUnavailable;
            }
            return State.Ready;
        }
        catch (Exception ex) when (ex is COMException || ex is TypeLoadException || ex is TypeInitializationException || ex is FileNotFoundException || ex is DllNotFoundException)
        {
            detail = $"Windows MIDI Services SDK runtime not found ({ex.GetType().Name} 0x{ex.HResult:X8}).";
            return State.RuntimeMissing;
        }
    }

    /// <summary>Ask, download, verify, run. Returns true when the installer finished with exit code 0.</summary>
    public static async Task<bool> OfferInstall(IWin32Window owner, string detail)
    {
        var asset = RuntimeInformation.OSArchitecture == Architecture.Arm64 ? Arm64 : X64;
        var msg =
            "The virtual pedal needs Microsoft's Windows MIDI Services SDK runtime to create a USB-MIDI port that " +
            "StompShift (Chrome or Edge) can see. It isn't installed on this PC.\n\n" +
            $"Install it now? This downloads Microsoft's free installer ({asset.Size / 1_000_000} MB) from\n{ReleasePage}\n" +
            "checks its SHA-256 fingerprint, and starts it. Windows will ask you for administrator permission, " +
            "and Microsoft's installer shows its own screens.\n\n" +
            $"(Details: {detail})";
        if (MessageBox.Show(owner, msg, "StompShift Virtual Pedal: one-time setup", MessageBoxButtons.YesNo, MessageBoxIcon.Information) != DialogResult.Yes)
            return false;

        var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StompShift", "VirtualPedal", "downloads");
        Directory.CreateDirectory(dir);
        var path = Path.Combine(dir, asset.File);

        if (!(File.Exists(path) && Sha256(path) == asset.Sha256))
        {
            using var dlg = new DownloadDialog(asset.File, asset.Size);
            var ok = false; string? error = null;
            dlg.Shown += async (_, _) =>
            {
                try { await Download(Release + asset.File, path, dlg); ok = true; }
                catch (Exception ex) { error = ex.Message; }
                dlg.Close();
            };
            dlg.ShowDialog(owner);
            if (!ok)
            {
                TryDelete(path);
                MessageBox.Show(owner, $"The download did not finish: {error ?? "cancelled"}", "Setup", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return false;
            }
            var got = Sha256(path);
            if (got != asset.Sha256)
            {
                TryDelete(path);
                MessageBox.Show(owner, $"The downloaded installer's SHA-256 does not match the published one, so it was deleted and not run.\n\nexpected {asset.Sha256}\ngot      {got}",
                    "Setup stopped", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return false;
            }
        }

        try
        {
            // UseShellExecute lets Windows show its UAC prompt for Microsoft's installer. No silent switches:
            // the user sees Microsoft's own installer and its terms.
            using var p = Process.Start(new ProcessStartInfo(path) { UseShellExecute = true, Verb = "runas" });
            if (p == null) return false;
            await p.WaitForExitAsync();
            return p.ExitCode == 0;
        }
        catch (System.ComponentModel.Win32Exception ex) when (ex.NativeErrorCode == 1223)
        {
            MessageBox.Show(owner, "Administrator permission was declined, so nothing was installed.", "Setup", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return false;
        }
    }

    static async Task Download(string url, string path, DownloadDialog dlg)
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromMinutes(30) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("StompShift-Virtual-Pedal/0.1");
        using var resp = await http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, dlg.Token);
        resp.EnsureSuccessStatusCode();
        var total = resp.Content.Headers.ContentLength ?? dlg.Expected;
        await using var src = await resp.Content.ReadAsStreamAsync(dlg.Token);
        await using var dst = File.Create(path);
        var buf = new byte[1 << 16]; long done = 0; int n;
        while ((n = await src.ReadAsync(buf, dlg.Token)) > 0)
        {
            await dst.WriteAsync(buf.AsMemory(0, n), dlg.Token);
            done += n;
            dlg.Report(done, total);
        }
    }

    static string Sha256(string path)
    {
        using var s = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(s)).ToLowerInvariant();
    }

    static void TryDelete(string path) { try { File.Delete(path); } catch { /* ignore */ } }
}

sealed class DownloadDialog : Form
{
    readonly ProgressBar bar = new() { Dock = DockStyle.Top, Height = 22, Maximum = 1000 };
    readonly Label label = new() { Dock = DockStyle.Top, Height = 40, TextAlign = ContentAlignment.MiddleLeft };
    readonly CancellationTokenSource cts = new();
    public long Expected { get; }
    public CancellationToken Token => cts.Token;

    public DownloadDialog(string file, long expected)
    {
        Expected = expected;
        Text = "Downloading Windows MIDI Services";
        FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = MinimizeBox = false;
        StartPosition = FormStartPosition.CenterParent; ClientSize = new Size(460, 110); Padding = new Padding(12);
        label.Text = file;
        var cancel = new Button { Text = "Cancel", Dock = DockStyle.Bottom, Height = 30 };
        cancel.Click += (_, _) => cts.Cancel();
        Controls.Add(cancel); Controls.Add(bar); Controls.Add(label);
        FormClosing += (_, e) => { if (!cts.IsCancellationRequested && bar.Value < bar.Maximum && e.CloseReason == CloseReason.UserClosing) cts.Cancel(); };
    }

    public void Report(long done, long total)
    {
        if (IsDisposed) return;
        BeginInvoke(() =>
        {
            bar.Value = (int)Math.Clamp(done * 1000 / Math.Max(1, total), 0, 1000);
            label.Text = $"{done / 1_000_000} of {total / 1_000_000} MB";
        });
    }
}
