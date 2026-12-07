using Windows.Devices.Midi2;
using Windows.Devices.Midi2.Enumeration;
using Windows.Devices.Midi2.Utilities.Messages;
using Windows.Devices.Midi2.Transports.Virtual;

namespace StompShift.VirtualPedal;

/// <summary>
/// A Windows MIDI Services virtual device. Apps (StompShift in Chrome/Edge via WinMM/WinRT MIDI 1.0) see its
/// client side as a MIDI port named <see cref="PortName"/>; this app holds the device side. Bytes in both
/// directions are MIDI 1.0 messages; on the wire inside Windows they travel as UMP (type 2 channel voice,
/// type 3 SysEx7), converted here.
/// </summary>
sealed class VirtualStomp : IDisposable
{
    public const string PortName = "STOMPBOX (StompShift virtual)";

    MidiSession? session;
    MidiEndpointConnection? connection;
    MidiVirtualDevice? device;
    MidiGroup? group;   // created in Start(): MidiGroup is a runtime class, absent until the SDK runtime is installed
    readonly List<byte> sysex = new();

    /// <summary>A complete MIDI 1.0 message from the host (raised on a MIDI service thread).</summary>
    public event Action<byte[]>? Received;
    public string Detail { get; private set; } = "";
    int debug = 40; // log the first messages each run, for diagnosing connections

    public bool Start()
    {
        if (!MidiVirtualDeviceManager.IsTransportAvailable)
        {
            Detail = "the Windows MIDI virtual device transport is not available";
            return false;
        }

        var endpoint = new MidiDeclaredEndpointInfo
        {
            Name = PortName,
            // Unique per launch: if a previous run was killed, the service may still hold its id, and creating a
            // device with a held id blocks.
            ProductInstanceId = $"STOMPSHIFT-VP-{Environment.ProcessId}-{DateTime.UtcNow:HHmmss}",
            SpecificationVersionMajor = 1,
            SpecificationVersionMinor = 1,
            SupportsMidi10Protocol = true,
            SupportsMidi20Protocol = false,
            SupportsReceivingJitterReductionTimestamps = false,
            SupportsSendingJitterReductionTimestamps = false,
            HasStaticFunctionBlocks = true,
        };
        var identity = new MidiDeclaredDeviceIdentity();
        var user = new MidiEndpointUserSuppliedInfo { Name = PortName, Description = "StompShift virtual pedal (simulator, no audio)" };
        var config = new MidiVirtualDeviceCreationConfig(PortName, "StompShift virtual pedal", "StompShift", endpoint, identity, user);

        var block = new MidiFunctionBlock
        {
            Number = 0,
            Name = PortName,
            IsActive = true,
            UIHint = MidiFunctionBlockUIHint.Unknown,
            FirstGroup = new MidiGroup(0),
            GroupCount = 1,
            Direction = MidiFunctionBlockDirection.Bidirectional,
            RepresentsMidi10Connection = MidiFunctionBlockRepresentsMidi10Connection.YesBandwidthUnrestricted,
            MaxSystemExclusive8Streams = 0,
            MidiCIMessageVersionFormat = 0,
        };
        config.FunctionBlocks.Add(block);

        group = new MidiGroup(0);
        Program.Log("midi: creating session");
        session = MidiSession.Create("StompShift Virtual Pedal");
        if (session == null) { Detail = "could not create a MIDI session"; return false; }

        Program.Log("midi: creating virtual device");
        device = MidiVirtualDeviceManager.CreateVirtualDevice(config);
        if (device == null) { Detail = "could not create the virtual device (is another copy of this app running?)"; return false; }
        device.SuppressHandledMessages = true;

        Program.Log("midi: connecting to " + device.DeviceEndpointDeviceId);
        connection = session.CreateEndpointConnection(device.DeviceEndpointDeviceId);
        if (connection == null) { Detail = "could not connect to the virtual device"; return false; }
        if (connection.AddMessageProcessingPlugin(device) != MidiMessageProcessingPluginAddResult.Succeeded)
        {
            Detail = "could not attach the virtual device to its connection";
            return false;
        }
        connection.MessageReceived += OnMessage;
        Program.Log("midi: opening");
        if (!connection.Open()) { Detail = "could not open the virtual device connection"; return false; }
        Detail = "ready";
        return true;
    }

