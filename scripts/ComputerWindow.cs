// Compiled in memory by computer.ps1 with the Windows .NET Framework.
// All identifiers are scoped to a live window and a fresh UIA snapshot.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Automation;

public static class GlmComputer
{
    private delegate bool WindowCallback(IntPtr handle, IntPtr state);
    [DllImport("user32")] private static extern bool EnumWindows(WindowCallback callback, IntPtr state);
    [DllImport("user32")] private static extern bool EnumChildWindows(IntPtr handle, WindowCallback callback, IntPtr state);
    [DllImport("user32")] private static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32")] private static extern bool IsWindowEnabled(IntPtr handle);
    [DllImport("user32")] private static extern bool IsIconic(IntPtr handle);
    [DllImport("user32")] private static extern IntPtr GetWindow(IntPtr handle, int command);
    [DllImport("user32")] private static extern IntPtr GetAncestor(IntPtr handle, int command);
    [DllImport("user32")] private static extern uint GetWindowThreadProcessId(IntPtr handle, out int process);
    [DllImport("user32", CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr handle, StringBuilder text, int length);
    [DllImport("user32", CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr handle, StringBuilder text, int length);
    [DllImport("user32", CharSet=CharSet.Unicode)] private static extern int GetWindowLong(IntPtr handle, int index);
    [DllImport("user32", CharSet=CharSet.Unicode)]
    private static extern IntPtr SendMessageTimeout(IntPtr handle, uint msg, IntPtr wParam, string text,
        uint flags, uint timeout, out IntPtr result);
    [DllImport("dwmapi")] private static extern int DwmGetWindowAttribute(IntPtr handle, int attr, out int value, int bytes);
    [DllImport("advapi32")] private static extern bool OpenProcessToken(IntPtr process, int access, out IntPtr token);
    [DllImport("advapi32")] private static extern bool GetTokenInformation(IntPtr token,int info,out int result,int bytes,out int length);
    [DllImport("kernel32")] private static extern bool CloseHandle(IntPtr handle);
    [DllImport("user32")] private static extern bool PrintWindow(IntPtr hwnd,IntPtr hdc,uint flags);
    [DllImport("user32")] private static extern bool GetWindowRect(IntPtr hwnd,out NativeRect rect);
    [DllImport("user32")] private static extern bool GetWindowDisplayAffinity(IntPtr hwnd,out uint affinity);
    [DllImport("user32")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
    [StructLayout(LayoutKind.Sequential)]
    private struct NativeRect {public int Left,Top,Right,Bottom;}

    private sealed class Target
    {
        public string Id, Title, App;
        public IntPtr Frame, Content;
        public int Pid;
        public object Info { get { return new {id=Id, title=Title, app=App}; } }
    }

    private static readonly string Windows = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
    private static readonly string Store = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"WindowsApps");
    private static readonly int Session = Process.GetCurrentProcess().SessionId;
    private static readonly Dictionary<string,string> Apps = new Dictionary<string,string> {
        {"notepad","notepad.exe"}, {"calculator","calc.exe"}, {"paint","mspaint.exe"}
    };
    // On Windows 11 Paint may only be installed as a Microsoft Store package.
    // Resolve these fixed AUMIDs through Windows, without consulting PATH or aliases.
    private static readonly Dictionary<string,string> Packages = new Dictionary<string,string> {
        {"notepad","Microsoft.WindowsNotepad"}, {"calculator","Microsoft.WindowsCalculator"}, {"paint","Microsoft.Paint"}
    };
    [ComImport, Guid("2E941141-7F97-4756-BA1D-9DECDE894A3D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IActivation
    {
        void ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string id,
            [MarshalAs(UnmanagedType.LPWStr)] string arguments, uint options, out uint process);
    }

    private static string Fingerprint(params object[] parts)
    {
        var text = new StringBuilder();
        foreach (var part in parts) {
            string value = Convert.ToString(part);
            text.Append(value.Length).Append(':').Append(value);
        }
        using (var hash = SHA256.Create()) {
            return BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(text.ToString())),0,12)
                .Replace("-","").ToLowerInvariant();
        }
    }

    private static string Short(string text, int max)
    {
        if (String.IsNullOrEmpty(text)) return "";
        if (text.Length <= max) return text;
        if (Char.IsHighSurrogate(text[max-1])) max--;
        return text.Substring(0,max) + "…";
    }

    // Standard machine installations are fixed paths. For a per-user install
    // require an offline-valid publisher signature too. No PATH lookups.
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    private struct TrustFile
    {
        public int Size;
        [MarshalAs(UnmanagedType.LPWStr)] public string Path;
        public IntPtr Handle,Subject;
    }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    private struct TrustData
    {
        public int Size;
        public IntPtr Policy,Client;
        public int Ui,Revocation,Choice;
        public IntPtr File;
        public int State;
        public IntPtr Handle,Url;
        public int Flags,Context;
        public IntPtr Signature;
    }
    [DllImport("wintrust.dll",ExactSpelling=true)]
    private static extern int WinVerifyTrust(IntPtr hwnd,ref Guid action,ref TrustData data);
    private static bool SignedBy(string path,string publisher)
    {
        Guid action=new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");
        var file=new TrustFile {Size=Marshal.SizeOf(typeof(TrustFile)),Path=path};
        var data=new TrustData {Size=Marshal.SizeOf(typeof(TrustData)),Ui=2,Choice=1,
            File=Marshal.AllocHGlobal(file.Size), Flags=0x1010}; // no UI, cache-only
        try {
            Marshal.StructureToPtr(file,data.File,false);
            if (WinVerifyTrust(new IntPtr(-1),ref action,ref data)!=0) return false;
            using(var signed=X509Certificate.CreateFromSignedFile(path))
            using(var certificate=new X509Certificate2(signed))
                return certificate.GetNameInfo(X509NameType.SimpleName,false).Equals(publisher,StringComparison.Ordinal);
        } catch { return false; }
        finally { Marshal.DestroyStructure(data.File,typeof(TrustFile)); Marshal.FreeHGlobal(data.File); }
    }

    internal static string AppForPath(string path)
    {
        var ci = StringComparison.OrdinalIgnoreCase;
        if (String.IsNullOrWhiteSpace(path) || !Path.IsPathRooted(path)) return null;
        var options = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;
        foreach (var item in Apps)
            if (path.Equals(Path.Combine(Environment.SystemDirectory,item.Value),ci)) return item.Key;
        if (path.Equals(Path.Combine(Windows,"notepad.exe"),ci)) return "notepad";
        if (path.Equals(Path.Combine(Windows,"explorer.exe"),ci)) return "explorer";
        if (path.Equals(Path.Combine(Environment.SystemDirectory,"ApplicationFrameHost.exe"),ci)) return "frame";
        foreach (string dir in new[]{Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86)}) {
            if (dir.Length==0 || !path.StartsWith(dir+"\\",ci)) continue;
            string relative=path.Substring(dir.Length+1).ToLowerInvariant();
            switch (relative) {
                case @"microsoft\edge\application\msedge.exe": return "edge";
                case @"google\chrome\application\chrome.exe": return "chrome";
                case @"mozilla firefox\firefox.exe": return "firefox";
                case @"notepad++\notepad++.exe": return "notepadpp";
                case @"microsoft vs code\code.exe": return "vscode";
            }
            if (Regex.IsMatch(relative,@"\Amicrosoft office\\(?:root\\)?office1[456]\\(?:winword|excel|powerpnt)\.exe\z",options)) {
                var office=Path.GetFileNameWithoutExtension(relative);
                return office=="powerpnt"?"powerpoint":office=="winword"?"word":"excel";
            }
        }
        string local=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (local.Length>0 && path.StartsWith(local+"\\",ci)) {
            switch(path.Substring(local.Length+1).ToLowerInvariant()) {
                case @"programs\microsoft vs code\code.exe":
                    return SignedBy(path,"Microsoft Corporation")?"vscode":null;
                case @"google\chrome\application\chrome.exe":
                    return SignedBy(path,"Google LLC")?"chrome":null;
                case @"microsoft\edge\application\msedge.exe":
                    return SignedBy(path,"Microsoft Corporation")?"edge":null;
            }
        }
        if (!path.StartsWith(Store + "\\",ci)) return null;
        var package = path.Substring(Store.Length+1);
        if (Regex.IsMatch(package,@"\AMicrosoft\.WindowsNotepad_[\w.]+__8wekyb3d8bbwe\\(?:Notepad\\)?Notepad\.exe\z",options)) return "notepad";
        if (Regex.IsMatch(package,@"\AMicrosoft\.WindowsCalculator_[\w.]+__8wekyb3d8bbwe\\CalculatorApp\.exe\z",options)) return "calculator";
        if (Regex.IsMatch(package,@"\AMicrosoft\.Paint_[\w.]+__8wekyb3d8bbwe\\(?:PaintApp\\)?mspaint\.exe\z",options)) return "paint";
        return null;
    }

