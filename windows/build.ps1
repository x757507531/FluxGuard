param([string]$OutputPath)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$iconPath = Join-Path $root 'windows\FluxGuard.ico'

# Store several native resolutions in the ICO so the pulse stays legible in the tray.
$sizes = @(16, 20, 24, 32, 48, 64, 128, 256)
$images = foreach ($size in $sizes) {
    $bitmap = [Drawing.Bitmap]::new($size, $size)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    $shape = [Drawing.Drawing2D.GraphicsPath]::new()
    $brush = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#57eac3'))
    $pen = [Drawing.Pen]::new([Drawing.ColorTranslator]::FromHtml('#0b2824'), 3.5)
    $stream = [IO.MemoryStream]::new()
    try {
        $graphics.SmoothingMode = 'AntiAlias'
        $graphics.ScaleTransform($size / 40.0, $size / 40.0)
        $shape.AddArc(0, 0, 20, 20, 180, 90)
        $shape.AddArc(20, 0, 20, 20, 270, 90)
        $shape.AddArc(20, 20, 20, 20, 0, 90)
        $shape.AddArc(0, 20, 20, 20, 90, 90)
        $shape.CloseFigure()
        $graphics.FillPath($brush, $shape)
        $pen.StartCap = $pen.EndCap = 'Round'
        $pen.LineJoin = 'Round'
        $points = [Drawing.PointF[]]@(
            [Drawing.PointF]::new(6, 22), [Drawing.PointF]::new(13, 22),
            [Drawing.PointF]::new(18, 10), [Drawing.PointF]::new(23, 30),
            [Drawing.PointF]::new(27, 18), [Drawing.PointF]::new(34, 18)
        )
        $graphics.DrawLines($pen, $points)
        $bitmap.Save($stream, [Drawing.Imaging.ImageFormat]::Png)
        ,($stream.ToArray())
    } finally {
        $stream.Dispose()
        $pen.Dispose()
        $brush.Dispose()
        $shape.Dispose()
        $graphics.Dispose()
        $bitmap.Dispose()
    }
}
$writer = [IO.BinaryWriter]::new([IO.File]::Create($iconPath))
try {
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    for ($i = 0; $i -lt $sizes.Count; $i++) {
        $dimension = [byte]($sizes[$i] % 256)
        $writer.Write($dimension)
        $writer.Write($dimension)
        $writer.Write([uint16]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]32)
        $writer.Write([uint32]$images[$i].Length)
        $writer.Write([uint32]$offset)
        $offset += $images[$i].Length
    }
    foreach ($png in $images) { $writer.Write([byte[]]$png) }
} finally { $writer.Dispose() }

$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$cache = Join-Path $root '.fluxguard\build'
[void][IO.Directory]::CreateDirectory($cache)
if (!$OutputPath) { $OutputPath = Join-Path $root 'FluxGuard.exe' }
$OutputPath = [IO.Path]::GetFullPath($OutputPath)
$node = (Get-Command node.exe).Source
if ((& $node -p 'process.arch') -ne 'x64') { throw 'An x64 Node.js build is required.' }
$nodeVersion = & $node -p 'process.versions.node'
$webVersion = '1.0.4370.26'

function Get-BuildAsset([string]$Name, [string]$Url, [string]$Hash) {
    $file = Join-Path $cache $Name
    if (!(Test-Path -LiteralPath $file)) {
        Invoke-WebRequest -Uri $Url -OutFile "$file.partial" -TimeoutSec 120
        if ($Hash -and (Get-FileHash -LiteralPath "$file.partial").Hash -ne $Hash) { throw "Hash mismatch for $Name" }
        [IO.File]::Move("$file.partial",$file)
    }
    if ($Hash -and (Get-FileHash -LiteralPath $file).Hash -ne $Hash) { throw "Hash mismatch for $Name" }
    return $file
}

