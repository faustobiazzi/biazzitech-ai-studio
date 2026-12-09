
# =====================================================================
# INSTALADOR - BIAZZITECH AI STUDIO
# Funciona STAND-ALONE e, se o Google Antigravity estiver instalado,
# tambem como painel lateral (Sidecar) + servidor MCP.
# Compativel com Windows PowerShell 5.1+ e PowerShell 7+
# =====================================================================
#
# Exemplos:
#   .\instalar_motores.ps1
#   .\instalar_motores.ps1 -Modo standalone
#   .\instalar_motores.ps1 -IniciarComWindows
#   .\instalar_motores.ps1 -Porta 9191
#   .\instalar_motores.ps1 -SemPerguntas
#

param (
    [string]$DeepSeekKey = "",
    [string]$PollinationsKey = "",
    [string]$PixAIKey = "",
    [string]$GeminiKey = "",
    [string]$GroqKey = "",
    [string]$OpenRouterKey = "",
    [string]$XaiKey = "",
    [string]$MetaKey = "",
    [string]$OllamaCloudKey = "",
    [string]$OpenAIKey = "",
    [string]$ClaudeKey = "",
    [string]$PixelLabKey = "",
    [string]$RetroDiffusionKey = "",
    [string]$ScenarioKey = "",

    [ValidateSet("auto", "standalone", "antigravity")]
    [string]$Modo = "auto",

    [int]$Porta = 0,

    [switch]$IniciarComWindows,
    [switch]$SemAtalho,
    [switch]$SemPerguntas
)

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$userHome = if ($env:USERPROFILE) {
    $env:USERPROFILE
} else {
    $HOME
}

$envPath = Join-Path $userHome ".env"
$sourceDir = Split-Path -Parent $MyInvocation.MyCommand.Path

# Pasta propria do kit
$appHome = Join-Path $userHome ".biazzitech"
$appDir = Join-Path $appHome "app"

# Pastas do Antigravity
$geminiDir = Join-Path $userHome ".gemini"
$geminiConfigDir = Join-Path $geminiDir "config"
$geminiPluginsDir = Join-Path $geminiConfigDir "plugins"
$geminiScriptsDir = Join-Path (Join-Path $geminiDir "antigravity") "scripts"

$interativo = $false

try {
    $interativo = (-not [Console]::IsInputRedirected) -and [Environment]::UserInteractive
} catch {}

function Read-SimNao([string]$pergunta, [bool]$padrao) {
    if (-not $interativo -or $SemPerguntas) {
        return $padrao
    }

    $sufixo = if ($padrao) { "[S/n]" } else { "[s/N]" }

    try {
        $r = Read-Host "$pergunta $sufixo"
    } catch {
        return $padrao
    }

    if ([string]::IsNullOrWhiteSpace($r)) {
        return $padrao
    }

    return ($r.Trim().ToLower() -in @("s", "sim", "y", "yes"))
}

# Antigravity instalado?
$temAntigravity = (Test-Path $geminiDir) -or
    (Test-Path (Join-Path $env:LOCALAPPDATA "Programs\Antigravity")) -or
    [bool](Get-Command antigravity -ErrorAction SilentlyContinue)

$integrarAntigravity = switch ($Modo) {
    "standalone" { $false }
    "antigravity" { $true }
    default { $temAntigravity }
}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  INSTALADOR - BIAZZITECH AI STUDIO" -ForegroundColor Yellow
Write-Host "==========================================================" -ForegroundColor Cyan

if ($integrarAntigravity) {
    Write-Host "  Modo: stand-alone + integracao com Antigravity" -ForegroundColor Gray
} else {
    Write-Host "  Modo: stand-alone" -ForegroundColor Gray
}

# ------------------------------------------------------------
# 1. CHAVES DE API
# ------------------------------------------------------------

Write-Host "`n[1/5] Gravando chaves de API em $envPath..." -ForegroundColor Green

function Set-EnvKey([string]$file, [string]$key, [string]$val) {
    if (-not $val) {
        return
    }

    $lines = @()

    if (Test-Path $file) {
        $lines = @(Get-Content $file -Encoding UTF8 |
            ForEach-Object { $_.TrimStart([char]0xFEFF) } |
            Where-Object {
                $_.Trim() -ne "" -and $_ -notmatch "^$key="
            })
    }

    $lines += "$key=$val"

    [System.IO.File]::WriteAllLines(
        $file,
        [string[]]$lines,
        $utf8NoBom
    )
}