    private static string Identify(IntPtr handle, out int pid, out long start)
    {
        start=0;
        GetWindowThreadProcessId(handle,out pid);
        using (var p=Process.GetProcessById(pid)) {
            if (!Regex.IsMatch(p.ProcessName,@"\A(?:notepad|mspaint|calc|calculatorapp|applicationframehost|explorer|msedge|chrome|firefox|code|notepad\+\+|winword|excel|powerpnt)\z",
                RegexOptions.IgnoreCase|RegexOptions.CultureInvariant) || p.SessionId!=Session) return null;
            string app=AppForPath(p.MainModule.FileName);
            IntPtr token;
            if (app==null || !OpenProcessToken(p.Handle,8,out token)) return null;
            try {
                int kind,length;
                // Reject elevated split tokens, services and other users' windows.
                if (!GetTokenInformation(token,18,out kind,4,out length) || kind==2) return null;
                using (var identity=new WindowsIdentity(token))
                using (var caller=WindowsIdentity.GetCurrent())
                    if (identity.IsSystem || identity.User==null || !identity.User.Equals(caller.User)) return null;
            } finally { CloseHandle(token); }
            start=p.StartTime.ToUniversalTime().Ticks;
            return app;
        }
    }

    private static string ClassOf(IntPtr hwnd)
    {
        var name = new StringBuilder(128);
        GetClassName(hwnd,name,name.Capacity);
        return name.ToString();
    }

