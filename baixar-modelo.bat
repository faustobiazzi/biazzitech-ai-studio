@echo off
rem Baixa o modelo do deglutidor local (opt-in). O modelo NAO vai para o git:
rem fica fora do repositorio, em %USERPROFILE%\.biazzitech\modelos
setlocal
set MODELO=Qwen3-1.7B-Q4_K_M.gguf
set URL=https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf
set SHA256=B139949C5BD74937AD8ED8C8CF3D9FFB1E99C866C823204DC42C0D91FA181897
if defined BIAZZITECH_MODELOS (set DESTINO=%BIAZZITECH_MODELOS%) else (set DESTINO=%USERPROFILE%\.biazzitech\modelos)
echo Modelo: %MODELO% (~1,1 GB, Qwen3-1.7B Q4_K_M, Apache 2.0)
echo Destino (fora do git): %DESTINO%\%MODELO%
set /p RESP=Baixar agora? [s/N] 
if /i not "%RESP%"=="s" if /i not "%RESP%"=="sim" (echo Cancelado. & exit /b 0)
if not exist "%DESTINO%" mkdir "%DESTINO%"
rem -C - retoma download interrompido
curl.exe -L -C - -o "%DESTINO%\%MODELO%" "%URL%"
if errorlevel 1 (echo Download falhou - rode de novo para retomar. & exit /b 1)
for /f "skip=1 tokens=1" %%H in ('certutil -hashfile "%DESTINO%\%MODELO%" SHA256') do (set HASH=%%H & goto :confere)
:confere
if /i not "%HASH%"=="%SHA256%" (echo SHA256 NAO confere - apague e baixe de novo. & exit /b 1)
echo OK: %DESTINO%\%MODELO%
endlocal
