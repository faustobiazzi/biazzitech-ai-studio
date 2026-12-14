"""Transcrição de áudio opcional para gerar legendas .srt.

Sem dependência obrigatória nova: usa, nesta ordem, o que já existir
na máquina/conta do usuário —

1. Whisper local, se um executável ``whisper`` estiver instalado
   (opcional; o Studio funciona sem ele);
2. provedor já configurado com transcrição compatível com OpenAI
   (Groq ``whisper-large-v3-turbo`` ou OpenAI ``whisper-1``), só com
   a chave que o usuário já cadastrou no Studio.

Nada é fingido: sem nenhum dos dois, levanta :class:`TranscribeError`
explicando o que falta. O áudio só sai da máquina no caminho 2, e só
após o clique explícito do usuário (o cliente avisa antes).
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import urllib.request
import uuid

import provider_router


class TranscribeError(Exception):
    pass


# provedor -> modelo de transcrição (endpoint /audio/transcriptions)
PROVIDER_MODELS = {
    "groq": "whisper-large-v3-turbo",
    "openai": "whisper-1",
}

MISSING_MESSAGE = (
    "Nenhum reconhecedor de fala disponível. Para transcrever, instale o "
    "Whisper local (opcional, roda na sua máquina) ou cadastre uma chave "
    "da Groq/OpenAI na aba Provedores (o áudio é enviado ao provedor). "
    "Sem isso, use as camadas de texto da timeline para gerar o SRT."
)


def available_recognizer(which=shutil.which, key_of=None):
    """'whisper-local' | 'groq' | 'openai' | None, sem chamar rede."""
    if which("whisper"):
        return "whisper-local"
    key_of = key_of or provider_router.provider_key
    for pid in PROVIDER_MODELS:
        try:
            if (key_of(pid) or "").strip():
                return pid
        except Exception:
            continue
    return None


def _segments_from_verbose(data):
    cues = []
    for seg in (data or {}).get("segments") or []:
        text = str(seg.get("text") or "").strip()
        if not text:
            continue
        try:
            start = float(seg.get("start") or 0)
            end = float(seg.get("end") or start)
        except (TypeError, ValueError):
            continue
        cues.append({"start": start, "end": max(end, start + 0.04), "text": text})
    if not cues:
        text = str((data or {}).get("text") or "").strip()
        if text:
            dur = float((data or {}).get("duration") or 0) or 1.0
            cues.append({"start": 0.0, "end": dur, "text": text})
    return cues


def _transcribe_local(wav_bytes, which=shutil.which, run=subprocess.run):
    exe = which("whisper")
    if not exe:
        raise TranscribeError(MISSING_MESSAGE)
    with tempfile.TemporaryDirectory() as tmp:
        src = os.path.join(tmp, "audio.wav")
        with open(src, "wb") as fh:
            fh.write(wav_bytes)
        proc = run(
            [exe, src, "--model", "base", "--output_format", "json",
             "--output_dir", tmp, "--fp16", "False"],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=1800)
        out = os.path.join(tmp, "audio.json")
        if proc.returncode != 0 or not os.path.exists(out):
            raise TranscribeError(
                "Whisper local falhou: " + (proc.stderr or proc.stdout or "")[-400:])
        with open(out, encoding="utf-8") as fh:
            return _segments_from_verbose(json.load(fh))


def _transcribe_provider(pid, wav_bytes, key, opener=None):
    cfg = provider_router.PROVIDERS[pid]
    boundary = "----bt" + uuid.uuid4().hex
    parts = []

    def field(name, value):
        parts.append(
            f"--{boundary}\r\nContent-Disposition: form-data; "
            f'name="{name}"\r\n\r\n{value}\r\n'.encode())

    field("model", PROVIDER_MODELS[pid])
    field("response_format", "verbose_json")
    field("timestamp_granularities[]", "segment")
    parts.append(
        f"--{boundary}\r\nContent-Disposition: form-data; "
        'name="file"; filename="audio.wav"\r\n'
        "Content-Type: audio/wav\r\n\r\n".encode())
    parts.append(wav_bytes)
    parts.append(f"\r\n--{boundary}--\r\n".encode())
    req = urllib.request.Request(
        cfg["base"].rstrip("/") + "/audio/transcriptions",
        data=b"".join(parts), method="POST",
        headers={
            "Authorization": f"Bearer {key}",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        })
    open_url = opener or urllib.request.urlopen
    try:
        with open_url(req, timeout=300) as resp:
            data = json.loads(resp.read().decode("utf-8", "replace"))
    except Exception as exc:  # rede/HTTP do provedor: mensagem clara
        raise TranscribeError(f"Transcrição via {cfg['label']} falhou: {exc}") from exc
    return _segments_from_verbose(data)


def transcribe_wav(wav_bytes, *, ai_disabled=False, which=shutil.which,
                   key_of=None, run=subprocess.run, opener=None):
    """Transcreve WAV e devolve (cues, reconhecedor). Nunca finge."""
    if ai_disabled:
        raise TranscribeError(
            "Recursos de IA desativados nas Configurações do Studio — "
            "a transcrição fica bloqueada. Gere o SRT das camadas de "
            "texto da timeline ou reative a IA.")
    if not wav_bytes:
        raise TranscribeError("Áudio vazio para transcrever.")
    key_of = key_of or provider_router.provider_key
    recognizer = available_recognizer(which=which, key_of=key_of)
    if recognizer is None:
        raise TranscribeError(MISSING_MESSAGE)
    if recognizer == "whisper-local":
        return _transcribe_local(wav_bytes, which=which, run=run), recognizer
    key = (key_of(recognizer) or "").strip()
    return _transcribe_provider(recognizer, wav_bytes, key, opener=opener), recognizer
