// 救援主窗口：圆角无边框 + WebView2，标题栏自己画，颜色跟着面板的主题走。
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Web.WebView2.Core;

namespace TimewarpRescue
{
    internal sealed class RescueForm : Form
    {
        private static readonly Color PanelBg = ColorTranslator.FromHtml("#1f1a20");
        private static readonly Color LightBg = ColorTranslator.FromHtml("#f7efec");
        private static readonly Color PanelBorderDark = ColorTranslator.FromHtml("#3a2f2c");
        private static readonly Color PanelBorderLight = ColorTranslator.FromHtml("#e6ddd9");
        private readonly WebView2 _web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = PanelBg };
        private readonly Panel _host;
        private readonly string _url;
        private Process _server;
        private bool _dark = true;

        private const int WM_NCHITTEST = 0x84;
        private const int HTLEFT = 10, HTRIGHT = 11, HTTOP = 12, HTTOPLEFT = 13, HTTOPRIGHT = 14;
        private const int HTBOTTOM = 15, HTBOTTOMLEFT = 16, HTBOTTOMRIGHT = 17, HTCAPTION = 2;
        private const int Radius = 10;
        // DWM 圆角（Win11 22000+）：系统画的圆角有抗锯齿，Region 裁剪是硬边、会出锯齿。
        private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        private const int DWMWCP_DONOTROUND = 1;
        private const int DWMWCP_ROUND = 2;

        public RescueForm(string url, Process server)
        {
            _url = url;
            _server = server;
            Text = "DSH回档";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            Size = new Size(1280, 860);
            MinimumSize = new Size(900, 560);
            BackColor = PanelBg;
            DoubleBuffered = true;
            // 先把窗口藏起来，等 WebView2 画出第一帧内容再显示，彻底避开白/灰首帧
            Opacity = 0;
            ShowInTaskbar = true;

            var host = new Panel { Dock = DockStyle.Fill, Padding = new Padding(1) };
            host.BackColor = PanelBorderDark;
            host.Controls.Add(_web);
            _host = host;
            Controls.Add(host);

            Load += async (s, e) =>
            {
                ApplyRoundRegion();
                try
                {
                    // WebView2 默认把用户数据放 exe 旁（Program Files 只读）→ localStorage（主题配色）存不住。
                    // 显式指定到 %LOCALAPPDATA% 下可写目录，主题等设置才能持久。
                    var udf = System.IO.Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "DSH回档", "WebView2");
                    System.IO.Directory.CreateDirectory(udf);
                    var wvEnv = await CoreWebView2Environment.CreateAsync(null, udf, null);
                    await _web.EnsureCoreWebView2Async(wvEnv);
                    // WebView2 自身的默认背景色是白色，首帧会露白；设成面板底色
                    _web.DefaultBackgroundColor = PanelBg;
                    // 页面导航完成后再显示窗口，用户不会看到任何白/灰中间帧
                    _web.CoreWebView2.NavigationCompleted += async (ws, we) =>
                    {
                        // 再等一小段让 React 首帧绘制稳定，然后淡入
                        await System.Threading.Tasks.Task.Delay(120);
                        try { BeginInvoke((Action)(() => { Opacity = 1; })); } catch { }
                    };
                    var st = _web.CoreWebView2.Settings;
                    st.AreDevToolsEnabled = false;
                    st.AreDefaultContextMenusEnabled = false;
                    st.IsStatusBarEnabled = false;
                    st.IsZoomControlEnabled = false;
                    // 关掉 WebView2 的默认脚本对话框：JS 报错/alert 不再弹原生白框
                    st.AreDefaultScriptDialogsEnabled = false;
                    // 面板里切换配色时把窗口底色一并同步（消息由面板 postMessage 过来）
                    _web.CoreWebView2.WebMessageReceived += (ws, we) => OnPanelMessage(we);
                    if (_url != null)
                    {
                        _web.CoreWebView2.Navigate(_url);
                    }
                    else
                    {
                        _web.CoreWebView2.NavigateToString("<html><body style='background:#1f1a20;color:#ffb4a2;font:14px monospace;padding:40px'>找不到内嵌服务（server/timewarp-rescue-server.exe）。</body></html>");
                    }
                }
                catch (Exception ex)
                {
                    Opacity = 1;
                    MessageBox.Show("界面初始化失败：" + ex.Message, "DSH回档");
                }
            };

            // 兜底：无论导航是否回调，3 秒后一定显示窗口，避免永久不可见
            var revealTimer = new System.Windows.Forms.Timer { Interval = 3000 };
            revealTimer.Tick += (s2, e2) => { revealTimer.Stop(); if (Opacity < 1) Opacity = 1; };
            Load += (s2, e2) => revealTimer.Start();

            // 窗口拖动、边缘缩放
            MouseDown += (s, e) =>
            {
                if (e.Button == MouseButtons.Left && e.Y < 64)
                {
                    ReleaseCapture();
                    SendMessage(Handle, 0xA1, (IntPtr)HTCAPTION, IntPtr.Zero);
                }
            };

