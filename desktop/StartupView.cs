using System.Drawing.Drawing2D;

namespace GLMCode;

// Paint on the first native frame, before node, WebView2 or fonts from disk
// can be ready. The real window remains usable throughout initialization.
internal sealed class StartupView : Panel
{
    internal static readonly Color Sky = Color.FromArgb(238, 244, 249);
    private readonly Button minimize, maximize, close;
    private readonly Font captionFont = new("Segoe MDL2 Assets", 7.5f);

    internal StartupView(Action drag, Action<string> window)
    {
        DoubleBuffered = true;
        ResizeRedraw = true;
        BackColor = Sky;
        Dock = DockStyle.Fill;
        AccessibleName = "GLMCode 正在启动";
        minimize = CaptionButton("\uE921", "最小化", () => window("minimize"));
        maximize = CaptionButton("\uE922", "最大化", () => window("maximize"));
        close = CaptionButton("\uE8BB", "关闭", () => window("close"), true);
        Controls.AddRange([minimize, maximize, close]);
        MouseDown += (_, e) =>
        {
            if (e.Button != MouseButtons.Left || e.Y >= LogicalToDeviceUnits(36)) return;
            if (e.Clicks == 2) window("maximize");
            else drag();
        };
    }

    private Button CaptionButton(string glyph, string name, Action click, bool quit = false)
    {
        var button = new Button
        {
            Text = glyph, Font = captionFont, FlatStyle = FlatStyle.Flat,
            ForeColor = Color.FromArgb(32, 36, 40), BackColor = Color.Transparent,
            AccessibleName = name, TabStop = false, UseVisualStyleBackColor = false
        };
        button.FlatAppearance.BorderSize = 0;
        button.FlatAppearance.MouseOverBackColor = quit ? Color.FromArgb(196, 43, 28) : Color.FromArgb(15, 0, 0, 0);
        button.FlatAppearance.MouseDownBackColor = quit ? Color.FromArgb(178, 37, 24) : Color.FromArgb(24, 0, 0, 0);
        if (quit)
        {
            button.MouseEnter += (_, _) => button.ForeColor = Color.White;
            button.MouseLeave += (_, _) => button.ForeColor = Color.FromArgb(32, 36, 40);
        }
        button.Click += (_, _) => click();
        return button;
    }

    protected override void OnLayout(LayoutEventArgs e)
    {
        base.OnLayout(e);
        if (close == null) return;
        var w = LogicalToDeviceUnits(46);
        var h = LogicalToDeviceUnits(36);
        minimize.SetBounds(Width - w * 3, 0, w, h);
        maximize.SetBounds(Width - w * 2, 0, w, h);
        close.SetBounds(Width - w, 0, w, h);
        bool zoomed = FindForm()?.WindowState == FormWindowState.Maximized;
        maximize.Text = zoomed ? "\uE923" : "\uE922";
        maximize.AccessibleName = zoomed ? "还原" : "最大化";
    }

    protected override void OnPaintBackground(PaintEventArgs e)
    {
        if (Width <= 0 || Height <= 0) return;
        var g = e.Graphics;
        g.Clear(Sky);
        using var ellipse = new GraphicsPath();
        ellipse.AddEllipse(-Width * .08f, -Height * .14f, Width * 1.16f, Height * 1.85f);
        using var wash = new PathGradientBrush(ellipse)
        {
            CenterColor = Color.FromArgb(241, 243, 249), SurroundColors = [Sky]
        };
        g.FillRectangle(wash, ClientRectangle);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics;
        var state = g.Save();
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TranslateTransform(Width / 2f, Height / 2f);
        float scale = DeviceDpi / 96f * 44f / 52f;
        g.ScaleTransform(scale, scale);
        // A folded ribbon. Its outer loop forms the G, the two inner
        // folds share a stem and trace the angular L and M.
        using var ink = new Pen(Color.FromArgb(182, 186, 192), 3.9f)
        {
            LineJoin = LineJoin.Round, StartCap = LineCap.Round, EndCap = LineCap.Round
        };
        using var mark = new GraphicsPath();
        mark.AddLine(20, -12, 3, -22);
        mark.AddBezier(3, -22, 1, -23.2f, -1, -23.2f, -3, -22);
        mark.AddLine(-3, -22, -18, -13.3f);
        mark.AddBezier(-18, -13.3f, -20.2f, -12, -21, -10.5f, -21, -8);
        mark.AddLine(-21, -8, -21, 8);
        mark.AddBezier(-21, 8, -21, 10.5f, -20.2f, 12, -18, 13.3f);
        mark.AddLine(-18, 13.3f, -3, 22);
        mark.AddBezier(-3, 22, -1, 23.2f, 1, 23.2f, 3, 22);
        mark.AddLine(3, 22, 18, 13.3f);
        mark.AddBezier(18, 13.3f, 20.2f, 12, 21, 10.5f, 21, 8);
        mark.AddLines(new PointF[] {new(21,8), new(21,-.5f), new(10.5f,-6.6f),
            new(0,-.5f), new(-10.5f,-6.6f), new(-10.5f,6), new(0,12), new(10.5f,6)});
        mark.StartFigure();
        mark.AddLine(0, -.5f, 0, 12);
        g.DrawPath(ink, mark);
        g.Restore(state);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) captionFont.Dispose();
        base.Dispose(disposing);
    }
}
