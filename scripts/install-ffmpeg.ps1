$ErrorActionPreference = 'Stop'
$version = '9.1'
$archiveName = "ffmpeg-$version-full_build.7z"
$expectedHash = '1a86f2c8b51b4990ae9a0b0f8bd4f345f5c79389d293ac3fda128a58ec507b16'
$work = Join-Path ([IO.Path]::GetTempPath()) ("crave-ffmpeg-" + [Guid]::NewGuid())
New-Item -ItemType Directory -Path $work | Out-Null
try {
    $archive = Join-Path $work $archiveName
    curl.exe --fail --location --retry 3 --silent --show-error "https://github.com/GyanD/codexffmpeg/releases/download/$version/$archiveName" --output $archive
    if ($LASTEXITCODE -ne 0) { throw 'FFmpeg download failed.' }
    if ((Get-FileHash -Algorithm SHA256 -Path $archive).Hash -ine $expectedHash) {
        throw 'FFmpeg archive failed SHA-256 verification.'
    }
    7z x -y -bso0 "-o$work" $archive '-ir!ffmpeg.exe' '-ir!LICENSE'
    if ($LASTEXITCODE -ne 0) { throw 'Could not extract FFmpeg.' }

    $ffmpeg = Get-ChildItem -Path $work -Recurse -File -Filter 'ffmpeg.exe' | Select-Object -First 1
    if (!$ffmpeg) { throw 'FFmpeg executable is missing.' }
    $license = Join-Path $ffmpeg.Directory.Parent.FullName 'LICENSE'
    $decoders = & $ffmpeg.FullName -hide_banner -decoders
    if ($LASTEXITCODE -ne 0) { throw 'Could not run the FFmpeg binary.' }
    foreach ($decoder in 'h264', 'hevc', 'libdav1d', 'vp9', 'hap', 'prores', 'vvc') {
        if (($decoders -join "`n") -notmatch "(?m)^\s*V\S*\s+$decoder\s") {
            throw "FFmpeg decoder is missing: $decoder"
        }
    }
    $bin = Join-Path $PSScriptRoot '..\bin'
    New-Item -ItemType Directory -Force -Path $bin | Out-Null
    Copy-Item $ffmpeg.FullName (Join-Path $bin 'ffmpeg.exe')
    Copy-Item $license (Join-Path $bin 'ffmpeg.exe.LICENSE')
} finally {
    Remove-Item -LiteralPath $work -Recurse -Force
}
