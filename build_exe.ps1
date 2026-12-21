# =====================================================================
# GERA "BiazziTech Studio.exe" (roda em maquinas SEM Python)
# Precisa de Python + PyInstaller so na maquina que GERA o .exe.
# =====================================================================
#
# Uso:  powershell -ExecutionPolicy Bypass -File .\build_exe.ps1
#       powershell -ExecutionPolicy Bypass -File .\build_exe.ps1 -NaoInterativo
#       powershell -ExecutionPolicy Bypass -File .\build_exe.ps1 -AmbasVariantes
# Saida: dist\BiazziTech Studio.exe (completa, com pypdf)
#        dist\BiazziTech Studio lite.exe (lite, sem pypdf)
#        dist\build-info.txt e dist\build-info-lite.txt (relatorio de cada
#        variante: toolchain, ferramentas embutidas, tamanho e SHA-256)
# Sem -AmbasVariantes, gera so uma variante: a completa se o pypdf estiver
# instalado, a lite se nao estiver (e o usuario nao quiser instalar).
# O publicar.ps1 -Release usa -AmbasVariantes e anexa as duas no release.
#
# O .exe le as chaves de %USERPROFILE%\.env e guarda imagens/estado em
# %USERPROFILE%\.biazzitech, igual a versao em Python.
#
# Toolchain registrada a cada build (o tamanho do .exe depende dela):
# Python, PyInstaller, UPX e pypdf. Sem pypdf o .exe le PDF so no modo
# basico; sem UPX o PyInstaller nao comprime os binarios e o .exe fica
# maior. Nenhuma dessas ferramentas e instalada sozinha: o script pergunta
# antes (modo interativo) ou so avisa (modo -NaoInterativo).
#
# Artefato lite: se o pypdf nao estiver instalado na hora do build (e o
# usuario nao quiser instalar), o .exe sai marcado com o sufixo "lite"
# ("BiazziTech Studio lite.exe") e o relatorio registra variante: lite.
# O lite perde a leitura completa de PDF; a versao completa e a mesma,
# com o pypdf embutido, e se troca baixando o outro artefato no release.
# No release as DUAS variantes sao geradas por padrao (-AmbasVariantes).

param([switch]$NaoInterativo, [switch]$AmbasVariantes)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$pyExe = $null
$pyPre = @()
$cmd = Get-Command python -ErrorAction SilentlyContinue
if ($cmd -and $cmd.Source -notmatch "WindowsApps") { $pyExe = "python" }
elseif (Get-Command py -ErrorAction SilentlyContinue) { $pyExe = "py"; $pyPre = @("-3") }
if (-not $pyExe) { Write-Host "[ERRO] Python nao encontrado (necessario so para GERAR o .exe)." -ForegroundColor Red; exit 1 }

function Invoke-Py { param([string[]]$a) & $pyExe @($pyPre + $a) }

# Roda "python -c <codigo>" e devolve a primeira linha da saida, ou $null.
function Get-PyOut([string]$code) {
    try {
        $o = Invoke-Py @("-c", $code) 2>$null
        if ($LASTEXITCODE -eq 0 -and $o) { return ($o | Select-Object -First 1).ToString().Trim() }
    } catch {}
    return $null
}

function Perguntar([string]$msg) {
    if ($NaoInterativo) { return $false }
    $r = Read-Host $msg
    return ($r -match "^(s|sim|y|yes)$")
}

$temPyInstaller = $true
try { Invoke-Py @("-m", "PyInstaller", "--version") *> $null; if ($LASTEXITCODE -ne 0) { $temPyInstaller = $false } } catch { $temPyInstaller = $false }
if (-not $temPyInstaller) {
    Write-Host "O PyInstaller (ferramenta que empacota Python em .exe) nao esta instalado." -ForegroundColor Yellow
    if (-not (Perguntar "Instalar agora com 'pip install --user pyinstaller' (baixa do PyPI)? [s/N]")) { Write-Host "Cancelado." ; exit 1 }
    Invoke-Py @("-m", "pip", "install", "--user", "--upgrade", "pyinstaller")
    if ($LASTEXITCODE -ne 0) { Write-Host "[ERRO] Falha ao instalar o PyInstaller." -ForegroundColor Red; exit 1 }
}

# ---------------------------------------------------------------- toolchain
# Registrada antes do build e gravada em dist\build-info.txt, para a
# proxima dobra de tamanho nao ser silenciosa: o .exe muda conforme
# a maquina que o gera (pypdf presente ou nao, UPX presente ou nao,
# versoes de Python/PyInstaller), sem nenhuma mudanca de codigo.
$pyVersao = Get-PyOut "import sys; print(sys.version.split()[0])"
$pyInstallerVersao = $null
try {
    $o = Invoke-Py @("-m", "PyInstaller", "--version") 2>$null
    if ($LASTEXITCODE -eq 0 -and $o) { $pyInstallerVersao = ($o | Select-Object -First 1).ToString().Trim() }
} catch {}
$upxVersao = $null
$upxCmd = Get-Command upx -ErrorAction SilentlyContinue
if ($upxCmd) {
    try {
        $o = & upx --version 2>$null | Select-Object -First 1
        if ($o) { $upxVersao = "$o".Trim() }
    } catch {}
}
$pypdfVersao = Get-PyOut "import pypdf; print(pypdf.__version__)"
$pilVersao = Get-PyOut "import PIL; print(PIL.__version__)"
$tkVersao = Get-PyOut "import tkinter; print(tkinter.TkVersion)"