            FormClosed += (s, e) =>
            {
                try { if (_server != null && !_server.HasExited) _server.Kill(); } catch { }
                Application.Exit();
            };
        }

        private void OnPanelMessage(Microsoft.Web.WebView2.Core.CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                var msg = e.WebMessageAsJson;
                if (msg != null && msg.Contains("\"scheme\""))
                {
                    _dark = !msg.Contains("\"light\"");
                    var bg = _dark ? PanelBg : LightBg;
                    BackColor = bg;
                    // WebView2 的默认底色也必须跟着换：页面有透明区域时，这一层就是用户看到的「没切过来」的暗块。
                    _web.DefaultBackgroundColor = bg;
                    if (_host != null) _host.BackColor = _dark ? PanelBorderDark : PanelBorderLight;
                    Invalidate(true);
                }
                // 面板右上角的窗口按钮：{"type":"window","action":"minimize|maximize|close|drag"}
                if (msg != null && msg.Contains("\"window\""))
                {
                    if (msg.Contains("minimize")) WindowState = FormWindowState.Minimized;
                    else if (msg.Contains("maximize")) ToggleZoom();
                    else if (msg.Contains("close")) Close();
                    else if (msg.Contains("drag")) StartWindowDrag();
                }
            }
            catch { }
        }

        // 最大化/还原：直接切 WindowState，交给系统 DWM 自带的窗口缩放动画（Win10/11 平滑）。
        // 不再手改 Opacity —— 之前那版「半透明淡入」在过渡时会整体闪一下，观感更差。
        private void ToggleZoom()
        {
            if (WindowState == FormWindowState.Maximized)
                WindowState = FormWindowState.Normal;
            else
                WindowState = FormWindowState.Maximized;
            ApplyRoundRegion();
        }

        // 拖窗：WebView2 是铺满的子 HWND，父窗口收不到标题栏的 MouseDown/NCHITTEST，
        // 所以由网页在标题栏按下时 postMessage "drag" 回来，这里模拟按住标题栏拖动。
        private void StartWindowDrag()
        {
            if (WindowState == FormWindowState.Maximized) return; // 最大化时拖动不还原，避免跳变
            ReleaseCapture();
            SendMessage(Handle, 0xA1 /*WM_NCLBUTTONDOWN*/, (IntPtr)HTCAPTION, IntPtr.Zero);
        }

        private void ApplyRoundRegion()
        {
            // 优先让 DWM 画圆角：系统实现带抗锯齿，Region 裁剪是像素硬边（用户看到的锯齿就是它）。
            // 最大化时要求不圆角；Win10 不支持该属性时回落到 Region。
            try
            {
                // DWMWA_WINDOW_CORNER_PREFERENCE 只在 Win11 (build 22000+) 有效；
                // Win10 调它只会返回 E_INVALIDARG，所以先判版本，避免白跑一次。
                if (Handle != IntPtr.Zero && Environment.OSVersion.Version.Build >= 22000)
                {
                    int pref = WindowState == FormWindowState.Maximized ? DWMWCP_DONOTROUND : DWMWCP_ROUND;
                    int hr = DwmSetWindowAttribute(Handle, DWMWA_WINDOW_CORNER_PREFERENCE, ref pref, sizeof(int));
                    if (hr == 0)
                    {
                        if (Region != null) { Region = null; }
                        return;
                    }
                }
            }
            catch { }
            if (WindowState == FormWindowState.Maximized)
            {
                if (Region != null) { Region = null; }
                return;
            }
            using (var path = new GraphicsPath())
            {
                var r = Radius;
                var w = Width; var h = Height;
                if (w <= r * 2 || h <= r * 2) { if (Region != null) Region = null; return; }
                path.AddArc(0, 0, r, r, 180, 90);
                path.AddArc(w - r, 0, r, r, 270, 90);
                path.AddArc(w - r, h - r, r, r, 0, 90);
                path.AddArc(0, h - r, r, r, 90, 90);
                path.CloseAllFigures();
                Region = new Region(path);
            }
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (IsHandleCreated) ApplyRoundRegion();
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_NCHITTEST)
            {
                base.WndProc(ref m);
                var pos = PointToClient(new Point(m.LParam.ToInt32() & 0xffff, (m.LParam.ToInt32() >> 16) & 0xffff));
                var b = ClientSize;
                var edge = 8;
                bool left = pos.X <= edge, right = pos.X >= b.Width - edge;
                bool top = pos.Y <= edge, bot = pos.Y >= b.Height - edge;
                // 标题栏区（顶部 56px，不在边缘）可拖动整个窗口——webview 铺满时 MouseDown 收不到，只能靠 NCHITTEST
                if (pos.Y > edge && pos.Y <= 56 && !left && !right && !top && !bot) { m.Result = (IntPtr)HTCAPTION; return; }
                if (top && left) m.Result = (IntPtr)HTTOPLEFT;
                else if (top && right) m.Result = (IntPtr)HTTOPRIGHT;
                else if (bot && left) m.Result = (IntPtr)HTBOTTOMLEFT;
                else if (bot && right) m.Result = (IntPtr)HTBOTTOMRIGHT;
                else if (left) m.Result = (IntPtr)HTLEFT;
                else if (right) m.Result = (IntPtr)HTRIGHT;
                else if (top) m.Result = (IntPtr)HTTOP;
                else if (bot) m.Result = (IntPtr)HTBOTTOM;
                else return;
                return;
            }
            base.WndProc(ref m);
        }

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        [DllImport("user32.dll")]
        private static extern bool ReleaseCapture();
        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
    }
}