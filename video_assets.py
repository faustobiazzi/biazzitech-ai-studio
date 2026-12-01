"""Gerenciamento de assets de vídeo (.mp4, .avi, .wmv, .webm) para o Estúdio 2D."""

from __future__ import annotations

import hashlib
import os
import re
import shutil
import subprocess
from typing import Any

import provider_router as router

VIDEO_MIME_TYPES = {
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".avi": "video/x-msvideo",
    ".wmv": "video/x-ms-wmv",
    ".mov": "video/quicktime",
    ".mkv": "video/x-matroska",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".m4a": "audio/mp4",
}

NATIVE_BROWSER_VIDEO_EXTS = {".mp4", ".webm", ".mov"}
TRANSCODE_VIDEO_EXTS = {".avi", ".wmv", ".mkv"}


def get_video_assets_dir() -> str:
    """Retorna o diretório persistente de assets de vídeo do usuário."""
    out_dir = os.environ.get("BIAZZITECH_VIDEO_ASSETS") or os.path.join(router.data_dir(), "video_assets")
    os.makedirs(out_dir, exist_ok=True)
    return out_dir


def resolve_video_asset(fname: str) -> str | None:
    """Resolve com segurança um nome de arquivo dentro de video_assets."""
    clean = os.path.basename((fname or "").replace("\\", "/"))
    if not clean:
        return None
    base = os.path.realpath(get_video_assets_dir())
    candidate = os.path.realpath(os.path.join(base, clean))
    if candidate != base and not candidate.startswith(base + os.sep):
        return None
    return candidate if os.path.isfile(candidate) else None


def _safe_stem(name: str) -> str:
    stem = os.path.splitext(os.path.basename(name or "video"))[0]
    cleaned = re.sub(r"[^\w.-]+", "_", stem).strip("._")
    return cleaned[:48] or "video"


def _find_ffmpeg() -> str | None:
    ff = shutil.which("ffmpeg")
    if ff:
        return ff
    winget_ff = os.path.join(os.environ.get("LOCALAPPDATA") or "", "Microsoft", "WinGet", "Links", "ffmpeg.exe")
    if os.path.isfile(winget_ff):
        return winget_ff
    local_ff = os.path.join(router.data_dir(), "ffmpeg", "bin", "ffmpeg.exe")
    return local_ff if os.path.isfile(local_ff) else None


def import_video_bytes(
    raw: bytes,
    filename: str,
    separate_audio: bool = True,
) -> dict[str, Any]:
    """Salva o vídeo em video_assets, converte .avi/.wmv se houver FFmpeg e extrai áudio."""
    if not raw:
        raise ValueError("Arquivo de vídeo vazio.")

    ext = os.path.splitext(filename or "")[1].lower() or ".mp4"
    if ext not in VIDEO_MIME_TYPES:
        raise ValueError(f"Formato não suportado: {ext}. Use .mp4, .avi, .wmv ou .webm.")

    ffmpeg = _find_ffmpeg()
    if ext in TRANSCODE_VIDEO_EXTS and not ffmpeg:
        raise ValueError(
            f"Para importar {ext} é necessário o FFmpeg instalado no PC "
            "(winget install Gyan.FFmpeg). Arquivos .mp4 e .webm funcionam direto."
        )

    assets_dir = get_video_assets_dir()
    digest = hashlib.sha256(raw).hexdigest()[:12]
    stem = _safe_stem(filename)
    src_name = f"vid_{digest}_{stem}{ext}"
    src_path = os.path.join(assets_dir, src_name)
    if not os.path.exists(src_path):
        with open(src_path, "wb") as f:
            f.write(raw)

    served_video_name = src_name
    ffmpeg_used = False

    # Se for .avi/.wmv/.mkv e houver FFmpeg, converte para .mp4 H.264/AAC reproduzível no navegador
    if ext in TRANSCODE_VIDEO_EXTS and ffmpeg:
        mp4_name = f"vid_{digest}_{stem}.mp4"
        mp4_path = os.path.join(assets_dir, mp4_name)
        if not os.path.exists(mp4_path):
            subprocess.run(
                [
                    ffmpeg, "-y", "-i", src_path,
                    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
                    "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart",
                    mp4_path,
                ],
                check=True, capture_output=True, timeout=180,
            )
        served_video_name = mp4_name
        ffmpeg_used = True

    video_url = f"/api/video/asset/{served_video_name}"
    audio_url = ""

    if separate_audio:
        if ffmpeg:
            mp3_name = f"aud_{digest}_{stem}.mp3"
            mp3_path = os.path.join(assets_dir, mp3_name)
            if not os.path.exists(mp3_path):
                res = subprocess.run(
                    [ffmpeg, "-y", "-i", src_path, "-vn", "-acodec", "libmp3lame", "-q:a", "4", mp3_path],
                    capture_output=True, timeout=120,
                )
                if res.returncode == 0 and os.path.isfile(mp3_path) and os.path.getsize(mp3_path) > 0:
                    audio_url = f"/api/video/asset/{mp3_name}"
                    ffmpeg_used = True
            else:
                audio_url = f"/api/video/asset/{mp3_name}"
                ffmpeg_used = True
        else:
            # Sem FFmpeg: Web Audio decodifica a faixa de áudio direto do .mp4/.webm quando suportado pelo navegador
            audio_url = video_url

    return {
        "ok": True,
        "asset_id": f"va_{digest}",
        "name": os.path.basename(filename or served_video_name),
        "video_url": video_url,
        "audio_url": audio_url,
        "ext": os.path.splitext(served_video_name)[1].lower(),
        "size": len(raw),
        "ffmpeg_used": ffmpeg_used,
    }
