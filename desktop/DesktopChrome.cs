using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace GLMCode;

internal sealed partial class MainWindow
{
    private const int ThickFrame = 0x00040000, SystemMenu = 0x00080000;
    private const int MinimizeFlag = 0x00020000, MaximizeFlag = 0x00010000;
    private const int NcCalcSize = 0x83, NcLeftDown = 0xA1, Caption = 2;
    private const int WindowSize = 0x0005, WindowActivate = 0x0006;
    private const int ThemeChanged = 0x031A, CompositionChanged = 0x031E;
    private const int NcRenderingPolicy = 2, WindowCornerPreference = 33;
    private bool frameMaximized;
    private bool? lastMaximized;

    [DllImport("user32.dll")]
    private static extern bool IsZoomed(IntPtr hwnd);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();

    [DllImport("user32.dll")]
    private static extern bool PostMessage(IntPtr hwnd, int message, IntPtr wparam, IntPtr lparam);

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

    [StructLayout(LayoutKind.Sequential)]
    private readonly struct FrameMargins(int inset)
    {
        public readonly int Left = inset, Right = inset, Top = inset, Bottom = inset;
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd, in FrameMargins margins);

    // NCCALCSIZE gives the WebView the whole window. A one-physical-pixel
    // frame lets DWM draw the outer shadow without insetting the content.
    private void ApplyDesktopFrame(IntPtr hwnd)
    {
        frameMaximized = IsZoomed(hwnd);
        int enabled = 2; // DWMNCRP_ENABLED
        DwmSetWindowAttribute(hwnd, NcRenderingPolicy, ref enabled, sizeof(int));
        int corners = frameMaximized ? 1 : 2; // DWMWCP_DONOTROUND / DWMWCP_ROUND
        DwmSetWindowAttribute(hwnd, WindowCornerPreference, ref corners, sizeof(int));
        DwmExtendFrameIntoClientArea(hwnd, new FrameMargins(frameMaximized ? 0 : 1));
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        ApplyDesktopFrame(Handle);
    }

    private Guid? dictationSession;
    private bool directingComputer;
    private EventWaitHandle? finishDictation;
    private CancellationTokenSource? abortDictation;

    protected override CreateParams CreateParams
    {
        get
        {
            var options = base.CreateParams;
            // Keep the Windows sizing, snapping and taskbar behavior without a caption.
            options.Style |= ThickFrame | MinimizeFlag | MaximizeFlag | SystemMenu;
            return options;
        }
    }

    protected override void WndProc(ref Message message)
    {
        if (message.Msg == WmHotkey && message.WParam == MiniHotkey)
        {
            ToggleMiniHotkey();
            return;
        }
        // A maximized WS_THICKFRAME window extends beyond the monitor work area.
        // Let Windows reserve its invisible resize border when maximized.
        if (message.Msg == NcCalcSize && !IsZoomed(message.HWnd))
        {
            message.Result = IntPtr.Zero;
            return;
        }
        base.WndProc(ref message);
        if (!IsHandleCreated || Disposing) return;
        if (message.Msg is ThemeChanged or CompositionChanged ||
            message.Msg == WindowActivate && (message.WParam & 0xffff) != 0 ||
            message.Msg == WindowSize && message.WParam != 1 && IsZoomed(message.HWnd) != frameMaximized)
            ApplyDesktopFrame(message.HWnd);
    }

