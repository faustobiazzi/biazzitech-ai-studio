#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Direção de leitura do Editor de Imagens: Ocidental / Mangá (funções puras).

A ordem ARMAZENADA das páginas (.btpic v2) é sempre a ordem de leitura: a
página 1 do miolo é a primeira que se lê, seja no modo ocidental (esquerda
para a direita) ou no mangá (direita para a esquerda, a partir do canto
superior direito, como no aviso "STOP! YOU'RE READING THE WRONG WAY" das
edições ocidentais de One-Punch Man). A direção NÃO reordena a lista: ela
muda como as páginas se encontram na impressão:

- Spreads (duplas) no modo normal/digital: no ocidental, (1,2), (3,4)... —
  a primeira página do par fica à ESQUERDA. No mangá, a primeira página do
  miolo fica sozinha à DIREITA (o verso da capa), e os pares são (2,3),
  (4,5)... com a página posterior à ESQUERDA e a anterior à DIREITA.
- Validação da dupla marcada: no ocidental, um spread válido é (1,2),
  (3,4)... — a segunda página numa posição PAR; segunda em ordem ímpar
  sairia sozinha na impressão (moldura vermelha). No mangá, a regra
  INVERTE: um spread válido é (2,3), (4,5)... — a segunda página numa
  posição ÍMPAR; um par (1,2) marcado no modo mangá nunca ficaria frente a
  frente na impressão (moldura vermelha).
- Brochura: a imposição espelha cada lado da folha (esquerda <-> direita);
  a capa continua sozinha no início e a contracapa no fim, na ordem de
  leitura, mas cada lado da folha troca de lado — ver doc_editor.
  booklet_order(n, direction="manga").
- Numeração "Página X de Y": conta só o miolo, na ordem de leitura, e
  EXCLUI capa, contracapa e a página de alerta (que não é miolo).
- Página de alerta (opcional): entra como PRIMEIRA página na leitura
  ocidental e ÚLTIMA na leitura mangá, fora da numeração do miolo, e é
  editável como uma página normal (o modelo inicial é só texto editável,
  não arte final). Quando a direção muda com o alerta ligado, ele muda de
  ponta do miolo (primeira <-> última).

