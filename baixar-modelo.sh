#!/bin/sh
# Baixa o modelo do deglutidor local (opt-in). O modelo NAO vai para o git:
# fica fora do repositorio, em ~/.biazzitech/modelos (ou $BIAZZITECH_MODELOS).
set -eu
MODELO="Qwen3-1.7B-Q4_K_M.gguf"
URL="https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf"
SHA256="b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897"
DESTINO="${BIAZZITECH_MODELOS:-$HOME/.biazzitech/modelos}"
echo "Modelo: $MODELO (~1,1 GB, Qwen3-1.7B Q4_K_M, Apache 2.0)"
echo "Destino (fora do git): $DESTINO/$MODELO"
printf "Baixar agora? [s/N] "; read -r resp
case "$resp" in s|S|sim|SIM) ;; *) echo "Cancelado."; exit 0;; esac
mkdir -p "$DESTINO"
# -C - retoma download interrompido
curl -L -C - -o "$DESTINO/$MODELO" "$URL"
echo "$SHA256  $DESTINO/$MODELO" | sha256sum -c - || { echo "SHA256 NAO confere - apague e baixe de novo."; exit 1; }
echo "OK: $DESTINO/$MODELO"
