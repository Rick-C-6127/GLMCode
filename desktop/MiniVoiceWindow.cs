using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace GLMCode;

// All layout is in DIPs relative to the center of the three buttons.
// Only the monitor and relative coordinates are persisted, never speech.
internal sealed class MiniVoiceWindow : Form
{
    private const int Layered = 0x80000, NoActivate = 0x08000000, ToolWindow = 0x80;
    protected override CreateParams CreateParams
    {
        get { var p = base.CreateParams; p.ExStyle |= Layered | NoActivate | ToolWindow; return p; }
    }
    protected override bool ShowWithoutActivation => true;

    private readonly Action<string> action;
    private readonly string settingsPath;
    private sealed record Placement(string Monitor, double X, double Y);
    private readonly System.Windows.Forms.Timer timer = new();
    private readonly Font bold = new("Microsoft YaHei UI", 13, FontStyle.Bold, GraphicsUnit.Pixel);
    private readonly Font regular = new("Microsoft YaHei UI", 13, GraphicsUnit.Pixel);
    private readonly Font badge = new("Segoe UI", 9, FontStyle.Bold, GraphicsUnit.Pixel);
    private Point anchor, down;
    private RectangleF bar, bubble, menu;
    private float scale, dot, arrow = 1, opacity;
    private int hover = -1, pressed = -1, count;
    private bool dragging, options, dark, listening, expanded = true, transcript, showBubble;
    private long expiry, dismiss, tick;
    private string title = "", text = "";

    internal MiniVoiceWindow(string root, Action<string> action)
    {
        this.action = action;
        settingsPath = Path.Combine(root, "data", "mini-voice.json");
        AccessibleName = "GLMCode 语音控制条";
        AutoScaleMode = AutoScaleMode.None;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        timer.Tick += (_, _) => Animate();
        RestorePlacement();
    }

    internal void Render(bool listening, bool expanded, int count, string title, string text, int durationMs, bool dark)
    {
        if (IsDisposed) return;
        this.listening = listening;
        this.expanded = expanded;
        this.count = count;
        this.dark = dark;
        showBubble = !string.IsNullOrWhiteSpace(title) || !string.IsNullOrWhiteSpace(text);
        if (showBubble)
        {
            this.title = Line(title);
            this.text = Line(text);
            transcript = durationMs <= 0;
        }
        expiry = showBubble && durationMs > 0 ? Environment.TickCount64 + durationMs : 0;
        Animate();
    }

    private static string Line(string? s) => (s ?? "").ReplaceLineEndings(" ").Trim();
    private void Animate()
    {
        timer.Stop();
        long now = Environment.TickCount64;
        if (expiry != 0 && now >= expiry) { expiry = 0; showBubble = false; }
        if (dismiss != 0 && now >= dismiss) { dismiss = 0; options = false; }
        float step = timer.Interval == 16 ? Math.Clamp(now - tick, 1, 32) / 145f : .1f;
        tick = now;
        bool moving = false;
        void Blend(ref float value, bool enabled)
        {
            value = Math.Clamp(value + (enabled ? step : -step), 0, 1);
            moving |= value is > 0 and < 1;
        }
        Blend(ref dot, listening);
        Blend(ref arrow, expanded);
        Blend(ref opacity, showBubble);
        if (!showBubble && opacity == 0) title = text = "";
        PaintLayer();
        var due = Math.Min(expiry == 0 ? long.MaxValue : expiry, dismiss == 0 ? long.MaxValue : dismiss);
        if (!Visible || (!moving && due == long.MaxValue)) return;
        timer.Interval = moving ? 16 : (int)Math.Clamp(due - now, 1, int.MaxValue);
        timer.Start();
    }

