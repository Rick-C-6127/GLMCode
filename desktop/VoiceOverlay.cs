using System.Runtime.InteropServices;
using System.Text.Json;

namespace GLMCode;

internal sealed partial class MainWindow
{
    private const int MiniHotkey = 0x4214;
    private const int WmHotkey = 0x0312;
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
    [DllImport("user32.dll")]
    private static extern bool UnregisterHotKey(IntPtr hWnd, int id);

    // One no-activate window per application. The current document provides
    // status text and receives actions. Only a real click arms a voice start.
    private static MiniVoiceWindow? mini;
    private static MainWindow? miniOwner, lastDocument;
    private static string miniShortcut = "Alt+Win+P";
    private bool hasMiniHotkey, miniListening, miniExpanded;
    private long miniGestureUntil;

    private void BindMini()
    {
        if (start == null)
        {
            hasMiniHotkey = RegisterHotKey(Handle, MiniHotkey, 0x4009, 0x50); // NOREPEAT | WIN | ALT, P
            if (!hasMiniHotkey)
            {
                // A running Codex client may already own Alt+Win+P.
                hasMiniHotkey = RegisterHotKey(Handle, MiniHotkey, 0x4003, 0x50);
                miniShortcut = hasMiniHotkey ? "Ctrl+Alt+P" : "";
            }
        }
        lastDocument = this;
        Activated += (_, _) => lastDocument = this;
    }

    private void CloseMini(bool exiting = false)
    {
        if (exiting && hasMiniHotkey)
        {
            UnregisterHotKey(Handle, MiniHotkey);
            hasMiniHotkey = false;
        }
        if (exiting && lastDocument == this) lastDocument = Owner as MainWindow;
        if (miniOwner != this && !(exiting && Owner == null)) return;
        miniGestureUntil = 0;
        miniOwner = null;
        mini?.Dispose();
        mini = null;
    }

    private void ToggleMiniHotkey()
    {
        var window = miniOwner ?? lastDocument ?? this;
        if (!window.closing) window.MiniAction("visibility");
    }

    private void MiniAction(string action)
    {
        if (closing || browser.IsDisposed || browser.CoreWebView2 is not { } core || !IsApp(core.Source)) return;
        if (action == "toggle" && !miniListening) miniGestureUntil = Environment.TickCount64 + 2200;
        if (action == "edit" || (action == "activity" && !miniExpanded))
        {
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
            browser.Focus();
        }
        core.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "mini-action", action }));
    }

    private bool HandleMini(string json)
    {
        if (!json.StartsWith("{\"type\":\"mini\",", StringComparison.Ordinal) || json.Length > 16000) return false;
        using var document = JsonDocument.Parse(json);
        var data = document.RootElement;
        if (!data.TryGetProperty("visible", out var v) || v.ValueKind != JsonValueKind.True)
        {
            CloseMini();
            return true;
        }
        bool Flag(string key) => data.TryGetProperty(key, out var a) && a.ValueKind == JsonValueKind.True;
        int Number(string key) => data.TryGetProperty(key, out var a) && a.ValueKind == JsonValueKind.Number &&
            a.TryGetInt32(out int n) ? Math.Clamp(n, 0, 30000) : 0;
        string TextField(string key) => data.TryGetProperty(key, out var a) && a.ValueKind == JsonValueKind.String ?
            a.GetString() ?? "" : "";
        miniOwner = this;
        miniListening = Flag("listening");
        miniExpanded = Flag("expanded");
        if (mini == null || mini.IsDisposed)
        {
            mini = new MiniVoiceWindow(Root, action =>
            {
                var owner = miniOwner;
                if (owner is { closing: false }) owner.BeginInvoke(() => owner.MiniAction(action));
            });
            mini.Show();
        }
        mini.Render(miniListening, miniExpanded, Number("count"), TextField("title"),
            TextField("text"), Number("duration"), Flag("dark"));
        return true;
    }
}
