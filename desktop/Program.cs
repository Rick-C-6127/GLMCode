using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace GLMCode;

internal static class Program
{
    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr handle);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr handle, int command);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr handle);

    [STAThread]
    private static void Main(string[] args)
    {
        if (args is ["--dictation", ..] or ["--transcribe-wave", ..])
        {
            Environment.ExitCode = OfflineDictation.Run(args);
            return;
        }
        var path = Environment.ProcessPath!;
        var id = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(path.ToUpperInvariant())));
        using var instance = new Mutex(true, @"Local\GLMCode-" + id, out var first);
        if (!first)
        {
            FocusExisting(path);
            return;
        }
        ApplicationConfiguration.Initialize();
        Application.Run(new MainWindow());
    }

    private static void FocusExisting(string path)
    {
        for (var attempt = 0; attempt < 20; attempt++)
        {
            foreach (var candidate in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(path)))
            {
                using (candidate)
                {
                    try
                    {
                        if (candidate.Id == Environment.ProcessId ||
                            !path.Equals(candidate.MainModule?.FileName, StringComparison.OrdinalIgnoreCase)) continue;
                        var handle = candidate.MainWindowHandle;
                        if (handle == IntPtr.Zero) continue;
                        if (IsIconic(handle)) ShowWindow(handle, 9); // SW_RESTORE
                        SetForegroundWindow(handle);
                        return;
                    }
                    catch (Exception ex) when (ex is InvalidOperationException or System.ComponentModel.Win32Exception) { }
                }
            }
            Thread.Sleep(100);
        }
    }
}