Write-Host ""
Write-Host "Toolchain do build:" -ForegroundColor Cyan
Write-Host "  Python: $(if ($pyVersao) { $pyVersao } else { '?' })"
Write-Host "  PyInstaller: $(if ($pyInstallerVersao) { $pyInstallerVersao } else { '?' })"
Write-Host "  UPX: $(if ($upxVersao) { $upxVersao } else { 'ausente (o .exe fica maior; instale o UPX e deixe no PATH)' })" -ForegroundColor $(if ($upxVersao) { 'Gray' } else { 'DarkYellow' })
Write-Host "  pypdf: $(if ($pypdfVersao) { $pypdfVersao } else { 'ausente (o .exe vai ler PDF so de forma basica)' })" -ForegroundColor $(if ($pypdfVersao) { 'Gray' } else { 'DarkYellow' })
Write-Host "  Pillow: $(if ($pilVersao) { $pilVersao } else { 'ausente (completa sem normalizacao de spritesheet)' })" -ForegroundColor $(if ($pilVersao) { 'Gray' } else { 'DarkYellow' })
Write-Host "  tkinter: $(if ($tkVersao) { $tkVersao } else { 'ausente (dialogos nativos de arquivo indisponiveis no .exe)' })" -ForegroundColor $(if ($tkVersao) { 'Gray' } else { 'DarkYellow' })

# Leitura de PDF: inclui a biblioteca pypdf no .exe se ela estiver instalada aqui.
# Sem ela o .exe continua funcionando, mas le PDF so no modo basico.
if ($pypdfVersao) {
    Write-Host "  pypdf $($pypdfVersao) vai junto no .exe (leitura completa de PDF)." -ForegroundColor Gray
} else {
    Write-Host "Aviso: pypdf nao instalado; o .exe vai ler PDF so de forma basica (pip install pypdf para incluir)." -ForegroundColor DarkYellow
    if ((Perguntar "Instalar o pypdf agora com 'pip install --user pypdf' (baixa do PyPI)? [s/N]")) {
        Invoke-Py @("-m", "pip", "install", "--user", "--upgrade", "pypdf")
        if ($LASTEXITCODE -ne 0) { Write-Host "[ERRO] Falha ao instalar o pypdf." -ForegroundColor Red; exit 1 }
        $pypdfVersao = Get-PyOut "import pypdf; print(pypdf.__version__)"
    } elseif (-not $NaoInterativo) {
        if (-not (Perguntar "Continuar mesmo assim, com o PDF em modo basico? [s/N]")) { Write-Host "Cancelado." ; exit 1 }
    }
    if ($AmbasVariantes -and -not $pypdfVersao) {
        Write-Host "Aviso: sem pypdf, neste release so a variante lite sera gerada (sem a completa)." -ForegroundColor Yellow
    }
}

# tkinter (stdlib): dialogos nativos de arquivo (Buscar, pick_file/pick_folder).
# Nao da para instalar por pip; se faltar, o .exe perde esses dialogos.
if (-not $tkVersao) {
    Write-Host "Aviso: tkinter nao encontrado neste Python; os dialogos nativos de arquivo nao vao funcionar no .exe." -ForegroundColor DarkYellow
    if (-not $NaoInterativo) {
        if (-not (Perguntar "Continuar mesmo assim, sem os dialogos nativos? [s/N]")) { Write-Host "Cancelado." ; exit 1 }
    }
}

# Modulos do proprio projeto que o PyInstaller precisa embutir. A lista e a
# mesma usada no comando abaixo; se algum arquivo sumiu, a arvore esta
# incompleta e o build para antes de gerar um .exe quebrado.
$hiddenImports = @(
    "studio_server", "provider_router", "model_health", "image_providers",
    "access_control", "local_gguf_runner", "deglutidor_local", "deglutidor_remoto", "doc_extract", "prompt_assist", "transcribe", "characters",
    "comic_layouts", "conversations", "web_search", "godot_export",
    "blend_importer", "sd_local", "auto_update", "file_assoc", "pillow_sprite", "sprite_export", "adult_marks"
)
$hiddenStatus = @()
$hiddenFaltando = @()
foreach ($mod in $hiddenImports) {
    if (Test-Path (Join-Path $root "$mod.py")) { $hiddenStatus += "$mod=presente" }
    else { $hiddenStatus += "$mod=AUSENTE"; $hiddenFaltando += $mod }
}
if ($hiddenFaltando.Count -gt 0) {
    Write-Host "[ERRO] Modulos do projeto nao encontrados na raiz: $($hiddenFaltando -join ', '). Arvore incompleta." -ForegroundColor Red
    exit 1
}

