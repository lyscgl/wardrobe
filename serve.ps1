# 零依赖静态服务器：右键"使用 PowerShell 运行"或在终端执行 .\serve.ps1
# 访问地址：http://localhost:8765
$root = $PSScriptRoot
$mime = @{
  '.html' = 'text/html; charset=utf-8'
  '.js'   = 'text/javascript'
  '.mjs'  = 'text/javascript'
  '.css'  = 'text/css'
  '.json' = 'application/json'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.jpeg' = 'image/jpeg'
  '.svg'  = 'image/svg+xml'
  '.webp' = 'image/webp'
  '.ico'  = 'image/x-icon'
  '.glb'  = 'model/gltf-binary'
}
$H = [System.Net.HttpListener]::new()
$H.Prefixes.Add('http://localhost:8765/')
$H.Start()
Write-Host 'Static server started: http://localhost:8765  (Ctrl+C to stop)' -ForegroundColor Green
while ($H.IsListening) {
  $C = $null
  try {
    $C = $H.GetContext()
    $U = $C.Request.Url.AbsolutePath
    if ($U -eq '/') { $U = '/index.html' }
    $P = Join-Path $root ($U -replace '/', '\')
    if (Test-Path $P -PathType Leaf) {
      $E = $mime[[IO.Path]::GetExtension($P).ToLower()]
      if (-not $E) { $E = 'application/octet-stream' }
      $B = [IO.File]::ReadAllBytes($P)
      $C.Response.ContentType = $E
      $C.Response.AddHeader('Cache-Control', 'no-cache')
      $C.Response.ContentLength64 = $B.Length
      $C.Response.OutputStream.Write($B, 0, $B.Length)
      Write-Host ("200 " + $U)
    } else {
      $C.Response.StatusCode = 404
      Write-Host ("404 " + $U) -ForegroundColor Yellow
    }
    $C.Response.Close()
  } catch {
    Write-Host ("ERR " + $_.Exception.Message) -ForegroundColor Red
    try { if ($C) { $C.Response.Close() } } catch {}
  }
}
