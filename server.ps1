param(
  [int]$Port = 8080,
  [switch]$NoOpen
)

$ErrorActionPreference = "Stop"
$RootDir = (Resolve-Path $PSScriptRoot).Path

$MimeTypes = @{
  ".html" = "text/html; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".js"   = "application/javascript; charset=utf-8"
  ".mjs"  = "application/javascript; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".svg"  = "image/svg+xml"
  ".png"  = "image/png"
  ".jpg"  = "image/jpeg"
  ".ico"  = "image/x-icon"
  ".bin"  = "application/octet-stream"
  ".md"   = "text/markdown; charset=utf-8"
  ".txt"  = "text/plain; charset=utf-8"
}

$Listener = $null
$SelectedPort = $Port

for ($p = $Port; $p -lt ($Port + 20); $p++) {
  try {
    $candidate = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $p)
    $candidate.Start()
    $Listener = $candidate
    $SelectedPort = $p
    break
  } catch {
    if ($candidate) {
      try { $candidate.Stop() } catch {}
    }
  }
}

if (-not $Listener) {
  Write-Error "Nao foi possivel iniciar o servidor nas portas $Port..$($Port + 19)."
  exit 1
}

$Url = "http://localhost:$SelectedPort/"
Write-Host ""
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  LILYGO T-Embed Firmware Flasher (Web Serial)" -ForegroundColor Cyan
Write-Host "  URL: $Url" -ForegroundColor Green
Write-Host "  Abra no Google Chrome ou Microsoft Edge." -ForegroundColor Gray
Write-Host "  Pressione Ctrl+C para encerrar o servidor." -ForegroundColor Gray
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host ""

if (-not $NoOpen) {
  try { Start-Process $Url } catch {}
}

function Send-HttpResponse {
  param(
    [System.IO.Stream]$Stream,
    [int]$StatusCode,
    [string]$StatusText,
    [string]$ContentType,
    [byte[]]$Body,
    [bool]$HeadOnly = $false
  )
  $headerStr = "HTTP/1.1 $StatusCode $StatusText`r`n" +
               "Content-Type: $ContentType`r`n" +
               "Content-Length: $($Body.Length)`r`n" +
               "Cache-Control: no-cache`r`n" +
               "Connection: close`r`n`r`n"
  $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($headerStr)
  $Stream.Write($headerBytes, 0, $headerBytes.Length)
  if (-not $HeadOnly -and $Body.Length -gt 0) {
    $Stream.Write($Body, 0, $Body.Length)
  }
  $Stream.Flush()
}

try {
  while ($true) {
    $client = $Listener.AcceptTcpClient()
    try {
      $client.ReceiveTimeout = 5000
      $client.SendTimeout = 10000
      $stream = $client.GetStream()
      $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 1024, $true)
      $requestLine = $reader.ReadLine()
      if ([string]::IsNullOrWhiteSpace($requestLine)) { continue }

      # Drain remaining request headers
      while ($true) {
        $line = $reader.ReadLine()
        if ([string]::IsNullOrEmpty($line)) { break }
      }

      $parts = $requestLine.Split(" ")
      if ($parts.Length -lt 2) { continue }
      $method = $parts[0].ToUpperInvariant()
      $rawTarget = $parts[1]
      $pathOnly = $rawTarget.Split("?")[0]
      $relPath = [System.Uri]::UnescapeDataString($pathOnly).TrimStart("/")
      if ([string]::IsNullOrWhiteSpace($relPath)) {
        $relPath = "index.html"
      }

      $fullPath = [System.IO.Path]::GetFullPath((Join-Path $RootDir $relPath))
      if (-not $fullPath.StartsWith($RootDir, [System.StringComparison]::OrdinalIgnoreCase)) {
        $body = [System.Text.Encoding]::UTF8.GetBytes("403 Forbidden")
        Send-HttpResponse -Stream $stream -StatusCode 403 -StatusText "Forbidden" -ContentType "text/plain; charset=utf-8" -Body $body -HeadOnly ($method -eq "HEAD")
        continue
      }

      if (Test-Path $fullPath -PathType Leaf) {
        $ext = [System.IO.Path]::GetExtension($fullPath).ToLowerInvariant()
        $mime = if ($MimeTypes.ContainsKey($ext)) { $MimeTypes[$ext] } else { "application/octet-stream" }
        $bytes = [System.IO.File]::ReadAllBytes($fullPath)
        Send-HttpResponse -Stream $stream -StatusCode 200 -StatusText "OK" -ContentType $mime -Body $bytes -HeadOnly ($method -eq "HEAD")
      } else {
        $body = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found: $relPath")
        Send-HttpResponse -Stream $stream -StatusCode 404 -StatusText "Not Found" -ContentType "text/plain; charset=utf-8" -Body $body -HeadOnly ($method -eq "HEAD")
      }
    } catch {
      # Ignore aborted client connections
    } finally {
      $client.Close()
    }
  }
} finally {
  $Listener.Stop()
}
