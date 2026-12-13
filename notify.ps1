param([string]$AlertTitle, [string]$Detail, [int]$Desktop = 1, [int]$Sound = 1)
$ErrorActionPreference = 'Stop'
if ($Sound) { [System.Media.SystemSounds]::Exclamation.Play() }
if (!$Desktop) { Start-Sleep -Milliseconds 700; exit }
Add-Type -AssemblyName PresentationFramework
$window = New-Object Windows.Window
$window.Title = $AlertTitle
$window.WindowStyle = 'None'
$window.ResizeMode = 'NoResize'
$window.ShowActivated = $false
$window.ShowInTaskbar = $false
$window.Topmost = $true
$window.Width = 370
$window.SizeToContent = 'Height'
$window.Background = '#142322'
$panel = New-Object Windows.Controls.StackPanel
$panel.Margin = '22,18,22,20'
foreach ($value in @('FluxGuard', $AlertTitle, $Detail)) {
  $label = New-Object Windows.Controls.TextBlock
  $label.Text = $value
  $label.TextWrapping = 'Wrap'
  $label.Foreground = if ($value -eq 'FluxGuard') { '#55e6bb' } else { '#f0f6f4' }
  $label.FontSize = if ($value -eq $AlertTitle) { 20 } else { 14 }
  $label.Margin = '0,3,0,3'
  [void]$panel.Children.Add($label)
}
$window.Content = $panel
$window.Add_ContentRendered({
  $area = [Windows.SystemParameters]::WorkArea
  $window.Left = $area.Right - $window.ActualWidth - 18
  $window.Top = $area.Bottom - $window.ActualHeight - 18
})
$timer = New-Object Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromSeconds(9)
$timer.Add_Tick({ $timer.Stop(); $window.Close() })
$window.Add_MouseLeftButtonUp({ $window.Close() })
$timer.Start()
[void]$window.ShowDialog()