function Get-EnvValue([string]$file, [string]$key) {
    if (-not (Test-Path $file)) {
        return ""
    }

    foreach ($l in (Get-Content $file -Encoding UTF8)) {
        $c = $l.TrimStart([char]0xFEFF)

        if ($c -match "^$key=(.*)$") {
            return $Matches[1].Trim()
        }
    }

    return ""
}

Set-EnvKey $envPath "DEEPSEEK_API_KEY" $DeepSeekKey
Set-EnvKey $envPath "POLLINATIONS_API_KEY" $PollinationsKey
Set-EnvKey $envPath "PIXAI_API_KEY" $PixAIKey
Set-EnvKey $envPath "GEMINI_API_KEY" $GeminiKey
Set-EnvKey $envPath "GROQ_API_KEY" $GroqKey
Set-EnvKey $envPath "OPENROUTER_API_KEY" $OpenRouterKey
Set-EnvKey $envPath "XAI_API_KEY" $XaiKey
Set-EnvKey $envPath "META_API_KEY" $MetaKey
Set-EnvKey $envPath "OLLAMA_API_KEY" $OllamaCloudKey
Set-EnvKey $envPath "OPENAI_API_KEY" $OpenAIKey
Set-EnvKey $envPath "CLAUDE_API_KEY" $ClaudeKey
Set-EnvKey $envPath "PIXELLAB_API_KEY" $PixelLabKey
Set-EnvKey $envPath "RETRODIFFUSION_API_KEY" $RetroDiffusionKey
Set-EnvKey $envPath "SCENARIO_API_KEY" $ScenarioKey

# Pergunta 1: chaves gratuitas
if ($interativo -and -not $SemPerguntas) {

    $gratis = @(
        @{
            Nome = "Google Gemini"
            Chave = "GEMINI_API_KEY"
            Url = "https://aistudio.google.com/apikey"
        },
        @{
            Nome = "Groq"
            Chave = "GROQ_API_KEY"
            Url = "https://console.groq.com/keys"
        },
        @{
            Nome = "OpenRouter"
            Chave = "OPENROUTER_API_KEY"
            Url = "https://openrouter.ai/settings/keys"
        }
    )

    foreach ($g in $gratis) {

        if (Get-EnvValue $envPath $g.Chave) {
            continue
        }

        Write-Host "  Nenhuma chave $($g.Chave) encontrada ($($g.Nome))." -ForegroundColor Yellow

        if (Read-SimNao "  Abrir o site para criar a chave agora?" $false) {

            Start-Process $g.Url

            $k = Read-Host "  Cole a chave aqui (ou Enter para pular)"

            if ($k -and $k.Trim()) {
                Set-EnvKey $envPath $g.Chave $k.Trim()

                Write-Host "  -> Chave salva." -ForegroundColor Gray
            }
        }
    }
}

# ------------------------------------------------------------
# PYTHON
# ------------------------------------------------------------

$pythonCmd = $null
$pythonExe = $null
$pythonArgsPrefix = ""

$cmd = Get-Command python -ErrorAction SilentlyContinue

if ($cmd -and $cmd.Source -notmatch "WindowsApps") {
    $pythonCmd = "python"
    $pythonExe = $cmd.Source
} else {
    $cmd = Get-Command py -ErrorAction SilentlyContinue

    if ($cmd) {
        $pythonCmd = "py"
        $pythonExe = $cmd.Source
        $pythonArgsPrefix = "-3 "
    }
}

if (-not $pythonExe) {
    Write-Host "`n[ERRO] Python 3.8+ nao encontrado." -ForegroundColor Red
    Write-Host "Instale em https://www.python.org/downloads/" -ForegroundColor Red
    exit 1
}

# ------------------------------------------------------------
# 2. INSTALACAO STAND-ALONE
# ------------------------------------------------------------

Write-Host "[2/5] Instalando BiazziTech Studio..." -ForegroundColor Green

New-Item -ItemType Directory -Path $appDir -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $appHome "imagens") -Force | Out-Null

