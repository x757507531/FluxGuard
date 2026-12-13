using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;

[assembly: AssemblyTitle("FluxGuard")]
[assembly: AssemblyProduct("FluxGuard")]
[assembly: AssemblyDescription("代理流量监控与直播守护")]
[assembly: AssemblyVersion("2.2.0.0")]
[assembly: AssemblyFileVersion("2.2.0.0")]

internal static class Bundle
{
    internal static readonly string Home = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FluxGuard");
    internal static string Runtime { get; private set; }

    private static string Digest(Stream stream)
    {
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "");
    }

    public static void Prepare()
    {
        var assembly = Assembly.GetExecutingAssembly();
        using (var manifest = assembly.GetManifestResourceStream("payload.files"))
        using (var archive = new ZipArchive(assembly.GetManifestResourceStream("payload.zip"), ZipArchiveMode.Read))
        {
            // A build-specific directory keeps upgrades separate from the live service and user data.
            Runtime = Path.Combine(Home, "runtime", Digest(manifest).Substring(0, 20));
            manifest.Position = 0;
            using (var reader = new StreamReader(manifest, Encoding.UTF8))
            {
                string line;
                while ((line = reader.ReadLine()) != null)
                {
                    var fields = line.Split('|');
                    InstallFile(archive.GetEntry(fields[0]), fields[1]);
                }
            }
        }
        AppDomain.CurrentDomain.AssemblyResolve += ResolveWebView;
    }

    private static void InstallFile(ZipArchiveEntry entry, string expected)
    {
        string file = Path.GetFullPath(Path.Combine(Runtime, entry.FullName));
        if (!file.StartsWith(Runtime + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("程序包中的文件路径无效。");
        if (File.Exists(file))
        {
            using (var input = File.OpenRead(file))
                if (Digest(input) == expected) return;
        }
        Directory.CreateDirectory(Path.GetDirectoryName(file));
        string temp = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var input = entry.Open())
            using (var output = new FileStream(temp, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None))
            {
                input.CopyTo(output);
                output.Position = 0;
                if (Digest(output) != expected) throw new InvalidDataException("程序文件校验失败。");
            }
            if (File.Exists(file)) File.Replace(temp, file, null);
            else File.Move(temp, file);
        }
        finally
        {
            if (File.Exists(temp)) File.Delete(temp);
        }
    }

    private static Assembly ResolveWebView(object sender, ResolveEventArgs args)
    {
        string name = new AssemblyName(args.Name).Name;
        if (name != "Microsoft.Web.WebView2.Core" && name != "Microsoft.Web.WebView2.WinForms") return null;
        return Assembly.LoadFrom(Path.Combine(Runtime, name + ".dll"));
    }
}