    private static Target Bind(IntPtr frame)
    {
        int cloaked;
        if (!IsWindowVisible(frame) || IsIconic(frame) || !IsWindowEnabled(frame) ||
            GetWindow(frame,4)!=IntPtr.Zero || GetAncestor(frame,2)!=frame ||
            DwmGetWindowAttribute(frame,14,out cloaked,4)!=0 || cloaked!=0 ||
            ClassOf(frame)=="#32770") return null;
        int pid;
        long start;
        var app=Identify(frame,out pid,out start);
        if (app==null) return null;
        // Do not mistake Explorer's desktop, taskbar, transient menus or
        // shell flyouts for a user-selected folder window.
        string cls=ClassOf(frame);
        if (app=="explorer" && cls!="CabinetWClass" && cls!="ExploreWClass") return null;
        if ((app=="chrome" || app=="edge" || app=="vscode") && !cls.StartsWith("Chrome_WidgetWin_")) return null;
        if (app=="firefox" && cls!="MozillaWindowClass") return null;
        var content=frame;
        var owner=Fingerprint(frame,pid,start,cls);
        // Older UWP Calculator versions have a system-owned outer frame.
        if (app=="frame") {
            var children = new List<IntPtr>();
            EnumChildWindows(frame,(h,unused)=>{
                if (IsWindowVisible(h) && ClassOf(h)=="Windows.UI.Core.CoreWindow") children.Add(h);
                return children.Count<2;
            },IntPtr.Zero);
            if (children.Count!=1) return null;
            content=children[0];
            app=Identify(content,out pid,out start);
            if (app!="calculator") return null;
        }
        var title=new StringBuilder(180);
        if (GetWindowText(frame,title,title.Capacity)<=0) return null;
        return new Target {Frame=frame,Content=content,Pid=pid,App=app,Title=title.ToString(),
            Id="w"+Fingerprint(owner,content,pid,start,app)};
    }

    private static List<Target> ListWindows()
    {
        var results=new List<Target>();
        EnumWindows((h,unused)=>{
            try {
                Target win=Bind(h);
                if (win!=null) results.Add(win);
            } catch (Exception) { /* A window may close during enumeration. */ }
            return results.Count<48;
        },IntPtr.Zero);
        return results;
    }