    private async Task SetupChrome(CoreWebView2 core)
    {
        core.Settings.IsNonClientRegionSupportEnabled = true;
        core.NavigationStarting += (_, _) => { abortDictation?.Cancel(); CloseMini(); };
        core.ProcessFailed += (_, _) => { abortDictation?.Cancel(); CloseMini(); };
        Deactivate += (_, _) => { if (!directingComputer) abortDictation?.Cancel(); };
        Resize += (_, _) => { if (WindowState == FormWindowState.Minimized && !directingComputer) abortDictation?.Cancel(); };
        core.NavigationCompleted += (_, ev) =>
        {
            if (!ev.IsSuccess || closing || !IsApp(core.Source)) return;
            lastMaximized = null;
            ReportWindowState();
        };
        Resize += (_, _) => ReportWindowState();
        // The WebView owns its child HWND, so hit-testing only the parent would
        // miss edge drags. Return just the 5 px edge hit areas to Windows.
        await core.AddScriptToExecuteOnDocumentCreatedAsync("window.glmMiniShortcut=" +
            JsonSerializer.Serialize(miniShortcut) + ";\n" + """
            if (window === top && location.hostname === '127.0.0.1') {
              window.glmNativeMini = true
              addEventListener('DOMContentLoaded', () => {
                const frame = document.createElement('div')
                frame.setAttribute('aria-hidden', 'true')
                frame.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none'
                const shadow = frame.attachShadow({mode:'closed'})
                const edges = [
                  ['w', '5px auto 5px 0'], ['e', '5px 0 5px auto'],
                  ['n', '0 5px auto 5px'], ['nw', '0 auto auto 0'], ['ne', '0 0 auto auto'],
                  ['s', 'auto 5px 0 5px'], ['sw', 'auto auto 0 0'], ['se', 'auto 0 0 auto']
                ]
                edges.forEach(([cursor, inset], i) => {
                  const grip = document.createElement('div')
                  grip.style.cssText = 'position:absolute;pointer-events:auto;app-region:no-drag;' +
                    'min-width:5px;min-height:5px;cursor:' + cursor + '-resize;inset:' + inset
                  grip.onpointerdown = e => {
                    if (e.button !== 0 || !e.isTrusted) return
                    e.preventDefault()
                    chrome.webview.postMessage('edge-' + (10 + i))
                  }
                  shadow.append(grip)
                })
                chrome.webview.addEventListener('message', e => {
                  if (e.data?.type === 'window') frame.hidden = e.data.maximized
                })
                document.body.append(frame)
              }, {once:true})
            }
            """);
    }