internal sealed partial class MainWindow : Form
{
    private static readonly string Root = AppContext.BaseDirectory;
    private readonly WebView2 browser = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = StartupView.Sky };
    private readonly StartupView startup;
    private readonly TaskCompletionSource interfaceReady = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly CancellationTokenSource lifetime = new();
    private Process? server;
    private Uri? start;
    private bool closing, stopped, picking;
    private volatile string lastError = "";

    internal MainWindow(Uri? shared = null)
    {
        start = shared;
        Text = "GLMCode";
        Icon = Icon.ExtractAssociatedIcon(Environment.ProcessPath!);
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(880, 600);
        var area = Screen.FromPoint(Cursor.Position).WorkingArea;
        Size = new Size(Math.Min(1598, area.Width), Math.Min(950, area.Height));
        BackColor = StartupView.Sky;
        startup = new StartupView(() => BeginMoveOrResize(Caption), action => HandleWindowMessage(JsonSerializer.Serialize(action)));
        Controls.Add(startup);
        Shown += StartApp;
        Load += (_, _) => BindMini();
        FormClosing += StopApp;
    }

    private async void StartApp(object? sender, EventArgs e)
    {
        try
        {
            var token = lifetime.Token;
            if (start == null)
            {
                var info = new ProcessStartInfo(Path.Combine(Root, "runtime", "node.exe"))
                {
                    WorkingDirectory = Root,
                    ArgumentList = { "server.mjs", "--desktop" },
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardInput = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    StandardOutputEncoding = Encoding.UTF8,
                    StandardErrorEncoding = Encoding.UTF8
                };
                server = Process.Start(info) ?? throw new InvalidOperationException("无法启动本地服务。");
                server.ErrorDataReceived += (_, args) =>
                {
                    if (args.Data is { Length: > 0 } line) lastError = line[..Math.Min(line.Length, 300)];
                };
                server.BeginErrorReadLine();
                var line = await server.StandardOutput.ReadLineAsync(token).AsTask()
                    .WaitAsync(TimeSpan.FromSeconds(35), token);
                if (!Uri.TryCreate(line, UriKind.Absolute, out var uri) || uri.Scheme != "http" ||
                    uri.Host != "127.0.0.1" || uri.AbsolutePath != "/" || uri.UserInfo != "" ||
                    uri.Port <= 0 || uri.Fragment.Length < 2)
                    throw new InvalidOperationException("未能获取本地服务地址。请检查 server.mjs 和 runtime 目录。\n" + lastError);
                start = uri;
                _ = server.StandardOutput.BaseStream.CopyToAsync(Stream.Null, token);
            }

            Controls.Add(browser);
            browser.SendToBack();
            // Match the grayscale text edges of the sidebar on scaled Windows displays.
            var options = new CoreWebView2EnvironmentOptions { AdditionalBrowserArguments = "--disable-lcd-text" };
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Root, "data", "webview"), options);
            token.ThrowIfCancellationRequested();
            await browser.EnsureCoreWebView2Async(environment);
            token.ThrowIfCancellationRequested();
            var core = browser.CoreWebView2;
            await SetupChrome(core);
            token.ThrowIfCancellationRequested();
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.NavigationStarting += (_, nav) =>
            {
                if (IsApp(nav.Uri)) return;
                nav.Cancel = true;
                if (nav.IsUserInitiated && !nav.IsRedirected) OpenExternal(nav.Uri);
            };
            core.NewWindowRequested += (_, request) =>
            {
                request.Handled = true;
                if (request.IsUserInitiated && !IsApp(request.Uri)) OpenExternal(request.Uri);
            };
            core.PermissionRequested += (_, request) => request.State = CoreWebView2PermissionState.Deny;
            core.WebMessageReceived += OnMessage;
            core.NavigationCompleted += (_, nav) =>
            {
                if (!nav.IsSuccess && !closing)
                    interfaceReady.TrySetException(new InvalidOperationException("无法加载 GLMCode 界面。"+nav.WebErrorStatus));
            };
            core.Navigate(start.AbsoluteUri);
            // Keep the first frame in place through WebView creation, module
            // imports and the initial state fetch, including secondary windows.
            var ready = interfaceReady.Task.WaitAsync(TimeSpan.FromSeconds(35), token);
            if (server != null && await Task.WhenAny(ready, server.WaitForExitAsync(token)) != ready)
                throw new InvalidOperationException("本地服务意外退出。\n" + lastError);
            await ready;
            token.ThrowIfCancellationRequested();
            browser.BringToFront();
            startup.Dispose();
            browser.Focus();
            if (server == null) return;
            await server.WaitForExitAsync(token);
            if (!closing) throw new InvalidOperationException("本地服务意外退出，请重新启动。\n" + lastError);
        }
        catch (Exception ex)
        {
            if (closing) return;
            MessageBox.Show(this, ex.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    private bool IsApp(string source) =>
        start != null && Uri.TryCreate(source, UriKind.Absolute, out var uri) &&
        uri.Scheme == start.Scheme && uri.Host == start.Host && uri.Port == start.Port &&
        uri.UserInfo == "" && uri.AbsolutePath == "/";

    private void OpenExternal(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) ||
            uri.Scheme is not ("https" or "http") || uri.UserInfo.Length != 0) return;
        try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
        catch (System.ComponentModel.Win32Exception ex) { MessageBox.Show(this, ex.Message, Text); }
    }

    private void OnMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (closing || picking || !IsApp(e.Source)) return;
        if (e.WebMessageAsJson == "\"ui-ready\"")
        {
            interfaceReady.TrySetResult();
            return;
        }
        if (HandleMini(e.WebMessageAsJson) || HandleWindowMessage(e.WebMessageAsJson)) return;
        if (start != null && e.WebMessageAsJson.StartsWith("\"thread:", StringComparison.Ordinal))
        {
            var request = e.TryGetWebMessageAsString();
            if (Guid.TryParseExact(request[7..], "D", out var thread))
            {
                var target = new Uri(start.AbsoluteUri.Split('&')[0] + "&thread=" + thread);
                var root = Owner ?? this;
                var existing = root.OwnedForms.OfType<MainWindow>()
                    .FirstOrDefault(w => !w.closing &&
                        string.Equals(w.start?.AbsoluteUri, target.AbsoluteUri, StringComparison.Ordinal));
                if (existing == null) new MainWindow(target).Show(root);
                else
                {
                    if (existing.WindowState == FormWindowState.Minimized)
                        existing.WindowState = FormWindowState.Normal;
                    existing.Activate();
                }
            }
            return;
        }
        var type = e.WebMessageAsJson switch
        {
            "\"folder\"" => "folder",
            "\"model\"" => "model",
            _ => null
        };
        if (type == null) return;
        picking = true;
        // Run the modal chooser after WebView2's event callback has unwound.
        BeginInvoke(() =>
        {
            try
            {
                if (closing || !IsApp(browser.CoreWebView2.Source)) return;
                string path = "";
                if (type == "folder")
                {
                    using var dialog = new FolderBrowserDialog
                    {
                        Description = "选择 Agent 工作区",
                        UseDescriptionForTitle = true,
                        InitialDirectory = Root
                    };
                    if (dialog.ShowDialog(this) == DialogResult.OK) path = dialog.SelectedPath;
                }
                else
                {
                    using var dialog = new OpenFileDialog
                    {
                        Title = "选择本地 GGUF 模型",
                        Filter = "GGUF 模型 (*.gguf)|*.gguf",
                        InitialDirectory = Path.Combine(Root, "models"),
                        RestoreDirectory = true
                    };
                    if (dialog.ShowDialog(this) == DialogResult.OK &&
                        dialog.FileName.EndsWith(".gguf", StringComparison.OrdinalIgnoreCase)) path = dialog.FileName;
                }
                if (!closing && IsApp(browser.CoreWebView2.Source))
                    browser.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type, path }));
            }
            finally { picking = false; }
        });
    }

    private async void StopApp(object? sender, FormClosingEventArgs e)
    {
        if (stopped) return;
        e.Cancel = true;
        if (closing) return;
        closing = true;
        CloseMini(true);
        lifetime.Cancel();
        await Task.Yield();
        Hide();
        browser.Dispose();
        if (server != null)
        {
            try
            {
                if (!server.HasExited)
                {
                    try
                    {
                        await server.StandardInput.WriteLineAsync("shutdown");
                        server.StandardInput.Close();
                    }
                    catch (IOException) { }
                    try { await server.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(10)); }
                    catch (TimeoutException) { if (!server.HasExited) server.Kill(entireProcessTree: true); }
                }
            }
            catch (Exception ex) when (ex is InvalidOperationException or System.ComponentModel.Win32Exception) { }
            finally { server.Dispose(); }
        }
        lifetime.Dispose();
        stopped = true;
        Close();
    }
}