$nuget = Get-BuildAsset "webview2-$webVersion.zip" "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$webVersion/microsoft.web.webview2.$webVersion.nupkg" '1C0DACAC84B70109B3FD42F90C53A0BA942ABC3A87590D7A4E0CCD86E4A06CF4'
$license = Get-BuildAsset "node-$nodeVersion-LICENSE.txt" "https://raw.githubusercontent.com/nodejs/node/v$nodeVersion/LICENSE" ''
$sdk = [IO.Compression.ZipFile]::OpenRead($nuget)
$webFiles = [ordered]@{
    'Microsoft.Web.WebView2.Core.dll' = 'lib/net462/Microsoft.Web.WebView2.Core.dll'
    'Microsoft.Web.WebView2.WinForms.dll' = 'lib/net462/Microsoft.Web.WebView2.WinForms.dll'
    'WebView2Loader.dll' = 'runtimes/win-x64/native/WebView2Loader.dll'
    'WebView2-LICENSE.txt' = 'LICENSE.txt'
    'WebView2-NOTICE.txt' = 'NOTICE.txt'
}
$payload = [ordered]@{'node.exe'=$node; 'Node-LICENSE.txt'=$license}
try {
    foreach ($name in $webFiles.Keys) {
        $file = Join-Path $cache $name
        [IO.Compression.ZipFileExtensions]::ExtractToFile($sdk.GetEntry($webFiles[$name]), $file, $true)
        $payload[$name] = $file
    }
} finally { $sdk.Dispose() }

# Use an explicit allowlist so the distributable never includes usage, settings or test data.
foreach ($name in @('server.js','monitor.js','package.json','lib/clash.js','lib/discovery.js','lib/usage.js',
    'lib/rules.js','lib/notify.js','lib/store.js','public/index.html','public/app.js',
    'public/ui.js','public/charts.js','public/views.js','public/mark.svg','public/style.css')) {
    $payload[$name] = Join-Path $root $name
}
$manifest = Join-Path $cache 'payload.files'
$entries = foreach ($name in $payload.Keys) {
    $name + '|' + (Get-FileHash -LiteralPath $payload[$name] -Algorithm SHA256).Hash
}
$zipPath = Join-Path $cache 'payload.zip'
if (!(Test-Path -LiteralPath $zipPath) -or !(Test-Path -LiteralPath $manifest) -or
    (Compare-Object (Get-Content -LiteralPath $manifest) $entries)) {
    $zip = [IO.Compression.ZipArchive]::new([IO.File]::Create("$zipPath.partial"), [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($name in $payload.Keys) {
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $payload[$name], $name,
                [IO.Compression.CompressionLevel]::Optimal)
        }
    } finally { $zip.Dispose() }
    [IO.File]::Move("$zipPath.partial",$zipPath,$true)
    [IO.File]::WriteAllLines($manifest, $entries)
}
$compiled = Join-Path $cache 'FluxGuard.exe'
$options = @(
    '/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001',"/out:$compiled",
    "/win32icon:$iconPath", "/win32manifest:$PSScriptRoot\app.manifest",
    "/resource:$zipPath,payload.zip", "/resource:$manifest,payload.files",
    '/reference:System.Net.Http.dll','/reference:System.Drawing.dll','/reference:System.Windows.Forms.dll',
    '/reference:System.Web.Extensions.dll','/reference:System.IO.Compression.dll',
    "/reference:$cache\Microsoft.Web.WebView2.Core.dll","/reference:$cache\Microsoft.Web.WebView2.WinForms.dll",
    "$PSScriptRoot\Tray.cs","$PSScriptRoot\Bundle.cs","$PSScriptRoot\Panel.cs"
)
& $compiler @options
if ($LASTEXITCODE -ne 0) { throw 'FluxGuard compilation failed.' }
if ($OutputPath -ne $compiled) { [IO.File]::Copy($compiled,$OutputPath,$true) }
Get-Item -LiteralPath $OutputPath | Select-Object FullName,Length
