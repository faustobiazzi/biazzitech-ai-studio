@echo off
chcp 65001 >nul
setlocal
set "TOOLS_DIR=%~dp0.."
set "ESTAVA_RODANDO=0"

echo ========================================================
echo    INSTALADOR PORTATIL DE MOTORES IA (QUALQUER PC)
echo    DeepSeek + Pollinations + MCP Antigravity
echo ========================================================
echo.

rem --- 1. Detecta se o BiazziTech Studio esta rodando ---
rem .exe (PyInstaller): "BiazziTech Studio.exe"
rem .py: python.exe / pythonw.exe rodando biazzitech_studio.py
rem     (mata so o python do Studio, nao qualquer python aberto)
tasklist /FI "IMAGENAME eq BiazziTech Studio.exe" 2>nul | find /I "BiazziTech Studio.exe" >nul && set "ESTAVA_RODANDO=1"
tasklist /FI "IMAGENAME eq biazzitechStudio.exe" 2>nul | find /I "biazzitechStudio.exe" >nul && set "ESTAVA_RODANDO=1"
tasklist /FI "IMAGENAME eq BiazziTechStudio.exe" 2>nul | find /I "BiazziTechStudio.exe" >nul && set "ESTAVA_RODANDO=1"
powershell -NoProfile -Command "$p = Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'python.exe' -or $_.Name -eq 'pythonw.exe') -and ($_.CommandLine -match 'biazzitech_studio.py') }; if ($p) { exit 1 }"
if errorlevel 1 set "ESTAVA_RODANDO=1"

if "%ESTAVA_RODANDO%"=="1" (
    echo [INFO] BiazziTech Studio esta rodando. Encerrando para atualizar...
    taskkill /F /IM "BiazziTech Studio.exe" >nul 2>&1
    taskkill /F /IM "biazzitechStudio.exe" >nul 2>&1
    taskkill /F /IM "BiazziTechStudio.exe" >nul 2>&1
    powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'python.exe' -or $_.Name -eq 'pythonw.exe') -and ($_.CommandLine -match 'biazzitech_studio.py') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
    echo [INFO] Aguardando o processo liberar os arquivos...
    timeout /t 3 /nobreak >nul
) else (
    echo [INFO] BiazziTech Studio fechado. So atualizando, sem abrir depois.
)

echo.

rem --- 2. Atualiza ---
powershell -NoProfile -ExecutionPolicy Bypass -File "%TOOLS_DIR%\update.ps1"

if "%ESTAVA_RODANDO%"=="1" (
    echo.
    echo [INFO] Atualizacao concluida. Abrindo o BiazziTech Studio de novo...
    call "%~dp0Abrir_Painel_Studio_IA.bat"
) else (
    echo.
    echo [INFO] Atualizacao concluida.
    pause
)
