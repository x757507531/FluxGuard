using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class PanelWindow : Form
{
    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr handle, int attribute, ref int value, int size);
    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr window, int mode);

    private readonly WebView2 web;
    private readonly string origin;
    private string destination;
    private bool ready;
    private static bool loaderConfigured;

    public PanelWindow(string origin)
    {
        this.origin = origin;
        Text = "FluxGuard · 代理流量监控";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = Color.FromArgb(10,14,21);
        StartPosition = FormStartPosition.CenterScreen;
        var area = Screen.FromPoint(Cursor.Position).WorkingArea;
        float scale;
        using (var graphics = Graphics.FromHwnd(IntPtr.Zero)) scale = graphics.DpiX / 96f;
        Size = new Size(Math.Min((int)(1370 * scale), area.Width - 36),
                        Math.Min((int)(960 * scale), area.Height - 36));
        MinimumSize = new Size(Math.Min(800, Width), Math.Min(560, Height));
        web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
        Controls.Add(web);
        Shown += InitializeBrowser;
    }

    private async void InitializeBrowser(object sender, EventArgs e)
    {
        int dark = 1;
        DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int));
        try
        {
            if (!loaderConfigured)
            {
                CoreWebView2Environment.SetLoaderDllFolderPath(Bundle.Runtime);
                loaderConfigured = true;
            }
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Bundle.Home, "WebView"));
            if (IsDisposed) return;
            await web.EnsureCoreWebView2Async(environment);
            if (IsDisposed) return;
            var core = web.CoreWebView2;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsWebMessageEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.NewWindowRequested += (s, args) => args.Handled = true;
            core.NavigationStarting += (s, args) =>
            {
                args.Cancel = !args.Uri.StartsWith(origin + "/", StringComparison.OrdinalIgnoreCase);
            };
            core.DocumentTitleChanged += (s, args) =>
            {
                if (!IsDisposed && core.DocumentTitle.StartsWith("FluxGuard")) Text = core.DocumentTitle;
            };
            ready = true;
            core.Navigate(destination);
        }
        catch (Exception error)
        {
            if (IsDisposed) return;
            MessageBox.Show(this, "窗口加载失败，请检查 Microsoft Edge WebView2 运行时。\n" + error.Message,
                "FluxGuard", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    public void OpenPage(string page)
    {
        destination = origin + page;
        if (!Visible) Show();
        // A startup shortcut can supply SW_HIDE for the first native ShowWindow call.
        if (!IsWindowVisible(Handle)) ShowWindow(Handle, 5);
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        if (ready && !String.Equals(web.CoreWebView2.Source, destination, StringComparison.Ordinal))
            web.CoreWebView2.Navigate(destination);
        Activate();
    }
}