    private void RestorePlacement()
    {
        try
        {
            var saved = JsonSerializer.Deserialize<Placement>(File.ReadAllText(settingsPath));
            if (saved is { X: >= 0 and <= 1, Y: >= 0 and <= 1 } &&
                Screen.AllScreens.FirstOrDefault(m => m.DeviceName == saved.Monitor) is Screen screen)
            {
                var r = screen.WorkingArea;
                Place(new Point(r.X + (int)Math.Round(saved.X * r.Width),
                    r.Y + (int)Math.Round(saved.Y * r.Height)), screen);
                return;
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
        ResetPosition(Screen.FromPoint(Cursor.Position));
    }

    private void SavePlacement()
    {
        var screen = Screen.FromPoint(anchor);
        var area = screen.WorkingArea;
        var pos = new Placement(screen.DeviceName, (anchor.X - area.Left) / (double)area.Width,
            (anchor.Y - area.Top) / (double)area.Height);
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(settingsPath)!);
            File.WriteAllText(settingsPath, JsonSerializer.Serialize(pos));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }

    private void ResetPosition(Screen screen)
    {
        var r = screen.WorkingArea;
        Place(new Point(r.Left + r.Width / 2, r.Bottom - (int)(42 * ScreenScale(screen))), screen);
    }

    private static float ScreenScale(Screen screen)
    {
        var r = screen.WorkingArea;
        var monitor = MonitorFromPoint(new Point(r.Left + r.Width / 2, r.Top + r.Height / 2), 2);
        float dpi = GetDpiForMonitor(monitor, 0, out var x, out _) == 0 && x > 0 ? x / 96f : 1f;
        return Math.Min(dpi, Math.Min(r.Width / 372f, r.Height / 320f));
    }

    private void Place(Point center, Screen screen)
    {
        var before = (scale, bar, menu, bubble);
        scale = ScreenScale(screen);
        int Px(int dips) => (int)Math.Round(dips * scale);
        var r = screen.WorkingArea;
        anchor = new Point(Math.Clamp(center.X, r.Left + Px(71), r.Right - Px(71)),
            Math.Clamp(center.Y, r.Top + Px(32), r.Bottom - Px(32)));
        // Keep the balloon on the display, even when the bar hugs a corner.
        bool above = anchor.Y >= r.Top + Px(119);
        int w = Px(372), h = Px(160);
        int x = Math.Clamp(anchor.X - w / 2, r.Left, r.Right - w);
        int y = Math.Clamp(anchor.Y - Px(above ? 119 : 36), r.Top, r.Bottom - h);
        float cx = (anchor.X - x) / scale, cy = (anchor.Y - y) / scale;
        bar = new RectangleF(cx - 60, cy - 20, 120, 40);
        bubble = new RectangleF(Math.Clamp(cx - 165, 20, 22), cy + (above ? -88 : 32), 330, 56);
        menu = new RectangleF(Math.Clamp(cx - 62, 10, 238), cy + (above ? -97 : 29), 124, 68);
        Bounds = new Rectangle(x, y, w, h);
        if (!dragging || before != (scale, bar, menu, bubble)) PaintLayer();
    }

    protected override void OnVisibleChanged(EventArgs e)
    {
        base.OnVisibleChanged(e);
        if (Visible) Animate();
        else
        {
            timer.Stop();
            options = dragging = showBubble = false;
            title = text = "";
            opacity = 0;
            pressed = hover = -1;
        }
    }

    protected override void OnDpiChanged(DpiChangedEventArgs e)
    {
        // Place already applies the destination monitor's scale to the bitmap.
        e.Cancel = true;
        base.OnDpiChanged(e);
    }

    private int Hit(Point p)
    {
        float x = p.X / scale, y = p.Y / scale;
        if (options && menu.Contains(x, y)) return y < menu.Top + 34 ? 3 : 4;
        if (!bar.Contains(x, y)) return -1;
        float dx = x - Math.Clamp(x, bar.Left + 20, bar.Right - 20), dy = y - bar.Top - 20;
        return dx * dx + dy * dy > 400 ? -1 : (int)((x - bar.Left) / 40);
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == 0x21) { m.Result = 3; return; } // WM_MOUSEACTIVATE / MA_NOACTIVATE
        if (m.Msg == 0x84 && scale > 0) // WM_NCHITTEST
        {
            var pos = PointToClient(new Point(unchecked((int)m.LParam)));
            m.Result = Hit(pos) < 0 ? -1 : 1;
            return;
        }
        base.WndProc(ref m);
        if (m.Msg is 0x7E or 0x1A && IsHandleCreated && !IsDisposed)
            Place(anchor, Screen.FromPoint(anchor));
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        if (e.Button == MouseButtons.Right)
        {
            options = !options;
            dismiss = 0;
            Animate();
            return;
        }
        if (e.Button != MouseButtons.Left || (pressed = Hit(e.Location)) < 0) return;
        if (pressed < 3) options = false;
        dismiss = 0;
        down = Cursor.Position;
        Capture = true;
        PaintLayer();
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        if (pressed is >= 0 and < 3 && Capture)
        {
            Point pt = Cursor.Position;
            var delta = new Size(pt.X - down.X, pt.Y - down.Y);
            if (!dragging && Math.Max(Math.Abs(delta.Width), Math.Abs(delta.Height)) < 4 * scale) return;
            dragging = true;
            Cursor = Cursors.SizeAll;
            down = pt;
            Place(anchor + delta, Screen.FromPoint(pt));
            return;
        }
        int next = Hit(e.Location);
        if (next == hover) return;
        hover = next;
        if (next >= 0) dismiss = 0;
        Cursor = Cursors.Hand;
        PaintLayer();
    }