$tools = @(
    "biazzitech_studio.py",
    "studio_server.py",
    "provider_router.py",
    "image_providers.py",
    "access_control.py",
    "rate_limit.py",
    "doc_extract.py",
    "prompt_assist.py",
    "characters.py",
    "comic_layouts.py",
    "conversations.py",
    "web_search.py",
    "godot_export.py",
    "sff_importer.py",
    "sprite_export.py",
    "psd_export.py",
    "vectorize_svg.py",
    "swf_importer.py",
    "blend_importer.py",
    "video_assets.py",
    "lore_universe.py",
    "project_store.py",
    "project_export.py",
    "doc_editor.py",
    "sd_local.py",
    "studio_mcp.py",
    "mcp_paths.py",
    "studio_cli.py",
    "free_image_gen.py",
    "pixai_gen.py",
    "model_health.py",
    "auto_update.py",
    "file_assoc.py",
    "VERSION",
    "studio_ui.html"
)

foreach ($t in $tools) {
    $src = Join-Path $sourceDir $t

    if (Test-Path $src) {
        Copy-Item -Path $src -Destination (Join-Path $appDir $t) -Force
        Write-Host "  -> $t" -ForegroundColor Gray
    } else {
        Write-Host "  !! $t nao encontrado no pacote (o Studio pode falhar ao iniciar)" -ForegroundColor Yellow
    }
}

# Arquivos do painel
$uiSrc = Join-Path $sourceDir "ui"

if (Test-Path $uiSrc) {
    $uiDst = Join-Path $appDir "ui"

    New-Item -ItemType Directory -Path $uiDst -Force | Out-Null

    Copy-Item -Path (Join-Path $uiSrc "*") -Destination $uiDst -Recurse -Force

    Write-Host "  -> ui\" -ForegroundColor Gray
}

# Remove nomes antigos
foreach ($velho in @(
    "deepseek_proxy.py",
    "deepseek_mcp.py",
    "deepseek_cli.py"
)) {
    foreach ($pasta in @($appDir, $geminiScriptsDir)) {
        $v = Join-Path $pasta $velho

        if (Test-Path $v) {
            Remove-Item $v -Force
            Write-Host "  -> removido nome antigo: $v" -ForegroundColor Gray
        }
    }
}

# Biblioteca opcional para PDF
$pyPre = @()

if ($pythonArgsPrefix) {
    $pyPre = @("-3")
}

& $pythonExe @($pyPre + @("-c", "import pypdf")) 2>$null

if ($LASTEXITCODE -ne 0) {
    Write-Host "  Biblioteca pypdf nao instalada." -ForegroundColor Yellow

    if (Read-SimNao "  Instalar pypdf agora?" $true) {

        & $pythonExe @(
            $pyPre + @(
                "-m",
                "pip",
                "install",
                "--user",
                "--quiet",
                "pypdf"
            )
        )

        if ($LASTEXITCODE -eq 0) {
            Write-Host "  -> pypdf instalado." -ForegroundColor Gray
        } else {
            Write-Host "  [AVISO] Nao foi possivel instalar pypdf." -ForegroundColor Yellow
        }
    }
}

# Aproveita estado antigo do rodizio
$oldState = Join-Path (Join-Path $geminiDir "antigravity") "router_state.json"
$newState = Join-Path $appHome "router_state.json"

if ((Test-Path $oldState) -and -not (Test-Path $newState)) {
    Copy-Item $oldState $newState
}

# ------------------------------------------------------------
# 3. PORTA E ACESSO
# ------------------------------------------------------------

Write-Host "[3/5] Configurando servidor..." -ForegroundColor Green

$ac = Join-Path $appDir "access_control.py"

function Invoke-Access {
    param(
        [string[]]$a,
        [string]$stdin = $null
    )

    $full = @()

    if ($pythonArgsPrefix) {
        $full += "-3"
    }

    $full += $ac
    $full += $a

    if ($null -ne $stdin) {
        return ($stdin | & $pythonExe @full)
    }

    return (& $pythonExe @full)
}

$cfgAtual = (Invoke-Access @("show") | Out-String | ConvertFrom-Json)
$portaAtual = [int]$cfgAtual.config.port

