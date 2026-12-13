using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Media;
using System.Net.Http;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        bool open = Array.IndexOf(args, "--background") < 0;
        bool first;
        using (var mutex = new Mutex(true, @"Local\FluxGuard.Tray.v1", out first))
        using (var openRequest = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\FluxGuard.Open.v1"))
        {
            if (!first)
            {
                if (open) openRequest.Set();
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try
            {
                Bundle.Prepare();
                using (var tray = new FluxTray(openRequest, open))
                    Application.Run(tray);
            }
            catch (Exception error)
            {
                MessageBox.Show("启动失败。\n" + error.Message, "FluxGuard", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            finally { mutex.ReleaseMutex(); }
        }
    }
}

// Own the shell icon so Windows can deliver notifications without a separate
// topmost window. NIIF_NOSOUND lets the user control sound independently.
internal sealed class TrayIcon : NativeWindow, IDisposable
{
    private const uint NIM_ADD = 0, NIM_MODIFY = 1, NIM_DELETE = 2;
    private const uint NIF_MESSAGE = 1, NIF_ICON = 2, NIF_TIP = 4, NIF_INFO = 16;
    private const uint NIIF_WARNING = 2, NIIF_NOSOUND = 16;
    private const int IconMessage = 0x8001;
    private const int LeftButtonUp = 0x202, RightButtonUp = 0x205, BalloonClick = 0x405;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct IconData
    {
        public int Size;
        public IntPtr Owner;
        public uint Id, Flags, Callback;
        public IntPtr Image;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Tip;
        public uint State, StateMask;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string Info;
        public uint Timeout;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Title;
        public uint InfoFlags;
        public Guid Guid;
        public IntPtr BalloonIcon;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern bool Shell_NotifyIcon(uint command, ref IconData data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int RegisterWindowMessage(string name);
    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr window);

    private readonly int taskbarCreated = RegisterWindowMessage("TaskbarCreated");
    private readonly Icon image = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
    private readonly ContextMenuStrip menu;
    private readonly Action<string> open;
    private IconData data;

    public TrayIcon(ContextMenuStrip menu, Action<string> open)
    {
        this.menu = menu;
        this.open = open;
        CreateHandle(new CreateParams { Caption = "FluxGuard" });
        data.Size = Marshal.SizeOf(typeof(IconData));
        data.Owner = Handle;
        data.Id = 1;
        data.Callback = IconMessage;
        data.Image = image.Handle;
        data.Tip = "FluxGuard · 代理流量监控";
        AddIcon();
    }

    private void AddIcon()
    {
        data.Flags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
        Shell_NotifyIcon(NIM_ADD, ref data);
    }

    public string Text
    {
        set
        {
            if (data.Tip == value) return;
            data.Tip = value;
            data.Flags = NIF_TIP;
            if (!Shell_NotifyIcon(NIM_MODIFY, ref data)) AddIcon();
        }
    }

    public bool Notify(string title, string message)
    {
        var notice = data;
        notice.Flags = NIF_INFO;
        notice.Title = title;
        notice.Info = message;
        notice.InfoFlags = NIIF_WARNING | NIIF_NOSOUND;
        if (Shell_NotifyIcon(NIM_MODIFY, ref notice)) return true;
        AddIcon();
        return Shell_NotifyIcon(NIM_MODIFY, ref notice);
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == taskbarCreated) AddIcon();
        if (m.Msg == IconMessage)
        {
            switch (m.LParam.ToInt32())
            {
                case LeftButtonUp: open("/"); break;
                case BalloonClick: open("/#alerts"); break;
                case RightButtonUp:
                    SetForegroundWindow(Handle);
                    menu.Show(Cursor.Position);
                    break;
            }
        }
        base.WndProc(ref m);
    }

    public void Dispose()
    {
        Shell_NotifyIcon(NIM_DELETE, ref data);
        DestroyHandle();
        image.Dispose();
    }
}

internal sealed class FluxTray : ApplicationContext
{
    private sealed class ServiceStatus
    {
        public string product { get; set; }
        public bool online { get; set; }
        public bool muted { get; set; }
        public bool enabled { get; set; }
        public double down { get; set; }
        public double up { get; set; }
    }

    private readonly JavaScriptSerializer json = new JavaScriptSerializer();
    private readonly ToolStripMenuItem quiet = new ToolStripMenuItem("提醒静音 15 分钟");
    private bool muted;
    private readonly EventWaitHandle openRequest;
    private readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    private readonly TrayIcon icon;
    private readonly ConcurrentQueue<string[]> notifications = new ConcurrentQueue<string[]>();
    private readonly ContextMenuStrip menu = new ContextMenuStrip();
    private readonly ToolStripMenuItem status = new ToolStripMenuItem("正在连接监控服务…");
    private readonly ToolStripMenuItem exit = new ToolStripMenuItem("退出托盘图标");
    private readonly HttpClient client = new HttpClient(new HttpClientHandler { UseProxy = false });
    private readonly string panelUrl;
    private Process child;
    private PanelWindow panel;
    private DateTime nextCheck;
    private DateTime nextStart;
    private DateTime pendingSince;
    private string pendingPage;
    private bool checking;
    private bool closing;

    public FluxTray(EventWaitHandle openRequest, bool open)
    {
        this.openRequest = openRequest;
        int port;
        if (!int.TryParse(Environment.GetEnvironmentVariable("FLUXGUARD_PORT"), out port)
            || port < 1 || port > 65535) port = 17891;
        panelUrl = "http://127.0.0.1:" + port;
        client.Timeout = TimeSpan.FromSeconds(2);
        status.Enabled = false;
        quiet.Enabled = false;
        quiet.Click += ToggleQuiet;
        menu.Items.Add(status);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("打开监控面板", null, (s, e) => RequestPage("/"));
        menu.Items.Add("实时连接", null, (s, e) => RequestPage("/#connections"));
        menu.Items.Add("用量分析", null, (s, e) => RequestPage("/#usage"));
        menu.Items.Add("查看提醒记录", null, (s, e) => RequestPage("/#alerts"));
        menu.Items.Add(quiet);
        menu.Items.Add("打开数据文件夹", null, (s, e) =>
        {
            var folder = Directory.CreateDirectory(Path.Combine(Bundle.Home, "data"));
            Process.Start(new ProcessStartInfo(folder.FullName) { UseShellExecute = true });
        });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(exit);
        exit.Click += (s, e) => ExitThread();
        icon = new TrayIcon(menu, RequestPage);
        if (open) RequestPage("/");
        timer.Interval = 500;
        timer.Tick += Tick;
        timer.Start();
    }

    private static string Rate(double bytes)
    {
        if (bytes >= 1048576) return (bytes / 1048576).ToString("0.00") + " MB/s";
        return (bytes / 1024).ToString("0.0") + " KB/s";
    }

    private async void ToggleQuiet(object sender, EventArgs e)
    {
        quiet.Enabled = false;
        try
        {
            using (var request = new HttpRequestMessage(HttpMethod.Post, panelUrl + "/api/snooze"))
            {
                request.Headers.Add("Origin", panelUrl);
                request.Content = new StringContent(muted ? "{\"minutes\":0}" : "{\"minutes\":15}");
                request.Content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/json");
                using (var response = await client.SendAsync(request)) response.EnsureSuccessStatusCode();
            }
        }
        catch (Exception)
        {
            if (!closing) icon.Notify("提醒设置未保存", "请确认监控服务在线后重试。");
        }
        finally { nextCheck = DateTime.MinValue; }
    }

    private void RequestPage(string page)
    {
        pendingPage = page;
        pendingSince = DateTime.UtcNow;
        nextCheck = DateTime.MinValue;
    }

    private async void Tick(object sender, EventArgs e)
    {
        string[] notice;
        while (notifications.TryDequeue(out notice))
        {
            if (notice[2] == "1") SystemSounds.Exclamation.Play();
            if (notice[1] == "1" && !icon.Notify(notice[3], notice[4]))
                status.Text = "系统通知发送失败，请查看提醒记录";
        }
        if (openRequest.WaitOne(0)) RequestPage("/");
        if (checking || DateTime.UtcNow < nextCheck) return;
        checking = true;
        try
        {
            if (child != null && child.HasExited)
            {
                child.Dispose();
                child = null;
            }
            var health = json.Deserialize<ServiceStatus>(await client.GetStringAsync(panelUrl + "/api/tray"));
            if (closing) return;
            if (health == null || health.product != "FluxGuard")
                throw new InvalidOperationException("面板端口已被其他服务占用。");
            muted = health.muted;
            quiet.Text = muted ? "恢复提醒" : "提醒静音 15 分钟";
            quiet.Enabled = health.enabled;
            status.Text = health.online ? "↓ " + Rate(health.down) + "   ↑ " + Rate(health.up) : "正在识别本机代理";
            string state = !health.enabled ? "提醒关闭" : muted ? "已静音" : "代理流量";
            icon.Text = "FluxGuard · " + state + "\n" + status.Text;
            exit.Text = child == null ? "退出托盘（独立服务继续运行）" : "退出监控";
            nextCheck = DateTime.UtcNow.AddSeconds(5);
            if (pendingPage != null)
            {
                string page = pendingPage;
                pendingPage = null;
                if (panel == null || panel.IsDisposed) panel = new PanelWindow(panelUrl);
                panel.OpenPage(page);
            }
        }
        catch (Exception ex)
        {
            if (closing) return;
            string reason = ex.GetBaseException().Message;
            var socketError = ex.GetBaseException() as SocketException;
            bool unavailable = ex is TaskCanceledException ||
                (socketError != null && socketError.SocketErrorCode == SocketError.ConnectionRefused);
            if (unavailable && child == null && DateTime.UtcNow >= nextStart)
            {
                nextStart = DateTime.UtcNow.AddSeconds(10);
                try { StartMonitor(); }
                catch (Exception startError) { reason = startError.Message; }
            }
            status.Text = "等待监控服务连接";
            quiet.Enabled = false;
            icon.Text = "FluxGuard · 等待监控服务";
            nextCheck = DateTime.UtcNow.AddSeconds(1);
            if (pendingPage != null && DateTime.UtcNow - pendingSince > TimeSpan.FromSeconds(8))
            {
                pendingPage = null;
                icon.Notify("无法打开流量监控面板", reason);
            }
        }
        finally { checking = false; }
    }

    private void StartMonitor()
    {
        var start = new ProcessStartInfo(Path.Combine(Bundle.Runtime, "node.exe"), "server.js --tray")
        {
            WorkingDirectory = Bundle.Runtime,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            StandardOutputEncoding = Encoding.UTF8
        };
        start.EnvironmentVariables["FLUXGUARD_DATA_DIR"] = Path.Combine(Bundle.Home, "data");
        start.EnvironmentVariables.Remove("NODE_OPTIONS");
        start.EnvironmentVariables.Remove("NODE_PATH");
        start.EnvironmentVariables.Remove("NODE_USE_ENV_PROXY");
        child = Process.Start(start);
        child.OutputDataReceived += (sender, args) =>
        {
            if (args.Data == null || !args.Data.StartsWith("alert\t", StringComparison.Ordinal)) return;
            string[] fields = args.Data.Split('\t');
            if (fields.Length == 5) notifications.Enqueue(fields);
        };
        child.BeginOutputReadLine();
        exit.Text = "退出监控";
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !closing)
        {
            closing = true;
            timer.Dispose();
            if (panel != null) panel.Dispose();
            icon.Dispose();
            menu.Dispose();
            client.Dispose();
            if (child != null)
            {
                if (!child.HasExited)
                {
                    child.StandardInput.Close();
                    child.WaitForExit(2500);
                }
                child.Dispose();
            }
        }
        base.Dispose(disposing);
    }
}
