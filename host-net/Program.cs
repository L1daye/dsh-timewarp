// 时间回溯 · 救援 · 原生窗口：WinForms + WebView2，内嵌 Chromium，不弹浏览器。
// 发布方式是 .NET 自包含目录（PublishSingleFile=false，见 csproj），不是单文件/AOT。
using System;
using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;

namespace TimewarpRescue
{
    internal static class Program
    {
        private static Mutex _singleInstance;

        // 历史兼容：早期单文件自解压需要提前固定解压目录；现在目录发布下这段不生效，
        // 保留是为了旧包升级时不至于因为残留的 DOTNET_BUNDLE_EXTRACT_BASE_DIR 起不来。
        private static void EnsureExtractDir()
        {
            if (!string.IsNullOrEmpty(Environment.GetEnvironmentVariable("DOTNET_BUNDLE_EXTRACT_BASE_DIR")))
                return;
            var candidates = new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "TimewarpRescue", "extract"),
                Path.Combine(AppContext.BaseDirectory, ".extract"),
                Path.Combine(Path.GetTempPath(), "TimewarpRescue-extract"),
            };
            foreach (var dir in candidates)
            {
                try
                {
                    Directory.CreateDirectory(dir);
                    var probe = Path.Combine(dir, ".w");
                    File.WriteAllText(probe, "x");
                    File.Delete(probe);
                    Environment.SetEnvironmentVariable("DOTNET_BUNDLE_EXTRACT_BASE_DIR", dir);
                    return;
                }
                catch { }
            }
        }

        [STAThread]
        static void Main(string[] args)
        {
            bool createdNew;
            _singleInstance = new Mutex(true, "Local\\DSH-Timewarp-Rescue-7f3a", out createdNew);
            if (!createdNew) { ActivateExisting(); return; }
            EnsureExtractDir();
            ApplicationConfiguration.Initialize();

            string baseDir = AppContext.BaseDirectory;
            // 单文件自解压时，内嵌资源在解压目录；普通目录发布时就在 exe 旁边。
            string serverExe = ResolveServer(baseDir);

            Process server = null;
            string url = null;

            if (serverExe != null)
            {
                var script = ResolveScript(serverExe);
                // 用「系统可信 node.exe」跑脚本；找不到再退回包内 exe。
                string exeToRun = serverExe;
                if (script != null)
                {
                    var trustedNode = ResolveTrustedNode();
                    if (trustedNode != null) exeToRun = trustedNode;
                }

                // 干净启动：不弹 node 控制台窗口（CreateNoWindow），重定向 stdout 读带 token 的 URL。
                var psi = new ProcessStartInfo(exeToRun)
                {
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    WorkingDirectory = Path.GetDirectoryName(serverExe),
                };
                if (script != null) psi.ArgumentList.Add(script);
                psi.ArgumentList.Add("--no-open");
                server = Process.Start(psi);

                var sw = Stopwatch.StartNew();
                string line;
                while ((line = server.StandardOutput.ReadLine()) != null && sw.ElapsedMilliseconds < 30000)
                {
                    var m = Regex.Match(line ?? "", @"http://127\.0\.0\.1:\d+/\?t=[a-f0-9]+");
                    if (m.Success) { url = m.Value; break; }
                }
            }

            var form = new RescueForm(url, server);
            Application.Run(form);
            GC.KeepAlive(_singleInstance);
        }

        private static void ActivateExisting()
        {
            try
            {
                var hwnd = FindWindow(null, "DSH回档");
                if (hwnd != IntPtr.Zero)
                {
                    ShowWindow(hwnd, 9);
                    SetForegroundWindow(hwnd);
                }
            }
            catch { }
        }

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        private static string ResolveServer(string baseDir)
        {
            var direct = Path.Combine(baseDir, "server", "timewarp-rescue-server.exe");
            if (File.Exists(direct)) return direct;
            var flat = Path.Combine(baseDir, "timewarp-rescue-server.exe");
            if (File.Exists(flat)) return flat;
            return null;
        }

        // 方案 B：server exe 实为 node.exe，旁边有明文脚本 sea-server.cjs，需把脚本路径传给 node。
        static string ResolveScript(string serverExe)
        {
            var dir = Path.GetDirectoryName(serverExe);
            var s = Path.Combine(dir, "sea-server.cjs");
            return File.Exists(s) ? s : null;
        }

        // 找一个「系统可信路径」的 node.exe（Program Files 下能写 C 盘存档目录）。
        // 包内从可写盘复制来的 exe 在本机是低完整性，写不进 .dsh，所以优先用可信 node。
        static string ResolveTrustedNode()
        {
            var candidates = new[]
            {
                @"C:\Program Files\nodejs\node.exe",
                @"C:\Program Files (x86)\nodejs\node.exe",
                @"E:\Program Files\nodejs\node.exe",
                @"D:\Program Files\nodejs\node.exe",
            };
            foreach (var c in candidates) if (File.Exists(c)) return c;
            // PATH 里的 node
            var path = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (var d in path.Split(Path.PathSeparator))
            {
                try
                {
                    var n = Path.Combine(d.Trim(), "node.exe");
                    if (File.Exists(n)) return n;
                }
                catch { }
            }
            return null;
        }
    }
}