function Test-NossaPorta([int]$p) {
    try {
        return (
            (Invoke-RestMethod "http://127.0.0.1:$p/healthz" -TimeoutSec 2).app -eq "biazzitech"
        )
    } catch {
        return $false
    }
}

# Pergunta 2: porta
$portaEscolhida = $Porta

if ($portaEscolhida -eq 0 -and $interativo -and -not $SemPerguntas) {

    while ($true) {

        $r = Read-Host "  Porta do servidor (Enter = $portaAtual)"

        if ([string]::IsNullOrWhiteSpace($r)) {
            $portaEscolhida = $portaAtual
            break
        }

        if ($r -notmatch "^\d+$") {
            Write-Host "  Digite somente numeros." -ForegroundColor Yellow
            continue
        }

        $extra = @()

        if (Test-NossaPorta ([int]$r)) {
            $extra = @("--allow-in-use")
        }

        $res = Invoke-Access (@("check-port", $r) + $extra)

        if ($res -match "^ok") {
            $portaEscolhida = [int]$r
            break
        }

        Write-Host "  $res" -ForegroundColor Yellow
    }
}

if ($portaEscolhida -eq 0) {
    $portaEscolhida = $portaAtual
}

$extra = @()

if (Test-NossaPorta $portaEscolhida) {
    $extra = @("--allow-in-use")
}

$res = Invoke-Access (@("set", "port", "$portaEscolhida") + $extra)

if ($res -notmatch "^ok") {
    Write-Host "  [AVISO] $res -> mantendo porta anterior." -ForegroundColor Yellow
    $portaEscolhida = $portaAtual
}

Write-Host "  -> Porta: $portaEscolhida" -ForegroundColor Gray

# Pergunta 3: criar administrador
$temUsuarios = @($cfgAtual.users).Count -gt 0

if (-not $temUsuarios -and $interativo -and -not $SemPerguntas) {

    Write-Host "  Sem usuarios cadastrados o acesso e livre." -ForegroundColor Gray

    if (Read-SimNao "  Criar usuario administrador agora?" $false) {

        while ($true) {

            $nome = Read-Host "    Nome do usuario"

            $s1 = Read-Host "    Senha (min. 6)" -AsSecureString
            $s2 = Read-Host "    Repita a senha" -AsSecureString

            $b1 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s1)
            $b2 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s2)

            try {
                $p1 = [Runtime.InteropServices.Marshal]::PtrToStringAuto($b1)
                $p2 = [Runtime.InteropServices.Marshal]::PtrToStringAuto($b2)
            } finally {
                [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b1)
                [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b2)
            }

            if ($p1 -ne $p2) {
                Write-Host "    Senhas nao conferem." -ForegroundColor Yellow
                continue
            }

            $out = Invoke-Access @(
                "add-user",
                $nome,
                "--perms",
                "chat,imagens,admin"
            ) $p1

            $p1 = $null
            $p2 = $null

            if (($out | Out-String) -match "ERRO") {
                Write-Host "    $out" -ForegroundColor Yellow
                continue
            }

            $tok = (($out | Select-String "TOKEN_API=") -replace "TOKEN_API=", "")

            Write-Host "    -> Administrador '$nome' criado." -ForegroundColor Gray
            Write-Host "    -> Token API: $tok" -ForegroundColor DarkYellow

            $temUsuarios = $true
            break
        }
    }
}

# Mantem configuracao de rede existente, sem perguntar
$cfgFinal = (Invoke-Access @("show") | Out-String | ConvertFrom-Json)

if ($cfgFinal.lan_active) {
    $esquema = if ($cfgFinal.https.ready) { "https" } else { "http" }
    $portaRede = if ($cfgFinal.https.ready) {
        $cfgFinal.https.port
    } else {
        $portaEscolhida
    }

    Write-Host "  -> Rede: LIBERADA" -ForegroundColor Gray

    Write-Host "     $((@($cfgFinal.lan_ips) | ForEach-Object {
        "$($esquema)://$($_):$portaRede"
    }) -join '  ')" -ForegroundColor Gray
} else {
    Write-Host "  -> Rede: somente este PC" -ForegroundColor Gray
}

# ------------------------------------------------------------
# 4. ANTIGRAVITY
# ------------------------------------------------------------