# Gera uma variante do .exe e grava o relatorio proprio dela (nome,
# tamanho e SHA-256). A completa leva o pypdf; a lite nao leva e sai com
# o sufixo "lite" no nome. O .exe lite avisa na primeira execucao e ao
# usar o PDF que esta em modo basico e oferece a versao completa.
function Build-Exe([string]$nome, [bool]$comPypdf, [string]$infoArquivo) {
    Write-Host "Gerando '$nome' (leva 1-2 minutos)..." -ForegroundColor Green
    $sep = ";"   # separador do --add-data no Windows
    $pyArgs = @(
        "-m", "PyInstaller", "--noconfirm", "--clean", "--onefile",
        "--name", $nome,
        "--add-data", ((Join-Path $root "studio_ui.html") + "${sep}."),
        "--add-data", ((Join-Path $root "ui") + "${sep}ui"),
        "--add-data", ((Join-Path $root "VERSION") + "${sep}."),
        "--paths", $root
    )
    foreach ($mod in $hiddenImports) { $pyArgs += @("--hidden-import", $mod) }
    $pyArgs += @(
        # arquivos temporarios fora do OneDrive (ele trava arquivos durante a limpeza)
        "--distpath", (Join-Path $root "dist"),
        "--workpath", (Join-Path $env:TEMP "biazzitech_build\work"),
        "--specpath", (Join-Path $env:TEMP "biazzitech_build"),
        (Join-Path $root "biazzitech_studio.py")
    )
    if ($comPypdf) { $pyArgs += @("--hidden-import", "pypdf", "--collect-submodules", "pypdf") }
    # Pillow opcional: so a completa embute; a lite exclui explicitamente.
    if ($comPypdf -and $pilVersao) { $pyArgs += @("--hidden-import", "PIL", "--collect-submodules", "PIL") }
    if (-not $comPypdf) { $pyArgs += @("--exclude-module", "PIL") }
    Invoke-Py $pyArgs
    if ($LASTEXITCODE -ne 0) { Write-Host "[ERRO] O PyInstaller falhou ($nome)." -ForegroundColor Red; exit 1 }

    $exe = Join-Path $root "dist\$nome.exe"
    $exeInfo = Get-Item $exe
    $exeSha = (Get-FileHash $exe -Algorithm SHA256).Hash.ToLower()
    $versao = (Get-Content (Join-Path $root "VERSION") -TotalCount 1).Trim()

    # Relatorio do build: toolchain, ferramentas embutidas, tamanho e SHA-256.
    # Um por variante, junto com o .exe, para comparar builds.
    $info = @(
        "BiazziTech Studio - relatorio do build do .exe",
        "data: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss K')",
        "versao: $versao",
        "python: $(if ($pyVersao) { $pyVersao } else { '?' })",
        "pyinstaller: $(if ($pyInstallerVersao) { $pyInstallerVersao } else { '?' })",
        "upx: $(if ($upxVersao) { $upxVersao } else { 'ausente' })",
        "pypdf: $(if ($comPypdf) { $pypdfVersao } else { 'ausente - PDF em modo basico' })",
        "pillow: $(if ($comPypdf -and $pilVersao) { $pilVersao } else { 'ausente - spritesheet sem normalizacao' })",
        "tkinter: $(if ($tkVersao) { $tkVersao } else { 'ausente - dialogos nativos indisponiveis' })",
        "hidden-imports: $($hiddenStatus -join ', ')",
        "variante: $(if ($comPypdf) { 'completa' } else { 'lite (sem pypdf - PDF em modo basico)' })",
        "exe: $nome.exe",
        "tamanho_bytes: $($exeInfo.Length)",
        "sha256: $exeSha"
    )
    $infoPath = Join-Path $root "dist\$infoArquivo"
    [IO.File]::WriteAllLines($infoPath, $info, [Text.UTF8Encoding]::new($false))

    Write-Host "  Pronto: $exe" -ForegroundColor Green
    Write-Host "  Tamanho: $($exeInfo.Length) bytes | SHA-256: $exeSha" -ForegroundColor Gray
    Write-Host "  Relatorio do build: $infoPath" -ForegroundColor Gray
}

if ($AmbasVariantes) {
    if ($pypdfVersao) { Build-Exe "BiazziTech Studio" $true "build-info.txt" }
    else { Write-Host "  A variante completa nao foi gerada (sem pypdf)." -ForegroundColor Yellow }
    Build-Exe "BiazziTech Studio lite" $false "build-info-lite.txt"
} elseif ($pypdfVersao) {
    Build-Exe "BiazziTech Studio" $true "build-info.txt"
} else {
    Build-Exe "BiazziTech Studio lite" $false "build-info.txt"
}

Write-Host "`nCopie o .exe para qualquer PC com Windows 10/11 e de duplo-clique." -ForegroundColor Gray
Write-Host "As chaves ficam em %USERPROFILE%\.env (pode criar pela aba Provedores do painel)." -ForegroundColor Gray
Write-Host "Obs.: alguns antivirus estranham .exe gerados pelo PyInstaller; se bloquear, libere o arquivo." -ForegroundColor DarkYellow
