#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Rate limiting simples (só stdlib) para as rotas de API do painel.

POR QUE EXISTE: até aqui só o login tinha proteção contra repetição
(anti-brute-force em ``access_control.py``). Um cliente em loop — ou um
navegador com uma aba travada — podia martelar ``/api/*`` e ``/v1/*`` sem
limite, gastando cota dos provedores de IA e CPU do servidor.

COMO FUNCIONA: janela fixa por chave (IP ou usuário), em memória, com
trava (o servidor é ``ThreadingHTTPServer``). Nada é gravado em disco e
nada sobrevive ao reinício — é um guarda, não um contador de uso.

LIMITES (por minuto, generosos de propósito):
- neste PC (``127.0.0.1``/``::1``): 1200 por IP — o painel e os testes fazem
  muitas chamadas seguidas; o teto só pega loop acidental;
- pela rede: 120 por IP — suficiente para uso humano, pouco para um flood;
- por usuário logado: 600 — vale para qualquer origem e impede que um único
  usuário (mesmo local) monopolize o servidor.
Quem passa do limite recebe ``429`` + ``Retry-After`` (segundos até a janela
reabrir) e o evento vai para o log de acesso (``access.log_event``).

FORA DO LIMITE: ``/api/auth/login`` e ``/api/auth/logout`` (o login já tem
o anti-brute-force próprio), ``/healthz`` e os arquivos estáticos
(``/``, ``/ui/*``, ``/imagens/*``).
"""

import threading
import time


class RateLimiter:
    """Janela fixa: até ``limit`` chamadas por ``key`` a cada ``window`` segundos."""

    def __init__(self, limit, window=60.0):
        self.limit = int(limit)
        self.window = float(window)
        self._lock = threading.Lock()
        self._hits = {}  # key -> [início_da_janela, contagem]

    def allow(self, key):
        """(permitido, retry_after_segundos). ``retry_after`` é 0 quando permite."""
        now = time.time()
        with self._lock:
            slot = self._hits.get(key)
            if slot is None or now - slot[0] >= self.window:
                self._hits[key] = [now, 1]
                self._prune(now)
                return True, 0
            if slot[1] < self.limit:
                slot[1] += 1
                return True, 0
            retry = int(self.window - (now - slot[0])) + 1
            return False, max(retry, 1)

    def _prune(self, now):
        """Tira as janelas vencidas (só na abertura de janela nova, para não
        varrer o dicionário a cada pedido)."""
        for k in [k for k, (start, _) in self._hits.items() if now - start >= self.window]:
            self._hits.pop(k, None)

    def reset(self):
        """Limpa todas as contagens (usado nos testes)."""
        with self._lock:
            self._hits.clear()


# Limites padrão (por minuto). O servidor os usa; os testes os trocam por
# instâncias pequenas e restauram no tearDown.
LOCAL_IP_LIMIT = 1200    # este PC: painel, testes e automações locais
REMOTE_IP_LIMIT = 120    # rede: uso humano, não flood
USER_LIMIT = 600         # por usuário logado, qualquer origem