    protected override void OnMouseLeave(EventArgs e)
    {
        if (pressed >= 0) return;
        hover = -1;
        if (options) dismiss = Environment.TickCount64 + 400;
        Animate();
    }

    protected override void OnMouseCaptureChanged(EventArgs e)
    {
        if (!Capture) { dragging = false; pressed = -1; }
        base.OnMouseCaptureChanged(e);
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left || pressed < 0) return;
        int pick = pressed == Hit(e.Location) ? pressed : -1;
        bool moved = dragging;
        pressed = -1;
        dragging = options = Capture = false;
        Cursor = Cursors.Hand;
        if (moved) { SavePlacement(); PaintLayer(); return; }
        if (pick == 3) { ResetPosition(Screen.FromPoint(anchor)); SavePlacement(); return; }
        PaintLayer();
        if (pick == 4) action("close");
        else if (pick >= 0) action(pick == 0 ? "edit" : pick == 1 ? "toggle" : "activity");
    }

    private static GraphicsPath Rounded(RectangleF r, float radius)
    {
        var shape = new GraphicsPath();
        float d = radius * 2;
        shape.AddArc(r.Left, r.Top, d, d, 180, 90);
        shape.AddArc(r.Right - d, r.Top, d, d, 270, 90);
        shape.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        shape.AddArc(r.Left, r.Bottom - d, d, d, 90, 90);
        shape.CloseFigure();
        return shape;
    }

    private Color Ink => dark ? Color.FromArgb(242, 243, 244) : Color.FromArgb(32, 36, 40);
    private Color Hover => dark ? Color.FromArgb(63, 64, 67) : Color.FromArgb(243, 243, 243);
    private static SolidBrush Tint(Color c, float alpha = 1) =>
        new(Color.FromArgb((int)(Math.Clamp(alpha, 0, 1) * 255), c));

    private void Card(Graphics g, RectangleF rect, float radius, float alpha = 1)
    {
        for (int spread = 17; spread > 0; --spread)
        {
            var r = RectangleF.Inflate(rect, spread, spread);
            r.Offset(0, 4);
            using var outline = Rounded(r, radius + spread);
            using var shade = Tint(Color.Black, alpha * (dark ? .044f : .017f) * (18 - spread) / 17);
            g.FillPath(shade, outline);
        }
        using var card = Rounded(rect, radius);
        using var fill = Tint(dark ? Color.FromArgb(45, 46, 48) : Color.White, alpha * .96f);
        g.FillPath(fill, card);
    }

    private void Caption(Graphics g, string value, Font font, SolidBrush brush, RectangleF box, bool tail = false)
    {
        using var fmt = new StringFormat(StringFormatFlags.NoWrap)
        { Trimming = StringTrimming.EllipsisCharacter, LineAlignment = StringAlignment.Center };
        float width = tail ? g.MeasureString(value, font).Width : 0;
        if (width > box.Width)
        {
            var state = g.Save();
            g.SetClip(box);
            fmt.Alignment = StringAlignment.Far;
            fmt.Trimming = StringTrimming.None;
            box.X = box.Right - width;
            box.Width = width;
            g.DrawString(value, font, brush, box, fmt);
            g.Restore(state);
        }
        else g.DrawString(value, font, brush, box, fmt);
    }

    private void Draw(Graphics g)
    {
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
        g.ScaleTransform(scale, scale);
        using var ink = Tint(Ink);
        using var highlight = Tint(Hover);
        if (options)
        {
            Card(g, menu, 14);
            for (int i = 0; i < 2; ++i)
            {
                var row = new RectangleF(menu.X + 5, menu.Y + 5 + i * 29, 114, 29);
                if (hover == i + 3) { using var bg = Rounded(row, 9); g.FillPath(highlight, bg); }
                row.X += 9;
                Caption(g, i == 0 ? "移回底部" : "关闭悬浮条", regular, ink, row);
            }
        }
        else if (opacity > 0)
        {
            var r = bubble;
            r.Offset(0, (1 - opacity) * (r.Y < bar.Y ? 6 : -6));
            Card(g, r, 28, opacity);
            using var heading = Tint(Ink, opacity);
            using var dim = Tint(dark ? Color.Silver : Color.FromArgb(101, 106, 112), opacity);
            Caption(g, title, bold, heading, new RectangleF(r.X + 15, r.Y + (text.Length == 0 ? 18 : 9), 300, 20));
            Caption(g, text, regular, dim, new RectangleF(r.X + 15, r.Y + (title.Length == 0 ? 18 : 26), 300, 20), transcript);
        }
        Card(g, bar, 20);
        g.TranslateTransform(bar.Left, bar.Top);
        for (int i = 0; i < 3; ++i)
            if (hover == i || (i == 1 && listening)) g.FillEllipse(highlight, i * 40 + 4, 4, 32, 32);
        using var line = new Pen(Ink, 1.55f) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round };
        using var edit = new GraphicsPath();
        edit.AddLine(18, 13, 16, 13);
        edit.AddArc(13, 13, 6, 6, 270, -90);
        edit.AddArc(13, 21, 6, 6, 180, -90);
        edit.AddArc(21, 21, 6, 6, 90, -90);
        edit.AddLine(27, 24, 27, 22);
        edit.StartFigure();
        edit.AddLines([new PointF(17.2f, 22.8f), new PointF(17.75f, 19.8f), new PointF(24.7f, 12.9f)]);
        edit.AddBezier(24.7f, 12.9f, 26.4f, 11.2f, 28.8f, 13.6f, 27.1f, 15.3f);
        edit.AddLine(27.1f, 15.3f, 20.2f, 22.25f);
        edit.CloseFigure();
        g.DrawPath(line, edit);
        using var wave = Tint(Ink, 1 - dot);
        using var black = Tint(Ink, dot);
        line.Brush = wave;
        int[] heights = [3, 11, 6, 3];
        for (int i = 0; i < heights.Length; ++i)
        {
            var x = 54.75f + i * 3.5f;
            g.DrawLine(line, x, 20 - heights[i] / 2f, x, 20 + heights[i] / 2f);
        }
        g.FillEllipse(black, 54.5f, 14.5f, 11, 11);
        using var chevron = Tint(Ink, arrow);
        line.Brush = chevron;
        g.DrawLines(line, [new Point(95, 22), new Point(100, 17), new Point(105, 22)]);
        if (arrow >= 1) return;
        using var bell = Tint(Ink, 1 - arrow);
        line.Brush = bell;
        using var shape = new GraphicsPath();
        shape.AddArc(94.3f, 12.3f, 11.4f, 11.4f, 180, 180);
        shape.AddBezier(105.7f, 18, 105.7f, 22, 109.5f, 24.8f, 105.5f, 24.8f);
        shape.AddLine(105.5f, 24.8f, 94.5f, 24.8f);
        shape.AddBezier(94.5f, 24.8f, 90.5f, 24.8f, 94.3f, 22, 94.3f, 18);
        g.DrawPath(line, shape);
        g.DrawArc(line, 97, 22, 6, 6, 40, 100);
        line.Width = 1;
        using var divider = Tint(Ink, .085f * (1 - arrow));
        line.Brush = divider;
        g.DrawLine(line, 40, 10, 40, 30);
        g.DrawLine(line, 80, 10, 80, 30);
        if (count <= 0) return;
        var chip = new RectangleF(count > 9 ? 97 : 101, 7, count > 99 ? 21 : count > 9 ? 17 : 12, 12);
        using var border = Rounded(chip, 6);
        using var blue = Tint(Color.FromArgb(0, 109, 230), 1 - arrow);
        using var white = Tint(Color.White, 1 - arrow);
        g.FillPath(blue, border);
        using var center = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
        g.DrawString(count > 99 ? "99+" : count.ToString(), badge, white, chip, center);
    }

    private void PaintLayer()
    {
        if (!Visible || !IsHandleCreated || IsDisposed || scale <= 0) return;
        using var bitmap = new Bitmap(Width, Height, PixelFormat.Format32bppPArgb);
        using (var g = Graphics.FromImage(bitmap)) Draw(g);
        var dc = CreateCompatibleDC(IntPtr.Zero);
        var surface = bitmap.GetHbitmap(Color.FromArgb(0));
        var old = SelectObject(dc, surface);
        try
        {
            var source = Point.Empty;
            var size = Size;
            var dest = Location;
            uint blend = 0x01ff0000; // AC_SRC_OVER, 255, AC_SRC_ALPHA
            UpdateLayeredWindow(Handle, IntPtr.Zero, ref dest, ref size, dc, ref source, 0, ref blend, 2);
        }
        finally { SelectObject(dc, old); DeleteObject(surface); DeleteDC(dc); }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) { timer.Dispose(); bold.Dispose(); regular.Dispose(); badge.Dispose(); }
        base.Dispose(disposing);
    }

    [DllImport("user32.dll")] private static extern IntPtr MonitorFromPoint(Point pt, uint flags);
    [DllImport("shcore.dll")] private static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint x, out uint y);
    [DllImport("gdi32.dll")] private static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] private static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] private static extern IntPtr SelectObject(IntPtr dc, IntPtr bitmap);
    [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr obj);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr screen, ref Point dest, ref Size size, IntPtr src,
        ref Point origin, uint key, ref uint blend, uint flags);
}
