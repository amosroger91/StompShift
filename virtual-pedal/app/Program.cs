using System.Reflection;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace StompShift.VirtualPedal;

static class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length > 0 && args[0] == "--selftest") return SelfTest.Run(args.Length > 1 ? args[1] : null);
        AfterServiceRestart = args.Contains("--after-midi-restart");
        Run();
        return 0;
    }

    public static bool AfterServiceRestart;
    public static readonly string LogPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StompShift", "VirtualPedal", "log.txt");
    public static void Log(string text)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(LogPath)!);
            File.AppendAllText(LogPath, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss.fff} {text}{Environment.NewLine}");
        }
        catch { /* logging must never break the app */ }
    }

    static void Run()
    {
        Log("start " + typeof(Program).Assembly.GetName().Version);
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, e) => { Log("ui exception: " + e.Exception); MessageBox.Show(e.Exception.Message, "StompShift Virtual Pedal: error"); };
        AppDomain.CurrentDomain.UnhandledException += (_, e) => Log("fatal: " + e.ExceptionObject);
        using var single = new Mutex(false, "StompShift.VirtualPedal.Single");
        bool first;
        try { first = single.WaitOne(AfterServiceRestart ? 15000 : 0); }   // a relaunch waits for the old copy to exit
        catch (AbandonedMutexException) { first = true; }
        if (!first)
        {
            MessageBox.Show("The StompShift virtual pedal is already open.", "StompShift Virtual Pedal");
            return;
        }
        ApplicationConfiguration.Initialize();
        var form = new MainForm();
        Log("form created");
        form.Shown += (_, _) => Log("form shown");
        Application.Run(form);
        Log("exit");
    }
}

sealed class MainForm : Form
{
    static readonly string Root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StompShift", "VirtualPedal");
    const string Host = "pedal.stompshift.local";