if ($integrarAntigravity) {

    Write-Host "[4/5] Integrando com Antigravity..." -ForegroundColor Green

    foreach ($d in @(
        $geminiConfigDir,
        $geminiPluginsDir,
        $geminiScriptsDir
    )) {
        if (-not (Test-Path $d)) {
            New-Item -ItemType Directory -Path $d -Force | Out-Null
        }
    }

    # Copia de compatibilidade
    foreach ($t in $tools) {
        $src = Join-Path $sourceDir $t

        if (Test-Path $src) {
            Copy-Item -Path $src -Destination (Join-Path $geminiScriptsDir $t) -Force
        }
    }

    # Plugin e Sidecar
    $pluginSrc = Join-Path $sourceDir "plugin_antigravity"
    $pluginDst = Join-Path $geminiPluginsDir "biazzitech-ai-studio"
    $sidecarDst = Join-Path (Join-Path $pluginDst "sidecars") "studio"
    $assetsDst = Join-Path $pluginDst "assets"

    if (Test-Path $pluginSrc) {

        New-Item -ItemType Directory -Path $sidecarDst -Force | Out-Null
        New-Item -ItemType Directory -Path $assetsDst -Force | Out-Null

        Copy-Item (Join-Path $pluginSrc "plugin.json") (Join-Path $pluginDst "plugin.json") -Force
        Copy-Item (Join-Path $pluginSrc "README.md") (Join-Path $pluginDst "README.md") -Force

        Copy-Item (
            Join-Path (Join-Path $pluginSrc "assets") "logo.svg"
        ) (Join-Path $assetsDst "logo.svg") -Force

        Get-ChildItem $sidecarDst -Filter "deepseek_*.py" -ErrorAction SilentlyContinue |
            Remove-Item -Force

        foreach ($t in ($tools | Where-Object { $_ -notin @("biazzitech_studio.py", "studio_mcp.py", "studio_cli.py") })) {
            $src = Join-Path $sourceDir $t
            if (Test-Path $src) {
                Copy-Item $src (Join-Path $sidecarDst $t) -Force
            } else {
                Write-Host "  !! sidecar: $t nao encontrado no pacote" -ForegroundColor Yellow
            }
        }

        if (Test-Path $uiSrc) {
            New-Item -ItemType Directory -Path (Join-Path $sidecarDst "ui") -Force | Out-Null

            Copy-Item (Join-Path $uiSrc "*") (Join-Path $sidecarDst "ui") -Recurse -Force
        }

        $sidecarObj = [PSCustomObject]@{
            command = $pythonCmd
            args = @("studio_server.py", "$portaEscolhida")
            description = "Painel BiazziTech Studio na porta $portaEscolhida."
            display_name = "BiazziTech Studio"
            has_web_ui = $true
            restart_policy = "always"
            ui_config = [PSCustomObject]@{
                display_name = "BiazziTech Studio"
                views = @(
                    [PSCustomObject]@{
                        entrypoint = "SIDECAR_UI_ENTRYPOINT_AUX_PANE"
                        path = "/ui.html"
                        title = "BiazziTech Studio"
                    }
                )
            }
        }

        [System.IO.File]::WriteAllText(
            (Join-Path $sidecarDst "sidecar.json"),
            ($sidecarObj | ConvertTo-Json -Depth 10),
            $utf8NoBom
        )

        Write-Host "  -> Sidecar instalado." -ForegroundColor Gray
    }

    # Configuracao MCP
    $mcpJsonPath = Join-Path $geminiConfigDir "mcp_config.json"
    $mcpConfig = $null

    if (Test-Path $mcpJsonPath) {
        try {
            $rawJson = [System.IO.File]::ReadAllText(
                $mcpJsonPath,
                [System.Text.Encoding]::UTF8
            ).TrimStart([char]0xFEFF)

            if ($rawJson.Trim()) {
                $mcpConfig = $rawJson | ConvertFrom-Json
            }
        } catch {
            $mcpConfig = $null
        }
    }

    if (-not $mcpConfig) {
        $mcpConfig = [PSCustomObject]@{
            mcpServers = [PSCustomObject]@{}
        }
    }

    if (-not $mcpConfig.PSObject.Properties["mcpServers"] -or -not $mcpConfig.mcpServers) {
        $mcpConfig | Add-Member `
            -NotePropertyName "mcpServers" `
            -NotePropertyValue ([PSCustomObject]@{}) `
            -Force
    }

    $mcpArgs = @()

    if ($pythonCmd -eq "py") {
        $mcpArgs += "-3"
    }

    $mcpArgs += (Join-Path $appDir "studio_mcp.py").Replace("\", "/")

    $antigo = $mcpConfig.mcpServers.PSObject.Properties["deepseek"]

    if ($antigo -and (($antigo.Value.args -join " ") -match "deepseek_mcp\.py")) {
        $mcpConfig.mcpServers.PSObject.Properties.Remove("deepseek")
    }

    $mcpConfig.mcpServers | Add-Member `
        -NotePropertyName "biazzitech" `
        -NotePropertyValue ([PSCustomObject]@{
            command = $pythonCmd
            args = $mcpArgs
        }) `
        -Force

    [System.IO.File]::WriteAllText(
        $mcpJsonPath,
        ($mcpConfig | ConvertTo-Json -Depth 10),
        $utf8NoBom
    )

    Write-Host "  -> MCP registrado." -ForegroundColor Gray

} else {

    Write-Host "[4/5] Antigravity: integracao ignorada." -ForegroundColor Green
}

# ------------------------------------------------------------
# 5. ATALHOS
# ------------------------------------------------------------

Write-Host "[5/5] Criando atalhos..." -ForegroundColor Green

function New-Atalho(
    [string]$caminho,
    [string]$extraArgs,
    [string]$descricao
) {
    $shell = New-Object -ComObject WScript.Shell
    $lnk = $shell.CreateShortcut($caminho)

    $lnk.TargetPath = $pythonExe

    $lnk.Arguments = (
        $pythonArgsPrefix +
        '"' + (Join-Path $appDir "biazzitech_studio.py") +
        '" ' + $extraArgs
    ).Trim()

    $lnk.WorkingDirectory = $appDir
    $lnk.WindowStyle = 7
    $lnk.Description = $descricao

    $lnk.Save()
}

if (-not $SemAtalho) {

    $desk = [Environment]::GetFolderPath("Desktop")
    $atalho = Join-Path $desk "BiazziTech Studio.lnk"

    New-Atalho $atalho "" "Abre o painel BiazziTech Studio"

    Write-Host "  -> Atalho criado na Area de Trabalho." -ForegroundColor Gray
}

# Inicializacao com Windows:
# Sem nova pergunta. Somente ativa se o switch for informado.
$startupLnk = Join-Path (
    [Environment]::GetFolderPath("Startup")
) "BiazziTech Studio (servidor).lnk"

if ($IniciarComWindows) {

    New-Atalho $startupLnk "--no-browser" "Servidor BiazziTech Studio"

    Write-Host "  -> Inicializacao com Windows ativada." -ForegroundColor Gray
}

# ------------------------------------------------------------
# RESUMO
# ------------------------------------------------------------

Write-Host "`n==========================================================" -ForegroundColor Cyan
Write-Host "  INSTALACAO CONCLUIDA!" -ForegroundColor Green
Write-Host "==========================================================" -ForegroundColor Cyan

Write-Host "Painel:       http://localhost:$portaEscolhida" -ForegroundColor White
Write-Host "Arquivos:     $appHome" -ForegroundColor White
Write-Host "Imagens:      $(Join-Path $appHome 'imagens')" -ForegroundColor White

if ($integrarAntigravity) {
    Write-Host "Antigravity:  reinicie e ative o Sidecar em Plugins > BiazziTech Studio" -ForegroundColor White
}

Write-Host "Rodizio IA:   Gemini > Groq > OpenRouter > Ollama Cloud > DeepSeek > ChatGPT > Claude > xAI > Meta Muse > Ollama > Pollinations" -ForegroundColor Gray

Write-Host "Proxy OpenAI: http://localhost:$portaEscolhida/v1" -ForegroundColor Yellow

if ($cfgFinal.lan_active) {
    Write-Host "Rede:         $($cfgFinal.lan_ips -join ', ')" -ForegroundColor White
}

Write-Host "==========================================================" -ForegroundColor Cyan