    private void ReportWindowState()
    {
        if (closing || browser.CoreWebView2 == null || !IsApp(browser.CoreWebView2.Source)) return;
        bool maximized = WindowState == FormWindowState.Maximized;
        if (lastMaximized == maximized) return;
        lastMaximized = maximized;
        browser.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "window", maximized }));
    }

    private void BeginMoveOrResize(int hit)
    {
        if (GetForegroundWindow() != Handle || (MouseButtons & MouseButtons.Left) == 0) return;
        if (hit != Caption && WindowState != FormWindowState.Normal) return;
        var point = Cursor.Position;
        ReleaseCapture();
        PostMessage(Handle, NcLeftDown, hit, (point.X & 0xffff) | (point.Y << 16));
    }

    private bool HandleWindowMessage(string json)
    {
        switch (json)
        {
            case "\"minimize\"":
                WindowState = FormWindowState.Minimized;
                return true;
            case "\"maximize\"":
                WindowState = WindowState == FormWindowState.Maximized
                    ? FormWindowState.Normal : FormWindowState.Maximized;
                return true;
            case "\"close\"":
                BeginInvoke(Close);
                return true;
            case "\"drag\"":
                BeginMoveOrResize(Caption);
                return true;
            default:
                if (json.StartsWith("\"dictate:", StringComparison.Ordinal) && json.EndsWith('"'))
                {
                    var parts = json[1..^1].Split(':', 3);
                    if (parts.Length != 3 || !Guid.TryParseExact(parts[2], "D", out var session)) return true;
                    if (parts[1] is "start" or "voice") BeginInvoke(() => StartDictation(session, parts[1] == "voice"));
                    else if (session == dictationSession)
                    {
                        if (parts[1] == "cancel") abortDictation?.Cancel();
                        else if (parts[1] == "stop") finishDictation?.Set();
                    }
                    return true;
                }
                if (json.Length == 9 && json.StartsWith("\"edge-", StringComparison.Ordinal) &&
                    int.TryParse(json.AsSpan(6, 2), out int edge) && edge >= 10 && edge <= 17)
                {
                    BeginMoveOrResize(edge);
                    return true;
                }
                return false;
        }
    }

    private void ReportDictation(Guid id, string state, string text = "")
    {
        if (closing || browser.IsDisposed) return;
        try
        {
            var core = browser.CoreWebView2;
            if (core != null && IsApp(core.Source))
                core.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "dictation", id, state, text }));
        }
        catch (Exception ex) when (ex is InvalidOperationException or COMException) { }
    }

    private async void StartDictation(Guid id, bool voice)
    {
        if (closing) return;
        if (dictationSession.HasValue)
        {
            ReportDictation(id, "error", "上一次听写正在结束，请稍后再试。");
            return;
        }
        dictationSession = id;
        using var cancel = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        abortDictation = cancel;
        cancel.CancelAfter(TimeSpan.FromSeconds(voice ? 1815 : 75));
        var token = cancel.Token;
        using var worker = new Process();
        var started = false;
        void StopWorker()
        {
            try { if (started && !worker.HasExited) worker.Kill(); }
            catch (Exception ex) when (ex is InvalidOperationException or System.ComponentModel.Win32Exception) { }
        }
        string? error = null;
        var completed = false;
        try
        {
            var core = browser.CoreWebView2;
            // A click on the detached, no-activate mini window is a native
            // user gesture. Consume it once. All other starts require a
            // focused WebView and recent browser user activation.
            bool detachedClick = voice && miniOwner == this && miniGestureUntil > Environment.TickCount64;
            miniGestureUntil = 0;
            string selector = voice ? "#skydive-voice[open]" : "#offline-dictation[open]";
            string activated = await core.ExecuteScriptAsync($"""
                ({(detachedClick ? "true" : "document.hasFocus() && navigator.userActivation.isActive")}) &&
                document.querySelector('{selector}')?.dataset.session === '{id}' &&
                ({(voice ? "window.glmNativeMini === true" : "document.querySelector('#offline-dictation').getClientRects().length > 0")})
                """);
            token.ThrowIfCancellationRequested();
            if (activated != "true" || !IsApp(core.Source) || (!detachedClick && GetForegroundWindow() != Handle)) return;
            if (voice && (miniOwner != this || !miniListening || mini?.Visible != true)) return;
            using var stop = new EventWaitHandle(false, EventResetMode.ManualReset, @"Local\GLMCode.Dictation." + id);
            finishDictation = stop;
            // The worker owns the microphone and the model so both are released on cancel.
            // Only recognition events and levels cross the pipe.
            worker.StartInfo = new ProcessStartInfo(Environment.ProcessPath!)
            {
                ArgumentList = { "--dictation", id.ToString(), Environment.ProcessId.ToString(),
                    voice ? "voice" : "draft" },
                WorkingDirectory = Root, CreateNoWindow = true, UseShellExecute = false,
                RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8,
                RedirectStandardError = true
            };
            directingComputer = voice;
            started = worker.Start();
            if (!started) return;
            // A redirected pipe can still be blocked in a native read. End the
            // recognizer immediately on cancellation or app exit. A voice task
            // may focus the target app and must still hear the stop command.
            using var release = token.Register(StopWorker);
            _ = worker.StandardError.BaseStream.CopyToAsync(Stream.Null, token);
            while (await worker.StandardOutput.ReadLineAsync(token) is { } line)
            {
                token.ThrowIfCancellationRequested();
                if (line == "READY") ReportDictation(id, "listening");
                else if (line.StartsWith("LEVEL ", StringComparison.Ordinal) &&
                         int.TryParse(line.AsSpan(6), out var level) && level is >= 0 and <= 100)
                    ReportDictation(id, "level", line[6..]);
                else if (voice && line == "SPEECH") ReportDictation(id, "speech");
                else if (line == "REJECTED") ReportDictation(id, "rejected");
                else if (line.StartsWith("PARTIAL ", StringComparison.Ordinal))
                    ReportDictation(id, "partial", line[8..]);
                else if (line.StartsWith("TEXT ", StringComparison.Ordinal))
                    ReportDictation(id, "text", line[5..]);
                else if (line == "END") completed = true;
                else if (line == "ERROR engine") error = "无法载入离线语音模型，请检查 models/asr 中的 SenseVoice 和 Silero 文件。";
                else if (line == "ERROR input") error = "无法打开默认麦克风，请检查设备和系统的麦克风权限。";
            }
            await worker.WaitForExitAsync(token);
            completed &= worker.ExitCode == 0;
        }
        catch (OperationCanceledException) { }
        catch (Exception ex) when (ex is InvalidOperationException or COMException or IOException or
            System.ComponentModel.Win32Exception or UnauthorizedAccessException) { }
        finally
        {
            StopWorker();
            directingComputer = false;
            dictationSession = null;
            finishDictation = null;
            abortDictation = null;
            if (token.IsCancellationRequested) ReportDictation(id, "cancel");
            else if (completed) ReportDictation(id, "done");
            else ReportDictation(id, "error", error ?? "语音识别未能完成，请检查麦克风并重试。");
        }
    }
}