    readonly WebView2 web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(28, 29, 33) };
    VirtualStomp? midi;
    bool pageReady;
    int logMidi = 20;
    readonly Queue<string> pending = new();

    public MainForm()
    {
        Text = "StompShift Virtual Pedal";
        ClientSize = new Size(1280, 860);
        MinimumSize = new Size(760, 600);
        StartPosition = FormStartPosition.CenterScreen;
        try { Icon = Icon.ExtractAssociatedIcon(Environment.ProcessPath!); } catch { /* default icon */ }
        Controls.Add(web);
        Shown += async (_, _) => await Startup();
        // Disconnecting can hang on unpatched Windows (microsoft/MIDI#1047): give it 1.5 s, then just exit.
        // Closing the virtual device is what can hang the MIDI service (and with it the real pedal's port): if the
        // MIDI watchdog is installed, have it check the service right away instead of within the minute.
        FormClosed += (_, _) => { var m = midi; if (m != null) { Task.Run(m.Dispose).Wait(1500); if (MidiWatchdog.Installed) MidiWatchdog.RunNow(); } };
    }

    async Task Startup()
    {
        Program.Log("load");
        var ui = ExtractUi();
        Program.Log("ui extracted to " + ui);
        try
        {
            var env = await CreateEnvironment(Path.Combine(Root, "WebView2"));
            Program.Log("webview2 environment " + env.BrowserVersionString);
            await web.EnsureCoreWebView2Async(env);
            Program.Log("webview2 ready");
        }
        catch (WebView2RuntimeNotFoundException ex)
        {
            Program.Log("webview2 not found: " + ex);
            MessageBox.Show(this, "Microsoft Edge WebView2 Runtime is missing. It is part of Windows 11; you can get it free from https://developer.microsoft.com/microsoft-edge/webview2/",
                "StompShift Virtual Pedal", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
            return;
        }
        var core = web.CoreWebView2;
        core.SetVirtualHostNameToFolderMapping(Host, ui, CoreWebView2HostResourceAccessKind.DenyCors);
        core.Settings.AreDevToolsEnabled = true;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.AreBrowserAcceleratorKeysEnabled = true;
        core.WebMessageReceived += OnWebMessage;
        // External links (StompShift site, Microsoft pages) open in the user's browser, not in this window.
        core.NewWindowRequested += (_, e) => { e.Handled = true; OpenExternal(e.Uri); };
        core.NavigationStarting += (_, e) =>
        {
            if (!e.Uri.StartsWith($"https://{Host}/", StringComparison.OrdinalIgnoreCase)) { e.Cancel = true; OpenExternal(e.Uri); }
        };
        core.Navigate($"https://{Host}/virtual-pedal/ui/index.html");
    }

    /// <summary>The normal lookup uses the runtime's registration (EdgeUpdate registry keys). Some PCs have the
    /// Evergreen runtime installed but its registration missing, so fall back to the newest installed runtime folder.</summary>
    static async Task<CoreWebView2Environment> CreateEnvironment(string userData)
    {
        try { return await CoreWebView2Environment.CreateAsync(null, userData); }
        catch (WebView2RuntimeNotFoundException ex)
        {
            Program.Log("default WebView2 lookup failed: " + ex.InnerException?.Message);
            var roots = new[] { Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.ProgramFiles }
                .Select(f => Path.Combine(Environment.GetFolderPath(f), "Microsoft", "EdgeWebView", "Application"));
            var dirs = roots.Where(Directory.Exists).SelectMany(Directory.GetDirectories)
                .Where(d => File.Exists(Path.Combine(d, "msedgewebview2.exe")) && Version.TryParse(Path.GetFileName(d), out _))
                .OrderByDescending(d => Version.Parse(Path.GetFileName(d))).ToList();
            foreach (var d in dirs)
            {
                try { var env = await CoreWebView2Environment.CreateAsync(d, userData); Program.Log("using WebView2 runtime folder " + d); return env; }
                catch (Exception e2) { Program.Log("runtime folder " + d + " failed: " + e2.Message); }
            }
            throw;
        }
    }

    /// <summary>Called once the page has loaded and registered its bridge listener. The Windows MIDI calls run on a
    /// worker thread so the window never freezes if the MIDI service is slow.</summary>
    bool starting;
    async Task StartMidi()
    {
        if (starting || midi != null) return;
        starting = true;
        try
        {
            Status("checking", "Checking Windows MIDI Services…");
            Program.Log("page ready, checking MIDI runtime");
            var (state, detail) = await Task.Run(() => (RuntimeSetup.Check(out var d), d));
            if (state == RuntimeSetup.State.RuntimeMissing)
            {
                Status("runtime-missing", "Windows MIDI Services SDK runtime is not installed.");
                if (await RuntimeSetup.OfferInstall(this, detail))
                {
                    // A fresh process picks up the newly registered runtime cleanly.
                    Status("restarting", "Installed. Restarting the virtual pedal…");
                    Application.Restart();
                    Environment.Exit(0);
                    return;
                }
                (state, detail) = await Task.Run(() => (RuntimeSetup.Check(out var d), d));
            }
            if (state != RuntimeSetup.State.Ready)
            {
                Status("no-midi", state == RuntimeSetup.State.RuntimeMissing
                    ? "No USB port: the Windows MIDI Services SDK runtime is not installed. Click Set up USB port."
                    : $"No USB port: {detail}");
                return;
            }
            // Windows bug microsoft/MIDI#1047 (fixed by Windows updates from late 2026): after a virtual device has been
            // closed once, MidiSrv hangs on the next CreateVirtualDevice until the service is restarted. If creation
            // stalls, force-restart the service (one UAC prompt) and try again.
            // A fresh MIDI service can need a moment before its virtual transport accepts devices: a few quick tries.
            VirtualStomp? dev = null; bool started = false;
            for (int attempt = 0; attempt < 4 && !started; attempt++)
            {
                if (attempt > 0) await Task.Delay(1500);
                Status("checking", "Opening the USB-MIDI port…");
                dev?.Dispose();
                var d = new VirtualStomp();
                d.Received += bytes => BeginInvoke(() => { if (logMidi-- > 0) Program.Log("to page " + Convert.ToHexString(bytes)); Post(new { type = "midi", data = bytes.Select(b => (int)b).ToArray() }); });
                var startTask = Task.Run(d.Start);
                if (await Task.WhenAny(startTask, Task.Delay(TimeSpan.FromSeconds(8))) != startTask)
                {
                    Program.Log("virtual device start timed out");
                    if (Program.AfterServiceRestart)
                    {
                        Status("no-midi", "No USB port: the Windows MIDI service still doesn't answer after a restart. Restart Windows, then open the virtual pedal again.");
                        return;
                    }
                    bool restarted = false;
                    if (MidiWatchdog.Installed)
                    {
                        Status("restarting", "The Windows MIDI service is stuck (a known Windows bug). The StompShift MIDI watchdog is restarting it…");
                        restarted = await MidiWatchdog.RestartService();
                    }
                    if (!restarted) Status("restarting", "The Windows MIDI service is stuck (a known Windows bug). Restarting it: approve the Windows prompt…");
                    if (!restarted && !await RestartMidiService())
                    {
                        Status("no-midi", "No USB port: the Windows MIDI service is stuck and was not restarted (the admin prompt was declined). Click Set up USB port to try again.");
                        return;
                    }
                    // This process still holds a session with the old service: start over in a fresh one.
                    Program.Log("relaunching after midisrv restart");
                    System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(Environment.ProcessPath!, "--after-midi-restart") { UseShellExecute = false });
                    Environment.Exit(0);
                    return;
                }
                dev = d; started = await startTask;
            }
            Program.Log($"virtual device start: {started} {dev!.Detail}");
            if (started) { midi = dev; Status("ready", $"USB port \"{VirtualStomp.PortName}\" is open.", VirtualStomp.PortName); }
            else { Status("no-midi", $"No USB port: {dev.Detail}."); dev.Dispose(); }
        }
        catch (Exception ex)
        {
            Program.Log("midi start failed: " + ex);
            Status("no-midi", $"No USB port: {ex.Message}");
        }
        finally { starting = false; }
    }

    /// <summary>End the hung midisrv.exe and start the service again, elevated (Windows shows its admin prompt).
    /// A normal Restart-Service sits in "Stop pending" forever when the service is in this state.</summary>
    static async Task<bool> RestartMidiService()
    {
        const string script = "$ErrorActionPreference='SilentlyContinue'; Stop-Process -Name midisrv -Force; " +
                              "for($i=0;$i -lt 20 -and (Get-Process midisrv);$i++){Start-Sleep -Milliseconds 250}; " +
                              "Start-Service midisrv; if((Get-Service midisrv).Status -eq 'Running'){exit 0}else{exit 1}";
        try
        {
            using var p = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("powershell.exe",
                $"-NoProfile -NonInteractive -WindowStyle Hidden -Command \"{script}\"")
            { UseShellExecute = true, Verb = "runas", WindowStyle = System.Diagnostics.ProcessWindowStyle.Hidden });
            if (p == null) return false;
            await p.WaitForExitAsync();
            Program.Log($"midisrv restart exit {p.ExitCode}");
            await Task.Delay(1500);
            return p.ExitCode == 0;
        }
        catch (System.ComponentModel.Win32Exception ex) when (ex.NativeErrorCode == 1223)
        {
            Program.Log("midisrv restart declined");
            return false;
        }
    }

    void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        using var doc = JsonDocument.Parse(e.WebMessageAsJson);
        var m = doc.RootElement;
        switch (m.GetProperty("type").GetString())
        {
            case "ready":
                Program.Log("page says ready");
                pageReady = true;
                while (pending.Count > 0) web.CoreWebView2.PostWebMessageAsJson(pending.Dequeue());
                _ = StartMidi();
                break;
            case "midi":
                var bytes = m.GetProperty("data").EnumerateArray().Select(v => (byte)v.GetInt32()).ToArray();
                midi?.Enqueue(bytes);
                break;
            case "setup":
                // Another copy (or a hung earlier one) may hold the device: end it, then try again.
                foreach (var p in System.Diagnostics.Process.GetProcessesByName("StompShift-Virtual-Pedal"))
                    if (p.Id != Environment.ProcessId) { try { p.Kill(); p.WaitForExit(3000); Program.Log($"ended other copy {p.Id}"); } catch { } }
                _ = StartMidi();
                break;
            case "log":
                Program.Log("page: " + m.GetProperty("text").GetString());
                break;
            case "open":
                OpenExternal(m.GetProperty("url").GetString() ?? "");
                break;
        }
    }

    void Status(string state, string text, string? port = null) => Post(new { type = "status", state, text, port });

    void Post(object msg)
    {
        var json = JsonSerializer.Serialize(msg);
        if (pageReady && web.CoreWebView2 != null) web.CoreWebView2.PostWebMessageAsJson(json);
        else pending.Enqueue(json);
    }

    static void OpenExternal(string url)
    {
        if (url.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(url) { UseShellExecute = true });
    }

    /// <summary>Write the embedded page to %LOCALAPPDATA%\StompShift\VirtualPedal\ui-&lt;version&gt; (fresh each start).</summary>
    static string ExtractUi()
    {
        var asm = Assembly.GetExecutingAssembly();
        var dir = Path.Combine(Root, "ui-" + (asm.GetName().Version?.ToString() ?? "0"));
        foreach (var name in asm.GetManifestResourceNames())
        {
            if (!name.StartsWith("virtual-pedal/") && !name.StartsWith("web/")) continue;
            var path = Path.Combine(dir, name.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            using var s = asm.GetManifestResourceStream(name)!;
            using var f = File.Create(path);
            s.CopyTo(f);
        }
        return dir;
    }
}
