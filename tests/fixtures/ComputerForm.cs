    // In-process test form. No desktop window discovery, foreground requests,
    // pointer, clipboard or keyboard events are used.
    private class Widget : System.Windows.Forms.Form
    {
        [DllImport("user32", CharSet=CharSet.Unicode)]
        private static extern IntPtr CreateWindowEx(int flags,string name,string text,int style,
            int x,int y,int width,int height,IntPtr parent,IntPtr menu,IntPtr instance,IntPtr parameter);
        [DllImport("user32")] private static extern bool DestroyWindow(IntPtr hwnd);
        private IntPtr secret;
        public void RemovePrivateField()
        {
            if (!DestroyWindow(secret)) throw new Exception("Cannot remove test field");
            secret=IntPtr.Zero;
        }
        public void AddTree()
        {
            var tree=new System.Windows.Forms.TreeView{Bounds=new Rectangle(6,56,140,46)};
            tree.Nodes.Add("根目录").Nodes.Add("子目录");
            Controls.Add(tree);
            tree.BringToFront();
        }
        protected override bool ShowWithoutActivation { get { return true; } }
        public Widget() {
            ShowInTaskbar=false;
            Opacity=0.01;
            StartPosition=System.Windows.Forms.FormStartPosition.Manual;
            Bounds=new System.Drawing.Rectangle(2,2,200,140);
            Text="GLM controls test";
            var edit=CreateWindowEx(0,"Edit","",0x50000004,6,6,140,40,Handle,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero);
            secret=CreateWindowEx(0,"Edit","",0x50000020,6,56,140,28,Handle,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero);
            var search=CreateWindowEx(0,"Edit","查找",0x50000000,6,86,140,18,Handle,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero);
            if (edit==IntPtr.Zero || secret==IntPtr.Zero || search==IntPtr.Zero) throw new Exception("Test window unavailable");
        }
    }

    private static Target own;
    private static Target Bind(IntPtr frame) { return frame==own.Frame?own:null; }
    private static List<Target> ListWindows() {return new List<Target>{own};}
    private static object RunFixture()
    {
        var ready=new ManualResetEvent(false);
        Widget widget=null;
        var thread=new Thread(()=>{
            using(widget=new Widget()){
                own=new Target{Frame=widget.Handle,Content=widget.Handle,App="notepad",Title="test",Id="test",
                    Pid=Process.GetCurrentProcess().Id};
                widget.Shown+=(sender,e)=>ready.Set();
                System.Windows.Forms.Application.Run(widget);
            }
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.IsBackground=true;
        thread.Start();
        if(!ready.WaitOne(5000))throw new Exception("Test window timed out");
        try{
            var fields=Snapshot(own);
            if (TestImage) {
                var current=fields.Single(c=>c.Actions.Contains("highlight"));
                Run("highlight","",own.Id,current.Id,"");
                var check=Snapshot(own).Single(c=>c.Id==current.Id);
                bool blocked=false;
                try {Run("snapshot","",own.Id,"","");}
                catch(InvalidOperationException error) {blocked=error.Message.Contains("密码框");}
                widget.Invoke(new Action(widget.RemovePrivateField));
                var screenshot=Run("snapshot","",own.Id,"","");
                string image=(string)screenshot.GetType().GetProperty("image").GetValue(screenshot,null);
                var width=screenshot.GetType().GetProperty("width").GetValue(screenshot,null);
                var height=screenshot.GetType().GetProperty("height").GetValue(screenshot,null);
                own.App="explorer";
                widget.Invoke(new Action(widget.AddTree));
                var fold=Snapshot(own).Single(c=>c.Name=="根目录" && c.Actions.Contains("expand"));
                Run("expand","",own.Id,fold.Id,"");
                var unfold=Snapshot(own).Single(c=>c.Name=="根目录" && c.Actions.Contains("collapse"));
                bool blockedStale=false;
                try {Run("expand","",own.Id,fold.Id,"");} catch(InvalidOperationException){blockedStale=true;}
                Run("collapse","",own.Id,unfold.Id,"");
                bool collapsed=Snapshot(own).Any(c=>c.Name=="根目录" && c.Actions.Contains("expand"));
                bool blank=false;
                using(var bitmap=new Bitmap(128,128))
                    try {EncodeFrame(bitmap);}
                    catch(InvalidOperationException){blank=true;}
                return new {unchanged=check.Value==current.Value,blocked=blocked,image=image,width=width,height=height,
                    blockedStale=blockedStale,collapsed=collapsed,
                    blank=blank, explorer=AppForPath(Path.Combine(Windows,"explorer.exe")),
                    chrome=AppForPath(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                        @"Google\Chrome\Application\chrome.exe")),
                    custom=AppForPath(@"C:\Untrusted\chrome.exe"), shell=AppForPath(Path.Combine(Environment.SystemDirectory,"cmd.exe")),
                    allowed=AllowsButton("chrome","查找",ControlType.Button),denied=AllowsButton("chrome","关机",ControlType.Button)};
            }
            var first=fields.Single(c=>c.Actions.Contains("set_text"));
            bool native=Editor(own,first.Element)!=IntPtr.Zero;
            Run("set_text","",own.Id,first.Id,"一行测试 🐈");
            var second=Snapshot(own).Single(c=>c.Actions.Contains("set_text"));
            bool stale=false;
            try{Run("set_text","",own.Id,first.Id,"stale");}
            catch(InvalidOperationException){stale=true;}
            return new {text=second.Value,before=fields.Count,stale=stale,native=native};
        }finally{
            widget.BeginInvoke(new Action(widget.Close));
            thread.Join(2000);
        }
    }
    private static bool TestImage=false;
