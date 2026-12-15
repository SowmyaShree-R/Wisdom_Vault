$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
New-Item -ItemType Directory -Force .runtime | Out-Null
function Get-VerifiedAsset($Url,$File,$Hash) {
    if (!(Test-Path -LiteralPath $File)) {
        curl.exe -fsSL --retry 3 -o "$File.partial" $Url
        if ($LASTEXITCODE -ne 0) {throw "Download failed for $File"}
        if ((Get-FileHash -LiteralPath "$File.partial").Hash -ne $Hash) {throw "Checksum mismatch for $File"}
        Move-Item -LiteralPath "$File.partial" -Destination $File
    }
    if ((Get-FileHash -LiteralPath $File).Hash -ne $Hash) {throw "Checksum mismatch for $File"}
}
Get-VerifiedAsset 'https://github.com/ggml-org/llama.cpp/releases/download/b13304/llama-b13304-bin-win-cpu-x64.zip' '.runtime/llama.zip' '8faafd3b3c02daf102bfcfba21714a6299b1d71511fea34f28cf6c262e90dead'
if (!(Test-Path .runtime/llama/llama-server.exe)) {
    Expand-Archive .runtime/llama.zip .runtime/llama
}
Get-VerifiedAsset 'https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/a06e946bb6b655725eafa393f4a9745d460374c9/Qwen3-4B-Instruct-2507-Q4_K_M.gguf' '.runtime/qwen.gguf' '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597'