    private static object Launch(string app)
    {
        if (!Apps.ContainsKey(app)) throw new InvalidOperationException("只能打开记事本、计算器或画图。");
        // Activation can restore an existing, minimized window. Never treat it
        // as a new one or read the titles of unrelated apps to detect reuse.
        var previous=new HashSet<IntPtr>();
        EnumWindows((h,unused)=>{previous.Add(h);return true;},IntPtr.Zero);
        try {
            var cls=Type.GetTypeFromCLSID(new Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C"));
            var activator=(IActivation)Activator.CreateInstance(cls);
            uint pid;
            activator.ActivateApplication(Packages[app]+"_8wekyb3d8bbwe!App",null,0,out pid);
        } catch (COMException) {
            var info=new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,Apps[app])) {
                UseShellExecute=false, WorkingDirectory=Environment.SystemDirectory
            };
            if (!File.Exists(info.FileName)) throw new InvalidOperationException("系统未提供该应用。");
            using (Process.Start(info)) {}
        }
        var elapsed=Stopwatch.StartNew();
        while (elapsed.ElapsedMilliseconds<6500) {
            Thread.Sleep(270);
            var opened=ListWindows().Where(w=>w.App==app&&!previous.Contains(w.Frame)).ToArray();
            if (opened.Length>0) return new {windows=opened.Select(w=>w.Info).ToArray()};
        }
        throw new InvalidOperationException("未找到新的可操作窗口。应用可能复用了已有窗口，请在窗口列表中手动选择。");
    }

    private static T Pattern<T>(AutomationElement element,AutomationPattern pattern) where T : class
    {
        object result;
        return element.TryGetCurrentPattern(pattern,out result) ? result as T : null;
    }

    // Some versions of the Notepad document expose TextPattern only. In that
    // case target the bound native edit control, without focus or keystrokes.
    private static IntPtr Editor(Target win, AutomationElement element)
    {
        var hwnd = new IntPtr(element.Current.NativeWindowHandle);
        if (win.App!="notepad" || hwnd==IntPtr.Zero || GetAncestor(hwnd,2)!=win.Frame ||
            !IsWindowVisible(hwnd) || !IsWindowEnabled(hwnd)) return IntPtr.Zero;
        int pid;
        GetWindowThreadProcessId(hwnd,out pid);
        int style=GetWindowLong(hwnd,-16);
        if (pid!=win.Pid || (style&(0x800|0x20))!=0 ||
            ((style&0x4)==0 && element.Current.ControlType!=ControlType.Document)) return IntPtr.Zero;
        string name=ClassOf(hwnd);
        return name=="Edit" || name.StartsWith("RichEdit",StringComparison.OrdinalIgnoreCase) ? hwnd : IntPtr.Zero;
    }

    private sealed class Item
    {
        public string Id, Name, Type, Value;
        public AutomationElement Element;
        public List<string> Actions=new List<string>();
        public object Info { get {
            return new {id=Id,title=Short(Name,120),type=Type,value=Short(Value,2000),actions=Actions.ToArray()};
        } }
    }

    internal static bool AllowsButton(string app,string name,ControlType type)
    {
        if (app=="notepad" || String.IsNullOrWhiteSpace(name) || Dangerous.IsMatch(name) ||
            (type!=ControlType.Button && type!=ControlType.CheckBox && type!=ControlType.RadioButton &&
             type!=ControlType.ListItem && type!=ControlType.TabItem && type!=ControlType.TreeItem &&
             type!=ControlType.ComboBox && type!=ControlType.MenuItem && type!=ControlType.Hyperlink &&
             type!=ControlType.SplitButton && type!=ControlType.DataItem && type!=ControlType.HeaderItem)) return false;
        return !Regex.IsMatch(name,@"登录|账户|账号|隐私|设置|安全|关闭|退出|最小化|最大化|还原窗口|删除|另存|保存|导出|打印|共享|分享|发送|上传|打开文件|剪贴板|复制|粘贴|剪切|购物|购买|联机|在线|帮助|反馈|copilot|cocreator|sign in|account|privacy|settings|security|close|exit|minimize|maximize|restore window|delete|save|export|print|share|send|upload|open file|clipboard|copy|paste|cut|buy|online|help|feedback", RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
    }

    private const RegexOptions MatchOptions=RegexOptions.IgnoreCase|RegexOptions.CultureInvariant;
    private static readonly Regex Secret=new Regex(
        @"密码|口令|密钥|验证码|凭据|私钥|安全码|支付密码|银行卡|password|passcode|passphrase|secret|credential|api.?key|private.?key|access.?token|verification.?code|one.time.code|credit.?card|\b(?:pin|otp|cvv|cvc)\b",MatchOptions);
    private static readonly Regex Terminal=new Regex(
        @"终端|命令行|命令提示符|控制台|命令面板|powershell|terminal|command prompt|command palette|developer tools|devtools|\b(?:shell|conhost|bash|cmd|console)\b",MatchOptions);
    private static readonly Regex Dangerous=new Regex(
        @"关机|关掉电脑|电源选项|休眠|睡眠|注销|重启|重新启动|管理员|提权|运行|安装|卸载|清空|清除|覆盖|替换|格式化|执行|宏|调试|下载|允许|授权|确认付款|支付|提交|发布|转账|结账|同意|移除|共享|shut\s*down|power\s*off|restart|hibernate|log\s*off|sign\s*out|administra|install|uninstall|download|allow|consent|checkout|purchase|payment|submit|publish|transfer|remove|execute|debug|overwrite|\b(?:yes|run|pay|macro|commit|push|move|rename)\b|\.(?:cmd|bat|ps1|reg|msi|exe|js|vbs|lnk|hta|scr)(?:\b|$)",MatchOptions);
    private static bool Protected(AutomationElement.AutomationElementInformation state)
    {
        if (state.IsPassword) return true;
        string label=(state.Name??"")+" "+(state.AutomationId??"");
        if (Secret.IsMatch(label) || Terminal.IsMatch(label)) return true;
        IntPtr hwnd=new IntPtr(state.NativeWindowHandle);
        return hwnd!=IntPtr.Zero && ClassOf(hwnd).Equals("Edit",StringComparison.OrdinalIgnoreCase)
            && (GetWindowLong(hwnd,-16)&0x20)!=0;
    }

    private static Item Describe(Target win,AutomationElement el)
    {
        var state=el.Current;
        if (state.ProcessId!=win.Pid || Protected(state) || !state.IsEnabled ||
            state.IsOffscreen || state.BoundingRectangle.IsEmpty) return null;
        var kind=state.ControlType;
        var item=new Item {Element=el,Name=state.Name??"",Type=kind.ProgrammaticName.Replace("ControlType.","")};
        if (win.App=="notepad" && (kind==ControlType.Document || kind==ControlType.Edit)) {
            // Ignore single-line controls, e.g. Find, Replace and tab names.
            var native=Editor(win,el);
            if (kind==ControlType.Edit && native==IntPtr.Zero) return null;
            var value=Pattern<ValuePattern>(el,ValuePattern.Pattern);
            bool editable=false;
            if (value!=null) {
                item.Value=value.Current.Value;
                editable=!value.Current.IsReadOnly;
            } else {
                var text=Pattern<TextPattern>(el,TextPattern.Pattern);
                if (text!=null) {
                    item.Value=text.DocumentRange.GetText(2001);
                    editable=native!=IntPtr.Zero;
                }
            }
            if (editable && item.Value!=null && item.Value.Length<=2000) item.Actions.Add("set_text");
            if (String.IsNullOrEmpty(item.Name)) item.Name="记事本文本";
        } else if (kind==ControlType.Edit) {
            // Never place text in address bars, code/terminal panes, formula
            // bars, file names or unnamed fields. This is a UIA field update,
            // not a global keyboard or clipboard operation.
            bool search=Regex.IsMatch(item.Name,@"搜索|查找|筛选|过滤|\b(?:search|find|filter)\b",MatchOptions);
            bool web=(win.App=="chrome" || win.App=="edge" || win.App=="firefox");
            if (String.IsNullOrWhiteSpace(item.Name) || (!search && !web) || Dangerous.IsMatch(item.Name) ||
                Regex.IsMatch(item.Name+" "+state.AutomationId,
                    @"地址|网址|链接|地址栏|文件名|公式|address|url|omnibox|location|file name|formula",MatchOptions)) return null;
            var value=Pattern<ValuePattern>(el,ValuePattern.Pattern);
            if (value!=null) {
                item.Value=value.Current.Value;
                if (!value.Current.IsReadOnly && item.Value!=null && item.Value.Length<=2000) item.Actions.Add("set_text");
            }
        }
        if (AllowsButton(win.App,item.Name,kind)) {
            // Invoking an Explorer item opens its file. Selection and
            // expansion are sufficient here and do not launch a program.
            bool opensFile=win.App=="explorer" && (kind==ControlType.ListItem ||
                kind==ControlType.TreeItem || kind==ControlType.DataItem);
            if (!opensFile && Pattern<InvokePattern>(el,InvokePattern.Pattern)!=null) item.Actions.Add("click");
            var toggle=Pattern<TogglePattern>(el,TogglePattern.Pattern);
            if (toggle!=null) {
                item.Actions.Add("toggle");
                item.Value=toggle.Current.ToggleState.ToString();
            }
            var selection=Pattern<SelectionItemPattern>(el,SelectionItemPattern.Pattern);
            if (selection!=null) {
                item.Actions.Add("select");
                if (item.Value==null) item.Value=selection.Current.IsSelected?"已选择":"未选择";
            }
            var expand=Pattern<ExpandCollapsePattern>(el,ExpandCollapsePattern.Pattern);
            if (expand!=null) {
                var stateNow=expand.Current.ExpandCollapseState;
                if (stateNow==ExpandCollapseState.Collapsed) item.Actions.Add("expand");
                if (stateNow==ExpandCollapseState.Expanded) item.Actions.Add("collapse");
            }
        }
        if (kind==ControlType.Document || kind==ControlType.List || kind==ControlType.Pane || kind==ControlType.Edit) {
            var scroll=Pattern<ScrollPattern>(el,ScrollPattern.Pattern);
            if (scroll!=null && scroll.Current.VerticallyScrollable) item.Actions.AddRange(new[]{"scroll_up","scroll_down"});
        }
        // Guide mode may point at a labelled control even when the app or
        // operation is restricted. Highlight never receives input privileges.
        bool label=kind==ControlType.Text || kind==ControlType.Button || kind==ControlType.MenuItem ||
            kind==ControlType.Hyperlink || kind==ControlType.TabItem || kind==ControlType.CheckBox ||
            kind==ControlType.ComboBox || kind==ControlType.TreeItem || kind==ControlType.RadioButton;
        if (item.Actions.Count==0 && item.Value==null && (!label || String.IsNullOrWhiteSpace(item.Name))) return null;
        item.Actions.Add("highlight");
        var bounds=state.BoundingRectangle;
        item.Id="c"+Fingerprint(win.Id,win.Title,String.Join(".",el.GetRuntimeId()),state.AutomationId,
            state.NativeWindowHandle,state.ClassName,bounds.X,bounds.Y,bounds.Width,bounds.Height,
            item.Type,item.Name,item.Value,String.Join(",",item.Actions));
        return item;
    }

    private static List<Item> Snapshot(Target win)
    {
        var root=AutomationElement.FromHandle(win.Content);
        var walk=TreeWalker.ControlViewWalker;
        var pending=new Queue<AutomationElement>();
        pending.Enqueue(root);
        var items=new List<Item>();
        int seen=0;
        while (pending.Count!=0 && seen<800 && items.Count<180) {
            var node=pending.Dequeue();
            for (var el=walk.GetFirstChild(node);el!=null && seen++<800 && items.Count<180;el=walk.GetNextSibling(el)) {
                var state=el.Current;
                if (state.ProcessId!=win.Pid || state.IsOffscreen || !state.IsEnabled || Protected(state)) continue;
                var kind=state.ControlType;
                if (kind==ControlType.Window || kind==ControlType.TitleBar) continue;
                if (kind!=ControlType.Edit && kind!=ControlType.Text &&
                    (kind!=ControlType.Document || win.App=="edge" || win.App=="chrome" || win.App=="firefox" || win.App=="vscode"))
                    pending.Enqueue(el);
                var item=Describe(win,el);
                if (item!=null) items.Add(item);
            }
        }
        return items;
    }

    // A visual marker only. UI Automation runs on the original thread, which
    // must not own the indicator window while querying controls in other apps.
    private sealed class PointerCue : IDisposable
    {
        private const int Size=160;
        private const int NoActivate=0x08000000, Layered=0x80000, ToolWindow=0x80, Transparent=0x20, Topmost=8;
        [DllImport("user32",CharSet=CharSet.Unicode)]
        private static extern IntPtr CreateWindowEx(int ex,string cls,string name,uint style,int x,int y,int w,int h,
            IntPtr parent,IntPtr menu,IntPtr instance,IntPtr param);
        [DllImport("user32")] private static extern bool DestroyWindow(IntPtr window);
        [DllImport("user32")] private static extern bool ShowWindow(IntPtr window,int how);
        [DllImport("user32")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
        [StructLayout(LayoutKind.Sequential)]
        private struct Blend { public byte Operation,Flags,Opacity,Format; }
        [DllImport("user32")] private static extern bool UpdateLayeredWindow(IntPtr win,IntPtr dst,
            ref Point position,ref Point size,IntPtr src,ref Point origin,uint key,ref Blend blend,int flags);
        [DllImport("gdi32")] private static extern IntPtr CreateCompatibleDC(IntPtr source);
        [DllImport("gdi32")] private static extern IntPtr SelectObject(IntPtr dc,IntPtr obj);
        [DllImport("gdi32")] private static extern bool DeleteObject(IntPtr obj);
        [DllImport("gdi32")] private static extern bool DeleteDC(IntPtr dc);

        private readonly ManualResetEventSlim arrived=new ManualResetEventSlim();
        private readonly ManualResetEventSlim done=new ManualResetEventSlim();
        private readonly Thread worker;
        private IntPtr window,dc;
        internal bool Applied;

        internal PointerCue(System.Windows.Rect bounds,bool click)
        {
            int x=(int)Math.Round(bounds.Left+bounds.Width/2);
            int y=(int)Math.Round(bounds.Top+bounds.Height/2);
            worker=new Thread(()=>Animate(x,y,click)){IsBackground=true};
            worker.Start();
            arrived.Wait(600);
        }

        // The tip is at (-8,-8) relative to the centre of the soft light.
        internal static Bitmap Draw(float pulse)
        {
            var bitmap=new Bitmap(Size,Size,PixelFormat.Format32bppPArgb);
            using (var g=Graphics.FromImage(bitmap))
            using (var arrow=new GraphicsPath())
            using (var halo=new GraphicsPath())
            using (var edge=new Pen(Color.FromArgb(247,249,255),4f){LineJoin=LineJoin.Round})
            using (var ink=new SolidBrush(Color.FromArgb(8,8,8))) {
                g.SmoothingMode=SmoothingMode.AntiAlias;
                g.TranslateTransform(Size/2,Size/2);
                float radius=72+7*pulse;
                halo.AddEllipse(-radius,-radius,2*radius,2*radius);
                using (var light=new PathGradientBrush(halo)) {
                    light.CenterPoint=new PointF(0,0);
                    light.InterpolationColors=new ColorBlend {
                        Positions=new float[]{0,.15f,.3f,.45f,.6f,.75f,.9f,1},
                        Colors=new int[]{0,5,18,34,54,71,83,86}.Select(a=>
                            Color.FromArgb((int)(a*(1+.22f*pulse)),28,110,242)).ToArray()
                    };
                    g.FillPath(light,halo);
                }
                float factor=1-.10f*pulse;
                g.ScaleTransform(factor,factor);
                arrow.AddBezier(-7,-4,-8,-7,-7,-8,-4,-7);
                arrow.AddLine(-4,-7,11,-2);
                arrow.AddBezier(11,-2,13,-1,13,0,11,1);
                arrow.AddLine(11,1,5,4);
                arrow.AddLine(5,4,2,11);
                arrow.AddBezier(2,11,1,13,-1,13,-2,11);
                arrow.CloseFigure();
                g.DrawPath(edge,arrow);
                g.FillPath(ink,arrow);
            }
            return bitmap;
        }

        private bool Paint(int x,int y,double opacity,float pulse)
        {
            var position=new Point(x+8-Size/2,y+8-Size/2);
            var origin=new Point();
            var size=new Point(Size,Size);
            var blend=new Blend{Opacity=(byte)Math.Round(opacity*255),Format=1};
            using (var bitmap=Draw(pulse)) {
                // The layered window needs premultiplied BGRA. GDI+ blends
                // against the RGB of the key even at zero alpha, so use black.
                var handle=bitmap.GetHbitmap(Color.FromArgb(0));
                var previous=SelectObject(dc,handle);
                try { return UpdateLayeredWindow(window,IntPtr.Zero,ref position,ref size,dc,ref origin,0,ref blend,2); }
                finally { SelectObject(dc,previous); DeleteObject(handle); }
            }
        }

        private void Animate(int x,int y,bool click)
        {
            try {
                // UIA reports physical screen coordinates, including negative
                // positions on secondary monitors. Only this thread changes DPI.
                try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) {}
                window=CreateWindowEx(Layered|Transparent|NoActivate|ToolWindow|Topmost,"STATIC","",
                    0x88000000u,0,0,Size,Size,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero);
                if (window==IntPtr.Zero) return;
                dc=CreateCompatibleDC(IntPtr.Zero);
                if (dc==IntPtr.Zero || !Paint(x+26,y+20,0,0)) return;
                ShowWindow(window,4); // SW_SHOWNOACTIVATE
                var clock=Stopwatch.StartNew();
                while (!done.IsSet) {
                    double t=Math.Min(1,clock.Elapsed.TotalMilliseconds/180);
                    double offset=Math.Pow(1-t,3);
                    if (!Paint(x+(int)Math.Round(26*offset),y+(int)Math.Round(20*offset),Math.Min(1,t*1.7),0)) return;
                    if (t>=1) break;
                    Thread.Sleep(14);
                }
                arrived.Set();
                if (!done.Wait(1600) || !Applied) return;
                clock.Restart();
                while (clock.ElapsedMilliseconds<240) {
                    double t=Math.Min(1,clock.Elapsed.TotalMilliseconds/240);
                    float pulse=click?(float)Math.Sin(Math.PI*Math.Min(1,t*1.6)):0;
                    if (!Paint(x,y,Math.Min(1,(1-t)*1.45),pulse)) return;
                    Thread.Sleep(14);
                }
            } catch (Exception) {
                // An unavailable compositor must never cancel or replay an action.
            } finally {
                if (window!=IntPtr.Zero) DestroyWindow(window);
                if (dc!=IntPtr.Zero) DeleteDC(dc);
                arrived.Set();
            }
        }

        public void Dispose()
        {
            done.Set();
            if (worker.Join(600)) { arrived.Dispose(); done.Dispose(); }
        }
    }

    private static Target Validate(Target win,Item item,string action)
    {
        var el=item.Element;
        var current=Bind(win.Frame);
        if (current==null || current.Id!=win.Id || current.Title!=win.Title || !item.Actions.Contains(action) ||
            !el.Current.BoundingRectangle.IntersectsWith(AutomationElement.FromHandle(win.Frame).Current.BoundingRectangle))
            throw new InvalidOperationException("窗口或控件已变化，请刷新后重试。");
        var fresh=Describe(current,el);
        if (fresh==null || item.Id!=fresh.Id) throw new InvalidOperationException("控件已改变，请重新查看并确认。");
        return current;
    }

    private static void Apply(Target win,Item item,string action,string text)
    {
        Validate(win,item,action);
        if (action=="set_text" && (text==null || text.Length>2000 || text.Contains("\0")))
            throw new InvalidOperationException("文字长度或格式无效。");
        var bounds=item.Element.Current.BoundingRectangle;
        using (var cue=new PointerCue(bounds,action=="click" || action=="toggle" || action=="select")) {
            // The user can still interact while the pointer moves.
            var current=Validate(win,item,action);
            if (bounds!=item.Element.Current.BoundingRectangle)
                throw new InvalidOperationException("控件位置已改变，请重新查看并确认。");
            Execute(current,item.Element,action,text);
            cue.Applied=true;
        }
    }

    private static void Execute(Target current,AutomationElement el,string action,string text)
    {
        switch (action) {
            case "highlight": Thread.Sleep(500); break;
            case "expand": ((ExpandCollapsePattern)el.GetCurrentPattern(ExpandCollapsePattern.Pattern)).Expand(); break;
            case "collapse": ((ExpandCollapsePattern)el.GetCurrentPattern(ExpandCollapsePattern.Pattern)).Collapse(); break;
            case "click": ((InvokePattern)el.GetCurrentPattern(InvokePattern.Pattern)).Invoke(); break;
            case "toggle": ((TogglePattern)el.GetCurrentPattern(TogglePattern.Pattern)).Toggle(); break;
            case "select": ((SelectionItemPattern)el.GetCurrentPattern(SelectionItemPattern.Pattern)).Select(); break;
            case "scroll_up": case "scroll_down":
                ((ScrollPattern)el.GetCurrentPattern(ScrollPattern.Pattern)).Scroll(ScrollAmount.NoAmount,
                    action=="scroll_up"?ScrollAmount.LargeDecrement:ScrollAmount.LargeIncrement);
                break;
            case "set_text":
                var value=Pattern<ValuePattern>(el,ValuePattern.Pattern);
                if (value!=null && !value.Current.IsReadOnly) {value.SetValue(text);break;}
                var hwnd=Editor(current,el);
                IntPtr result;
                if (hwnd==IntPtr.Zero || SendMessageTimeout(hwnd,0x000C,IntPtr.Zero,text,0x22,1500,out result)==IntPtr.Zero ||
                    result==IntPtr.Zero) throw new InvalidOperationException("未能写入记事本，请检查窗口内容。");
                break;
            default: throw new InvalidOperationException("不支持此操作。");
        }
    }

    // Never capture the desktop or use it to repair a blank window. PrintWindow
    // asks the selected HWND to render into a memory DC. The unbounded privacy
    // check is independent of the limited, model-facing control list.
    private static Rectangle CaptureBounds(Target win)
    {
        var current=Bind(win.Frame);
        NativeRect box;
        uint affinity;
        if (current==null || current.Id!=win.Id || current.Title!=win.Title || !GetWindowRect(win.Frame,out box))
            throw new InvalidOperationException("窗口变化，已取消截取该窗口。");
        bool layered=(GetWindowLong(win.Frame,-20)&0x80000)!=0;
        if ((GetWindowDisplayAffinity(win.Frame,out affinity)?affinity!=0:layered) ||
            Secret.IsMatch(current.Title) || Terminal.IsMatch(current.Title))
            throw new InvalidOperationException("该窗口含敏感内容或受到保护，未生成截图。");
        int width=checked(box.Right-box.Left),height=checked(box.Bottom-box.Top);
        if (width<24 || height<24 || width>16384 || height>16384 || (long)width*height>33554432)
            throw new InvalidOperationException("无法安全截取当前窗口尺寸，请调整窗口大小后重试。");

        var root=AutomationElement.FromHandle(win.Content);
        if (root.Current.ProcessId!=win.Pid) throw new InvalidOperationException("所选窗口的进程已变化。");
        bool password=false;
        EnumChildWindows(win.Frame,(hwnd,unused)=>{
            if (ClassOf(hwnd).Equals("Edit",StringComparison.OrdinalIgnoreCase) && (GetWindowLong(hwnd,-16)&0x20)!=0)
                password=true;
            return !password;
        },IntPtr.Zero);
        if (password || root.FindFirst(TreeScope.Subtree,new PropertyCondition(AutomationElement.IsPasswordProperty,true))!=null)
            throw new InvalidOperationException("窗口含有密码框，不允许截取。");
        var kinds=new List<Condition> {
            new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Edit),
            new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Document)
        };
        if (win.App=="vscode")
            kinds.Add(new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Pane));
        foreach(AutomationElement field in root.FindAll(TreeScope.Subtree,new OrCondition(kinds.ToArray())))
            if (Protected(field.Current))
                throw new InvalidOperationException("窗口含有敏感输入框或终端，不允许截取。");
        return new Rectangle(box.Left,box.Top,width,height);
    }

    private static byte[] EncodeFrame(Bitmap frame)
    {
        // Some accelerated or protected windows acknowledge WM_PRINT but
        // return a blank surface. Such a response must not count as evidence.
        var first=frame.GetPixel(frame.Width/2,frame.Height/2);
        bool detail=false;
        for (int y=1;y<32 && !detail;y++)
            for (int x=1;x<48;x++) {
                var p=frame.GetPixel(x*frame.Width/48,y*frame.Height/32);
                if (Math.Abs(p.R-first.R)+Math.Abs(p.G-first.G)+Math.Abs(p.B-first.B)>16) {detail=true;break;}
            }
        if (!detail) throw new InvalidOperationException("窗口未提供可辨认的图像，已放弃截图。");
        var codec=ImageCodecInfo.GetImageEncoders().First(c=>c.FormatID==ImageFormat.Jpeg.Guid);
        foreach(long quality in new long[]{92,78,62}) {
            using(var stream=new MemoryStream())
            using(var options=new EncoderParameters(1)) {
                options.Param[0]=new EncoderParameter(System.Drawing.Imaging.Encoder.Quality,quality);
                frame.Save(stream,codec,options);
                if (stream.Length<=1800*1024) return stream.ToArray();
            }
        }
        throw new InvalidOperationException("窗口图像太大，请缩小窗口后重试。");
    }

    private static object Capture(Target win)
    {
        var bounds=CaptureBounds(win);
        var items=Snapshot(win);
        double scale=Math.Min(1.0,1920.0/Math.Max(bounds.Width,bounds.Height));
        int width=Math.Max(1,(int)Math.Round(bounds.Width*scale));
        int height=Math.Max(1,(int)Math.Round(bounds.Height*scale));
        using(var source=new Bitmap(bounds.Width,bounds.Height,PixelFormat.Format32bppRgb))
        using(var output=new Bitmap(width,height,PixelFormat.Format24bppRgb)) {
            using (var g=Graphics.FromImage(source)) {
                var dc=g.GetHdc();
                try {
                    if (!PrintWindow(win.Frame,dc,2))
                        throw new InvalidOperationException("无法获取所选窗口图像，已放弃截图。");
                } finally {g.ReleaseHdc(dc);}
            }
            if (CaptureBounds(win)!=bounds)
                throw new InvalidOperationException("截取期间窗口位置或大小有变化，已放弃截图。");
            using(var g=Graphics.FromImage(output)) {
                g.InterpolationMode=InterpolationMode.HighQualityBicubic;
                g.DrawImage(source,new Rectangle(0,0,width,height),0,0,bounds.Width,bounds.Height,GraphicsUnit.Pixel);
            }
            return new {window=win.Info,controls=items.Select(i=>i.Info).ToArray(),
                image="data:image/jpeg;base64,"+Convert.ToBase64String(EncodeFrame(output)),width=width,height=height};
        }
    }

    public static object Run(string action,string app,string window,string control,string text)
    {
        IntPtr previous=IntPtr.Zero;
        try {
            try {previous=SetThreadDpiAwarenessContext(new IntPtr(-4));} catch(EntryPointNotFoundException) {}
            return Dispatch(action,app,window,control,text);
        } finally {
            if (previous!=IntPtr.Zero) SetThreadDpiAwarenessContext(previous);
        }
    }

    private static object Dispatch(string action,string app,string window,string control,string text)
    {
        if (action=="windows") return new {windows=ListWindows().Select(w=>w.Info).ToArray()};
        if (action=="launch") return Launch(app);
        var target=ListWindows().SingleOrDefault(w=>w.Id==window);
        if (target==null) throw new InvalidOperationException("目标窗口已失效或不可操作，请重新选择可见的普通权限窗口。");
        if (action=="snapshot") return Capture(target);
        var items=Snapshot(target);
        if (action=="inspect") return new {window=target.Info,controls=items.Select(i=>i.Info).ToArray()};
        var match=items.Where(item=>item.Id==control).ToList();
        if (match.Count!=1) throw new InvalidOperationException("未找到唯一匹配的控件，请重新查看窗口。");
        Apply(target,match[0],action,text);
        return new {ok=true};
    }
}
