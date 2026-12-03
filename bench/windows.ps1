param(
    [switch]$Prepare,
    [switch]$TextEval,
    [switch]$SalonEval,
    [switch]$VoiceDemo,
    [switch]$SalonDemo,
    [ValidateRange(1, 100)][int]$Rounds = 5
)
$ErrorActionPreference = 'Stop'
if ($SalonDemo) { $VoiceDemo = $true }
Set-Location "$PSScriptRoot/.."
$cache = (New-Item -ItemType Directory -Force '.notes/bench').FullName
$node24 = Get-Command node.exe -All | Where-Object { (& $_.Source --version) -like 'v24.*' } | Select-Object -First 1
if (!$node24) { throw 'Put Node 24 on PATH before starting the benchmark.' }
$voiceFiles = @(
    'llama-server.exe', 'qwen.gguf', 'livekit-server.exe', 'silero_vad.onnx', 'ggml-base.en.bin', 'lexicon-en-us.txt',
    'kokoro-int8-en-v0_19/model.int8.onnx', 'kokoro-int8-en-v0_19/voices.bin', 'kokoro-int8-en-v0_19/tokens.txt',
    'kitten-nano-en-v0_8-fp32/model.fp32.onnx', 'kitten-nano-en-v0_8-fp32/voices.bin', 'kitten-nano-en-v0_8-fp32/tokens.txt',
    'node_modules/sherpa-onnx-win-x64', 'node_modules/@fugood/node-whisper-win32-x64-vulkan'
)
if ($VoiceDemo -and ($voiceFiles | Where-Object { !(Test-Path (Join-Path $cache $_)) })) {
    $Prepare = $true
}
if ($SalonEval -and (!(Test-Path "$cache/llama-server.exe") -or !(Test-Path "$cache/qwen.gguf"))) {
    $Prepare = $true
}
if ($Prepare) {
    foreach ($asset in (Get-Content -Raw bench/windows-assets.json | ConvertFrom-Json)) {
        if ($SalonEval -and $asset.file -notin @('llama.zip', 'qwen.gguf')) { continue }
        if ($asset.voiceOnly -and !$VoiceDemo) { continue }
        if ($asset.file -in @('livekit.zip', 'silero_vad.onnx') -and !$VoiceDemo) { continue }
        if ($asset.file -eq 'asr.tar.bz2' -and $VoiceDemo) { continue }
        $path = Join-Path $cache $asset.file
        if (!(Test-Path $path) -or (Get-FileHash $path).Hash -ne $asset.sha256) {
            curl.exe --fail --location --silent --show-error --retry 2 --output "$path.partial" $asset.url
            if ($LASTEXITCODE -ne 0 -or (Get-FileHash "$path.partial").Hash -ne $asset.sha256) {
                throw "Download or checksum failed for $($asset.file)"
            }
            Move-Item -Force -LiteralPath "$path.partial" -Destination $path
        }
        if ($asset.unpack) {
            $members = @($asset.members | Where-Object { $_ })
            tar.exe -xf $path -C $cache @members
            if ($LASTEXITCODE -ne 0) { throw "Extraction failed for $path" }
        }
    }
    if (!$SalonEval) {
        npm.cmd install --prefix $cache --omit=optional --no-audit --no-fund --ignore-scripts --save-exact sherpa-onnx-node@2.0.3 sherpa-onnx-win-x64@2.0.3 '@fugood/whisper.node@1.2.0-rc.2' '@fugood/node-whisper-win32-x64-vulkan@1.2.0-rc.2'
        if ($LASTEXITCODE -ne 0) { throw 'Native benchmark tool installation failed.' }
    }
}

if (!$SalonEval) {
    $gpu = Get-CimInstance Win32_VideoController | Where-Object Name -match 'RX 9070 XT' | Select-Object -First 1
    if (!$gpu) { throw 'This baseline requires the RX 9070 XT.' }
}
$devices = & "$cache/llama-server.exe" --list-devices 2>&1 | Out-String
if ($devices -notmatch 'Vulkan0: AMD Radeon RX 9070 XT') { throw "Expected the RX 9070 XT as Vulkan0. Found $devices" }
$portFinder = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
$portFinder.Start()
$port = $portFinder.LocalEndpoint.Port
$portFinder.Stop()
$modelOptions = if ($SalonEval -or $VoiceDemo) { @('--jinja', '-c', '8192', '--log-disable') } elseif ($TextEval) { @('--jinja', '-c', '4096') } else { @('-c', '2048') }
$server = Start-Process -FilePath "$cache/llama-server.exe" -WorkingDirectory $cache -WindowStyle Hidden -PassThru `
    -ArgumentList (@('-m','qwen.gguf','--alias','local-qwen','--host','127.0.0.1','--port',$port,'--device','Vulkan0','-ngl','99','-np','1','--reasoning','off') + $modelOptions) `
    -RedirectStandardError "$cache/server-$port.log" -RedirectStandardOutput "$cache/server-$port.out"
try {
    $base = "http://127.0.0.1:$port"
    $deadline = [DateTime]::UtcNow.AddMinutes(3)
    do {
        if ($server.HasExited) { throw "Model server exited. See $cache/server-$port.log" }
        try { $health = Invoke-RestMethod "$base/health" -TimeoutSec 2 } catch { $health = $null }
        if ($health.status -eq 'ok') { break }
        if ([DateTime]::UtcNow -gt $deadline) { throw 'Model server startup timed out.' }
        Start-Sleep -Milliseconds 500
    } while ($true)
    if ($SalonEval) {
        $previousEndpoint = $env:SALON_EVAL_ENDPOINT
        try {
            $env:SALON_EVAL_ENDPOINT = "$base/v1/chat/completions"
            & $node24.Source --test packages/salon-desk/test/conversation.test.mjs
        } finally { $env:SALON_EVAL_ENDPOINT = $previousEndpoint }
    } elseif ($VoiceDemo) {
        if ($env:VOICE_TOOLKIT_BENCH -eq '1') {
            $modelHash = (Get-FileHash -LiteralPath "$cache/qwen.gguf").Hash.ToLowerInvariant()
            $pinnedModel = Get-Content -Raw bench/windows-assets.json | ConvertFrom-Json | Where-Object file -eq 'qwen.gguf'
            $modelName = if ($modelHash -eq $pinnedModel.sha256) { 'Qwen3.5-9B-Q4_K_M' } else { 'qwen.gguf' }
            @{ benchmarkHardware = @{ gpu = $gpu.Name; driver = $gpu.DriverVersion; model = $modelName; modelSha256 = $modelHash } } | ConvertTo-Json -Compress
        }
        $demoArgs = @("$base/v1/chat/completions")
        if ($SalonDemo) { $demoArgs += "--salon" }
        & $node24.Source packages/agent-core/demo/server.mjs @demoArgs
    } elseif ($TextEval) {
        $previousEndpoint = $env:TEXT_EVAL_ENDPOINT
        try {
            $env:TEXT_EVAL_ENDPOINT = "$base/v1/chat/completions"
            & $node24.Source --test packages/agent-core/test/text.test.mjs
        } finally { $env:TEXT_EVAL_ENDPOINT = $previousEndpoint }
    } else {
        & $node24.Source scripts/bench/local.ts $base $Rounds $gpu.Name $gpu.DriverVersion
    }
    if ($LASTEXITCODE -ne 0) { throw 'Benchmark failed.' }
} finally {
    if (!$server.HasExited) { $server.Kill(); $server.WaitForExit() }
}
