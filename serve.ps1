# Production-equivalent static server for SRIIVERSEAI.
# Serves only approved public files. Prefer `node scripts/serve.mjs` when Node is available.
param(
  [string]$Root = (Get-Location).Path,
  [int]$Port = 5500
)

Add-Type -AssemblyName System.Web

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Host "SRIIVERSEAI running at  http://localhost:$Port" -ForegroundColor Cyan
Write-Host "Serving approved public files from: $Root" -ForegroundColor DarkGray
Write-Host "Press Ctrl+C to stop.`n"

$mime = @{
  '.html' = 'text/html; charset=utf-8'
  '.js'   = 'text/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.webmanifest' = 'application/manifest+json; charset=utf-8'
  '.svg'  = 'image/svg+xml'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.jpeg' = 'image/jpeg'
  '.webp' = 'image/webp'
  '.ico'  = 'image/x-icon'
  '.woff' = 'font/woff'
  '.woff2'= 'font/woff2'
  '.pdf'  = 'application/pdf'
  '.txt'  = 'text/plain; charset=utf-8'
  '.xml'  = 'application/xml; charset=utf-8'
}

$publicFiles = @(
  'index.html','404.html','robots.txt','sitemap.xml','manifest.webmanifest','favicon.ico','apple-touch-icon.png'
)
$publicAssets = @(
  'assets/og-sriiverseai.jpg',
  'assets/resume.pdf',
  'assets/workbench/desk.webp',
  'assets/workbench/workshop-0.webp',
  'assets/workbench/workshop-1.webp',
  'assets/workbench/workshop-2.webp',
  'assets/workbench/0.webp',
  'assets/workbench/1.webp',
  'assets/workbench/2.webp'
)
$publicPages = @(
  'projects/queryforgeai/index.html',
  'projects/placement-pro/index.html',
  'projects/reporadarai/index.html'
)

function Test-PublicPath([string]$rel) {
  if ([string]::IsNullOrWhiteSpace($rel)) { return $false }
  if ($rel.Contains('..') -or $rel.Contains('\0')) { return $false }
  foreach ($part in $rel.Split('/')) {
    if ($part.StartsWith('.')) { return $false }
  }
  if ($publicFiles -contains $rel) { return $true }
  if ($publicAssets -contains $rel) { return $true }
  if ($publicPages -contains $rel) { return $true }
  if ($rel.StartsWith('src/')) {
    $ext = [System.IO.Path]::GetExtension($rel).ToLower()
    return @('.js','.css','.json') -contains $ext
  }
  return $false
}

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $req = $ctx.Request.Url.LocalPath
    $req = [System.Uri]::UnescapeDataString($req)
    if ($req -eq '/' -or $req -eq '') { $req = '/index.html' }
    if ($req.EndsWith('/')) { $req = $req + 'index.html' }
    $rel = $req.TrimStart('/').Replace('\','/')
    $path = Join-Path $Root ($rel.Replace('/','\'))

    if ((Test-PublicPath $rel) -and (Test-Path $path -PathType Leaf)) {
      $ext = [System.IO.Path]::GetExtension($path).ToLower()
      $ct = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
      $bytes = [System.IO.File]::ReadAllBytes($path)
      $ctx.Response.ContentType = $ct
      $ctx.Response.ContentLength64 = $bytes.Length
      $ctx.Response.AddHeader('Cache-Control','no-cache')
      $ctx.Response.AddHeader('X-Content-Type-Options','nosniff')
      $ctx.Response.AddHeader('X-Frame-Options','DENY')
      $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
      $ctx.Response.Close()
      Write-Host "  200  $req" -ForegroundColor Green
    } else {
      $notFound = Join-Path $Root '404.html'
      $ctx.Response.StatusCode = 404
      if (Test-Path $notFound -PathType Leaf) {
        $bytes = [System.IO.File]::ReadAllBytes($notFound)
        $ctx.Response.ContentType = 'text/html; charset=utf-8'
      } else {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes("404 - Not Found")
        $ctx.Response.ContentType = 'text/plain; charset=utf-8'
      }
      $ctx.Response.ContentLength64 = $bytes.Length
      $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
      $ctx.Response.Close()
      Write-Host "  404  $req" -ForegroundColor Red
    }
  }
}
finally {
  if ($listener) { $listener.Stop() }
}