    // Sends go through one worker thread, in order, so a slow MIDI service never blocks the window.
    readonly System.Collections.Concurrent.BlockingCollection<byte[]> outbox = new();
    Thread? sender;
    public void Enqueue(byte[] bytes)
    {
        if (sender == null) { sender = new Thread(() => { foreach (var b in outbox.GetConsumingEnumerable()) { try { Send(b); } catch (Exception ex) { Program.Log("send failed: " + ex.Message); } } }) { IsBackground = true, Name = "midi-out" }; sender.Start(); }
        outbox.Add(bytes);
    }

    /// <summary>Send one complete MIDI 1.0 message (channel message or F0..F7 SysEx) to the host.</summary>
    bool Send(byte[] bytes)
    {
        if (connection == null || group == null || bytes.Length == 0) return false;
        var words = MidiMessageConverter.ConvertMidi1CompleteMessageBytesToUmpWords(group, bytes, false, new MidiBytestreamToUmpMessageConverterState());
        if (words.Count == 0) return false;
        var r = connection.SendMultipleMessagesWordList(MidiClock.TimestampConstantSendImmediately, words);
        if (debug-- > 0) Program.Log($"out {Convert.ToHexString(bytes)} as {words.Count} words: {r}");
        return MidiEndpointConnection.SendMessageSucceeded(r);
    }

    void OnMessage(IMidiMessageReceivedEventSource sender, MidiMessageReceivedEventArgs args)
    {
        uint w0 = 0, w1 = 0, w2 = 0, w3 = 0;
        args.FillWords(out w0, out w1, out w2, out w3);
        var msg = UmpToMidi1(w0, w1);
        if (debug-- > 0) Program.Log($"in  UMP {w0:X8} {w1:X8} -> {(msg == null ? "-" : Convert.ToHexString(msg))}");
        if (msg != null) Received?.Invoke(msg);
    }

    /// <summary>UMP → MIDI 1.0 bytes. Handles the types a MIDI 1.0 host produces (1 system, 2 MIDI 1.0 channel
    /// voice, 3 SysEx7) plus program change / control change from type 4, in case a MIDI 2.0 host talks to it.</summary>
    internal byte[]? UmpToMidi1(uint w0, uint w1)
    {
        int type = (int)(w0 >> 28);
        if ((w0 >> 24 & 0xF) != 0) return null; // other groups are not ours
        switch (type)
        {
            case 1:
            {
                byte st = (byte)(w0 >> 16);
                int len = st switch { 0xF1 or 0xF3 => 2, 0xF2 => 3, _ => 1 };
                return new[] { st, (byte)(w0 >> 8 & 0x7F), (byte)(w0 & 0x7F) }[..len];
            }
            case 2:
            {
                byte st = (byte)(w0 >> 16);
                int len = (st & 0xF0) is 0xC0 or 0xD0 ? 2 : 3;
                return new[] { st, (byte)(w0 >> 8 & 0x7F), (byte)(w0 & 0x7F) }[..len];
            }
            case 3:
            {
                int status = (int)(w0 >> 20 & 0xF), n = (int)Math.Min(6, w0 >> 16 & 0xF);
                var data = new byte[] { (byte)(w0 >> 8), (byte)w0, (byte)(w1 >> 24), (byte)(w1 >> 16), (byte)(w1 >> 8), (byte)w1 };
                if (status is 0 or 1) { sysex.Clear(); sysex.Add(0xF0); }
                else if (sysex.Count == 0) return null; // continuation without a start
                for (int i = 0; i < n; i++) sysex.Add((byte)(data[i] & 0x7F));
                if (status is 0 or 3)
                {
                    sysex.Add(0xF7);
                    var done = sysex.ToArray(); sysex.Clear();
                    return done;
                }
                return null;
            }
            case 4:
            {
                byte st = (byte)(w0 >> 16 & 0xF0 | (w0 >> 16 & 0x0F));
                if ((st & 0xF0) == 0xC0) return new[] { st, (byte)(w1 >> 24 & 0x7F) };
                if ((st & 0xF0) == 0xB0) return new[] { st, (byte)(w0 >> 8 & 0x7F), (byte)(w1 >> 25) };
                return null;
            }
            default: return null;
        }
    }

    public void Dispose()
    {
        outbox.CompleteAdding();
        try
        {
            if (connection != null) session?.DisconnectEndpointConnection(connection.ConnectionId);
            session?.Dispose();
        }
        catch { /* shutting down */ }
        connection = null; session = null; device = null;
    }
}