O JavaScript (ui/pixel_editor.js) espelha estas funções com os mesmos
nomes e as mesmas regras — ver tests/test_reading_direction.py.
"""

DIRECTIONS = ("ocidental", "manga")
DIRECTION_LABELS = {"ocidental": "Ocidental", "manga": "Mangá"}

ALERT_TITLE = "STOP!"
ALERT_SUBTITLE = "VOCÊ ESTÁ LENDO DO LADO ERRADO!"
ALERT_BODY = (
    "Este mangá é lido da direita para a esquerda, começando no canto "
    "superior direito. A ação, os efeitos sonoros e a ordem dos balões "
    "são o inverso da ordem ocidental."
)


def normalize_reading_direction(value):
    """'manga' só quando o valor é exatamente 'manga'; qualquer outra coisa
    (ausente, vazio, desconhecido, v1) é 'ocidental', o padrão."""
    return "manga" if str(value or "").strip().lower() == "manga" else "ocidental"


def is_cover(meta):
    return bool((meta or {}).get("is_cover_front") or (meta or {}).get("is_cover_back"))


def is_alert(meta):
    return bool((meta or {}).get("is_alert"))


def is_spine(meta):
    """Lombada: página editável da tira da lombada (patch v1.10.18). Como a
    capa/contracapa/alerta, fica fora do miolo e nunca faz dupla; na ordem
    do livro ela é um elemento de encadernação, não uma página lida."""
    return bool((meta or {}).get("is_spine"))


def miolo_indices(metas):
    """Índices do miolo (sem capa, contracapa, lombada e alerta), na ordem do documento."""
    return [i for i, m in enumerate(metas or [])
            if not is_cover(m) and not is_alert(m) and not is_spine(m)]


def cover_front_index(metas):
    for i, m in enumerate(metas or []):
        if (m or {}).get("is_cover_front"):
            return i
    return None


def cover_back_index(metas):
    for i, m in enumerate(metas or []):
        if (m or {}).get("is_cover_back"):
            return i
    return None


def spine_index(metas):
    """Índice da página de lombada, ou None quando não há."""
    for i, m in enumerate(metas or []):
        if is_spine(m):
            return i
    return None


def cover_insert_index(metas):
    """Onde a capa entra: primeira página do documento, nos dois modos
    (a ordem armazenada já é a ordem de leitura)."""
    return 0


def back_insert_index(metas):
    """Onde a contracapa entra: última página do documento, antes da
    lombada quando ela existe (a lombada fecha o livro, depois da
    contracapa)."""
    spine = spine_index(metas)
    return spine if spine is not None else len(metas or [])


def spine_insert_index(metas):
    """Onde a lombada entra: depois da contracapa quando ela existe,
    senão no fim do documento. A lombada nunca entra no meio do miolo."""
    back = cover_back_index(metas)
    return back + 1 if back is not None else len(metas or [])

def spine_width_mm(miolo_count, paper_mm=0.10):
    """Largura da lombada em mm, espelho de doc_editor (capa para gráfica):
    folhas = teto(miolo/2), largura = folhas x espessura do papel, com
    mínimo de 3 mm (abaixo disso não cabe texto na lombada)."""
    import math
    sheets = math.ceil(max(0, int(miolo_count or 0)) / 2)
    return max(3.0, round(sheets * float(paper_mm or 0.10), 1))


def alert_index(metas):
    """Índice da página de alerta, ou None quando não há."""
    for i, m in enumerate(metas or []):
        if is_alert(m):
            return i
    return None


def alert_target_miolo_pos(miolo_count, direction):
    """Posição do alerta dentro do miolo (0-based): primeira no ocidental,
    última no mangá. None quando não há miolo."""
    if miolo_count <= 0:
        return None
    return 0 if normalize_reading_direction(direction) == "ocidental" else miolo_count - 1


def reading_spreads(miolo_count, direction):
    """Duplas do modo normal/digital, como pares (esquerda, direita) de
    posições 0-based no miolo; None = página sozinha no spread.

    Ocidental: (0,1), (2,3)... — a última fica sozinha se ímpar.
    Mangá: (None,0), (2,1), (4,3)... — a primeira fica sozinha à direita
    (verso da capa) e cada par tem a posterior à esquerda.
    """
    direction = normalize_reading_direction(direction)
    n = max(0, int(miolo_count or 0))
    spreads = []
    if direction == "manga":
        if n >= 1:
            spreads.append((None, 0))
        for k in range(1, n, 2):
            spreads.append((k + 1 if k + 1 < n else None, k))
    else:
        for k in range(0, n, 2):
            spreads.append((k, k + 1 if k + 1 < n else None))
    return spreads


def booklet_sides(n, direction):
    """Lados da imposição da brochura, espelho de doc_editor.booklet_order():
    cada lado é (esquerda, direita) 1-based; número > n = página em branco.
    No mangá, cada lado é espelhado (esquerda <-> direita): a folha é
    dobrada ao contrário, e a capa/contracapa continuam nas pontas."""
    total = max(4, (int(n) + 3) // 4 * 4)
    sides = []
    for k in range(total // 4):
        sides.append((total - 2 * k, 2 * k + 1))
        sides.append((2 * k + 2, total - 2 * k - 1))
    if normalize_reading_direction(direction) == "manga":
        sides = [(r, l) for (l, r) in sides]
    return total, sides


def spread_pair_parity_reason(miolo_pos_second, direction):
    """Regra principal da paridade, para a moldura vermelha: devolve o motivo
    quando a segunda página do par está na posição errada, ou "" quando ok.
    miolo_pos_second: posição 1-based da segunda página no miolo.
    Ocidental: segunda tem que ser PAR. Mangá: segunda tem que ser ÍMPAR."""
    direction = normalize_reading_direction(direction)
    if direction == "manga":
        if miolo_pos_second % 2 == 0:
            return ("No modo mangá, a dupla válida é (2,3), (4,5)... — a segunda "
                    "página em ordem par sairia sozinha em outra página.")
    else:
        if miolo_pos_second % 2 == 1:
            return ("Segunda página em ordem ímpar — na impressão ela sairia "
                    "sozinha em outra página.")
    return ""


def spread_pair_basic_reasons(metas, first, second):
    """Validação básica de um par candidato (a ordem do clique NÃO importa:
    o par é ordenado pela ordem do documento e a visualização respeita o
    estilo, ocidental/mangá — mesma regra de spreadPairBasicValidation()
    em ui/pixel_editor.js): mesma página, capa/alerta com miolo, não
    consecutivas, papel/orientação/DPI diferentes, já marcada com outra
    página. Espelho de spreadPairBasicValidation() em ui/pixel_editor.js."""
    reasons = []
    metas = metas or []
    a, b = min(first, second), max(first, second)  # ordem do documento, não do clique
    if a == b:
        reasons.append("Selecione duas páginas diferentes.")
    if a < 0 or b < 0 or a >= len(metas) or b >= len(metas):
        reasons.append("Página não encontrada.")
        return reasons
    ma, mb = metas[a], metas[b]
    if is_cover(ma) or is_cover(mb) or is_alert(ma) or is_alert(mb) or is_spine(ma) or is_spine(mb):
        reasons.append("Capa, contracapa, lombada ou página de alerta não pode ser dupla com o miolo — a capa fica sozinha no livro.")
    if abs(b - a) != 1:
        reasons.append("Páginas não consecutivas — a impressão sairia fora de ordem.")
    if (ma.get("paper") != mb.get("paper") or ma.get("orientation") != mb.get("orientation")
            or ma.get("dpi") != mb.get("dpi")):
        reasons.append("Papel, orientação ou DPI diferentes — as duas páginas teriam tamanhos diferentes no spread.")
    for idx, other in ((a, b), (b, a)):
        partner = None
        sid = (metas[idx] or {}).get("spread_id")
        if sid:
            for k, m in enumerate(metas):
                if k != idx and (m or {}).get("spread_id") == sid:
                    partner = k
                    break
        if partner is not None and partner != other:
            reasons.append(f"Página {idx + 1} já está marcada como dupla com a página {partner + 1}.")
    return reasons


def spread_pair_validation(metas, first, second, direction="ocidental"):
    """Validação completa: básica + paridade conforme a direção.
    Devolve {"valid": bool, "reasons": [...]}."""
    reasons = spread_pair_basic_reasons(metas, first, second)
    metas = metas or []
    if (0 <= first < len(metas) and 0 <= second < len(metas)
            and not is_cover(metas[first]) and not is_cover(metas[second])
            and not is_alert(metas[first]) and not is_alert(metas[second])
            and not is_spine(metas[first]) and not is_spine(metas[second])):
        miolo = miolo_indices(metas)
        if first in miolo and second in miolo:
            p, q = miolo.index(first), miolo.index(second)
            if abs(q - p) == 1:
                second_pos = max(p, q) + 1  # 1-based
                reason = spread_pair_parity_reason(second_pos, direction)
                if reason:
                    reasons.append(reason)
    return {"valid": not reasons, "reasons": reasons}


def page_number(metas, idx, direction="ocidental"):
    """Numeração "Página X de Y" da página idx: (número, total) contando só
    o miolo, na ordem de leitura; None para capa, contracapa, lombada e
    alerta. A direção não muda os números (a ordem armazenada já é a de
    leitura), mas o alerta continua fora da conta nos dois modos."""
    metas = metas or []
    if idx < 0 or idx >= len(metas):
        return None
    if is_cover(metas[idx]) or is_alert(metas[idx]) or is_spine(metas[idx]):
        return None
    miolo = miolo_indices(metas)
    if idx not in miolo:
        return None
    return (miolo.index(idx) + 1, len(miolo))


def page_number_label(metas, idx, direction="ocidental"):
    """'Página X de Y' ou '' (capa/contracapa/lombada/alerta não têm número)."""
    num = page_number(metas, idx, direction)
    return f"Página {num[0]} de {num[1]}" if num else ""
