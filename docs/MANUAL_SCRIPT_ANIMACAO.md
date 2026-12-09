# Manual do Script Manual da Timeline (Animação / Vídeo 2D)

O botão **📜 Script** na aba **Animação / Vídeo (2D)** executa uma **mini-linguagem de comandos por linha** (100% offline, **não** é JavaScript).
Ele serve para criar ou atualizar *keyframes* de forma exata na **camada ativa** da timeline.

---

## Sintaxe básica

Cada linha representa um comando para um frame específico:

```text
f<frame> [x=<num>] [y=<num>] [scale=<num>] [rot=<num>] [op=<num>] [tween]
```

- Linhas vazias e linhas começando com `#` são **comentários** (ignoradas).
- A ordem dos parâmetros depois de `f<frame>` não importa.
- Se `f<frame>` for maior que o total atual de frames da timeline, o estúdio **expande automaticamente** a timeline até esse frame (máximo: `1200`).
- Se o keyframe ainda não existir, ele clona o conteúdo visual do keyframe anterior (ou cria um canvas vazio).

---

## Parâmetros disponíveis

| Parâmetro | Tipo / Faixa | O que faz |
|---|---|---|
| `f<N>` | Obrigatório (`1` a `1200`) | Número do frame (ex.: `f1`, `f24`, `f60`). |
| `x=<num>` | Número (px, pode ser negativo) | Posição horizontal da camada em relação ao centro (`0` = centro). |
| `y=<num>` | Número (px, pode ser negativo) | Posição vertical da camada (`-` sobe, `+` desce). |
| `scale=<num>` | Porcentagem (`100` = tamanho normal) | Escala da camada (`50` = metade, `200` = dobro). |
| `rot=<num>` | Graus (pode ser negativo ou > 360) | Rotação da camada em graus (`90`, `-45`, `360`). |
| `op=<num>` | `0` a `100` | Opacidade do keyframe em porcentagem (`0` = invisível, `100` = opaco). |
| `tween` | Palavra-chave (sem `=`) | Ativa interpolação suave deste keyframe até o próximo keyframe. |

---

## Exemplos práticos

### 1. Entrada pela esquerda com Fade In
```text
# Começa fora da tela e invisível, com tween ativo até f20
f1 x=-260 y=0 op=0 scale=90 tween
f20 x=0 y=0 op=100 scale=100
```

### 2. Quique (Bounce) simples
```text
f1 y=-120 scale=100 tween
f12 y=40 scale=110 tween
f18 y=-40 scale=95 tween
f24 y=40 scale=105 tween
f30 y=0 scale=100
```

### 3. Giro contínuo + Zoom
```text
f1 rot=0 scale=60 op=100 tween
f30 rot=180 scale=120 op=100 tween
f60 rot=360 scale=100 op=0
```

---

## Dicas
- O script atua sempre na **camada selecionada** na Timeline (e não executa se a camada estiver travada 🔒).
- Você pode combinar o **Script Manual** com **Rig 2D**, **Morph** ou **Desenho quadro a quadro** na mesma animação.

---

## Painel da Timeline: redimensionar e recolher

O painel da **Timeline** (embaixo do palco, com a régua de frames e as
camadas) pode ser **redimensionado**: arraste a **alça fina na borda
superior** do painel, para cima (aumenta) ou para baixo (diminui).

- **Altura mínima útil: 30 px.** Se arrastar a borda para **abaixo de
  30 px**, o painel **colapsa** (some, deixando só a barra "Timeline"
  com o botão ▾) — é só clicar no **▾** para expandir de volta, com a
  altura de antes.
- **Altura máxima: 70% da altura da janela** — o painel não cobre o
  palco inteiro.
- **Duplo clique na alça** volta à altura padrão (**236 px**).
- A altura escolhida é **lembrada** ao reabrir o Studio (não vai para o
  arquivo do projeto).
- Redimensionar não muda nada nos frames, camadas, zoom, play ou
  keyframes — só o tamanho do painel.

Print pendente: `56-timeline-redimensionar.png` (alça na borda superior,
painel mais alto e painel recolhido).



## Menu de contexto da camada

Na timeline, o botão direito no nome ou nas células da camada abre
**Renomear camada** e, se a camada for de texto, **Editar texto** no mesmo
editor usado pelo palco. O duplo clique no nome continua renomeando. Com o
foco no nome da camada, **Shift+F10** abre o menu pelo teclado; as setas
navegam e **Esc** fecha.
