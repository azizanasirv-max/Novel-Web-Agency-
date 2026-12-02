$ErrorActionPreference = "Stop"
$Root = (Resolve-Path ".").Path
$Tauri = Join-Path (Join-Path $Root "OpenClipper") "src-tauri"
$Lib = Join-Path $Tauri "src/lib.rs"
$LibText = Get-Content $Lib -Raw
if ($LibText -notmatch '(?m)^pub mod video;') {
  if ($LibText -notmatch '(?m)^mod video;') { throw "Expected video module declaration was not found." }
  $LibText = [regex]::Replace($LibText, '(?m)^mod video;', 'pub mod video;', 1)
  Set-Content -Path $Lib -Value $LibText -NoNewline
}
$BinDir = Join-Path $Tauri "src/bin"
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
Copy-Item (Join-Path $Root ".github/scripts/openclipper_analyze.rs") (Join-Path $BinDir "openclipper-analyze.rs") -Force
$Cargo = Join-Path $Tauri "Cargo.toml"
$CargoText = Get-Content $Cargo -Raw
if ($CargoText -notmatch '(?m)^name\s*=\s*"openclipper-analyze"') {
  $nl = [Environment]::NewLine
  $addition = $nl + '[[bin]]' + $nl + 'name = "openclipper-analyze"' + $nl + 'path = "src/bin/openclipper-analyze.rs"' + $nl
  $CargoText = [regex]::Replace($CargoText, '(?m)(\[\[bin\]\]\s*\r?\nname\s*=\s*"open-clipper-mcp"\s*\r?\npath\s*=\s*"src/bin/open-clipper-mcp.rs"\s*)', ('$1' + $addition), 1)
  if ($CargoText -notmatch '(?m)^name\s*=\s*"openclipper-analyze"') { throw "Could not add analyzer binary to Cargo.toml." }
  Set-Content -Path $Cargo -Value $CargoText -NoNewline
}
$Build = Join-Path $Tauri "build.rs"
$BuildText = Get-Content $Build -Raw
$Old = 'println!("cargo:rustc-link-search=native=C:\\ffmpeg\\vcpkg\\installed\\x64-windows-static\\lib");'
$New = 'let ffmpeg_lib_dir = std::env::var("FFMPEG_DIR").map(std::path::PathBuf::from).unwrap_or_else(|_| std::path::PathBuf::from("C:/vcpkg/installed/x64-windows-static"));' + [Environment]::NewLine + '        println!("cargo:rustc-link-search=native={}", ffmpeg_lib_dir.join("lib").display());'
if ($BuildText.Contains($Old)) {
  $BuildText = $BuildText.Replace($Old, $New)
  Set-Content -Path $Build -Value $BuildText -NoNewline
} elseif ($BuildText -notmatch 'ffmpeg_lib_dir') { throw "Could not replace hardcoded FFmpeg library path." }
$Config = Join-Path $Tauri ".cargo/config.toml"
$ConfigText = Get-Content $Config -Raw
$ConfigText = [regex]::Replace($ConfigText, '(?ms)^\[target\.x86_64-pc-windows-msvc\].*?(?=^\[|\z)', '')
$ConfigText = [regex]::Replace($ConfigText, '(?m)^VCPKG_ROOT\s*=.*\r?\n', '')
$ConfigText = [regex]::Replace($ConfigText, '(?m)^VCPKG_DEFAULT_TRIPLET\s*=.*\r?\n', '')
$ConfigText = [regex]::Replace($ConfigText, '(?m)^VCPKGRS_TRIPLET\s*=.*\r?\n', '')
$ConfigText = [regex]::Replace($ConfigText, '(?m)^FFMPEG_DIR\s*=.*\r?\n', '')
$ConfigText = [regex]::Replace($ConfigText, '(?m)^SHERPA_ONNX_LIB_DIR\s*=.*\r?\n', '')
Set-Content -Path $Config -Value $ConfigText -NoNewline
Write-Host "OpenClipper native analyzer integration patch applied."
