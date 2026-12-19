# Plano de implementação — Editor profissional (Photoshop / Clip Studio Paint)

> Roadmap técnico, sem data prometida. Ordem pensada para quem vem do Photoshop e do
> Clip Studio Paint (CSP) não precisar voltar para eles no meio da página: primeiro
> fluxo de trabalho não destrutivo, depois desenho, depois acabamento.
> Princípios da casa valem em todas as fases: Python stdlib no servidor, JS/CSS no
> navegador, nenhuma dependência nova obrigatória, funcionar igual em Linux/Windows,
> hardware modesto (Yoga 510, 8 GB) como referência, IA sempre opcional/desligável.

## Quanto custa em tamanho? (medição de 2026-12-18, v1.13.2)

| Item | Medido |
|---|---|
| Repositório (arquivos, sem `.git`) | ~13,1 MB |
| UI inteira (`ui/*` + `studio_ui.html`) | ~3,5 MB |
| Python do servidor (`*.py` na raiz) | ~1,1 MB |
| Cópia pública deflacionada (estimativa do zip) | ~7,6 MB |

Estimativa deste plano inteiro, sem dependência nova e sem pacote de assets:
**+0,6 a 1,2 MB de código-fonte** (JS/CSS/Python/testes/docs), que no zip viram
aproximadamente **+150 a 350 KB** — código comprime bem. Ou seja: **o custo em
download/instalação não é considerável** (menos de 5% do pacote atual).

O custo real é outro, e é onde cada fase abaixo presta atenção:

- **Memória/cache em runtime**: cada camada de ajuste, máscara ou snapshot é um
  canvas a mais. Uma página A4 a 300 dpi tem ~35 MP; um canvas RGBA dela ocupa
  ~140 MB de RAM. Por isso as fases usam cache preguiçoso, invalidação por
  região, teto de snapshots e liberação ao fechar a página — nunca “tudo em
  memória sempre”.
- **Manutenção**: cada recurso novo entra no motor compartilhado
  (`ui/brush_engine.js`, render de camadas) e é testado em todos os consumidores
  (Imagens, Animação, Pintura 3D), com teste de regressão próprio.
- **Assets**: nenhum pacote pesado. Retícula, pincéis e estilos são gerados por
  código ou pelo usuário; exemplos do README são SVG/PNG pequenos gerados pelo
  próprio recurso.

Regra de bolso por fase: se um recurso precisar de biblioteca externa pesada ou
de dezenas de MB de assets, ele volta para desenho antes de entrar.

### Critérios de aceite de toda fase (decisão do Fausto, 2026-12-18)

1. **Tudo código, o mais leve possível** em memória e armazenamento: sem asset
   pesado, sem dependência nova obrigatória; efeito/retícula/estilo é procedural
   ou gerado pelo usuário.
2. **Cache com teto e lazy load**: nada carrega/calcula antes de ser pedido;
   cache tem limite configurável, invalidação por região e liberação ao fechar
   página/editor; medidor de memória quando o recurso pode crescer (snapshots).
3. **Medir antes/depois** em hardware modesto (Yoga): tamanho do pacote, tempo de
   abrir a página de referência e memória no pior caso da fase; regressão de
   tamanho/tempo sem justificativa reprova a fase.
4. **Interface sem poluição**: recurso novo entra em menu, menu de contexto ou
   painel sob demanda — não vira botão permanente na toolbar/ribbon por padrão;
   opções avançadas nascem recolhidas; workspace/preset opcional só se a fase
   realmente precisar (e nunca como padrão carregado).

---

## Fase 0 — Ribbon só compacta (próxima versão, autorizada 2026-12-18)

- **Decisão**: remover a **ribbon expandida** e manter só a compacta. É só a
  ribbon: **todos os menus sanduíche implementados permanecem intactos**
  (moldura externa, ☰ Menu, submenus de contexto).
- **Compensar a descoberta** (o que a expandida dava de graça): tooltip com
  nome + atalho em todo botão da ribbon, rótulo visível ao focar por teclado, e
  avaliar busca de comandos **Ctrl+K** (digitar o nome da ação e executar) —
  se entrar, é painel sob demanda, não barra permanente.
- **Não entra na 1.13.2** (fechando em dev); é a primeira fase da versão seguinte.
- **Testes/gate**: nenhum comando some (inventário antes/depois), teclado chega
  em tudo com rótulo, tooltip confere nome+atalho, sanduíches intactos, print
  compacto nos quatro editores, clique manual do Fausto.
- **Tamanho**: negativo — remove CSS/JS da expandida; Ctrl+K, se aprovado,
  ~20–40 KB.

## Fase 1 — Fundação não destrutiva (o coração do Photoshop)

### 1.1 Máscara de camada + clipping mask
- **Usuário PS/CSP**: esconder/revelar sem apagar; recortar a camada pela de baixo
  (sombra só dentro do personagem, textura só dentro da roupa).
- **Desenho**: camada ganha `mask` opcional (canvas em tons de cinza) gravado no
  `.btpic`; pintar com pincel/borracha/gradiente na máscara, inverter, aplicar,
  descartar, ver máscara (Alt+clique). Clipping: flag `clipToBelow` — o render
  compõe o grupo recortado pelo alfa da base. Reaproveita o compositor atual e o
  menu de contexto de camadas. PSD: máscara já importada como alfa passa a poder
  virar máscara de verdade; exportar PSD grava a máscara.
- **Depende de**: nada. É a base das fases 1.2 e 3.
- **Riscos**: custo de composição por camada mascarada; mitigar com cache do
  resultado mascarado invalidado só quando camada ou máscara mudam.
- **Testes/gate**: pintar/inverter/aplicar máscara, clipping em grupo, round-trip
  `.btpic` e PSD, desempenho numa página A4/300 dpi no Yoga.
- **Tamanho**: ~60–100 KB de código. Runtime: +1 canvas por camada mascarada.

### 1.2 Camadas de ajuste
- **Usuário PS/CSP**: curvas, níveis, matiz/saturação, balanço de cor, preto e
  branco, mapa de gradiente, inverter, posterizar — editáveis para sempre.
- **Desenho**: camada especial `kind:'adjustment'` com parâmetros (não pixels),
  aplicada no render sobre o que está abaixo (ou só na camada recortada, via
  clipping da 1.1), com máscara própria. Operações por pixel em JS com LUT
  (256 entradas por canal) para curvas/níveis/matiz: rápido sem GPU. Diálogo com
  prévia ao vivo e histograma.
- **Depende de**: 1.1 (máscara/clipping).
- **Riscos**: pilha longa de ajustes = render lento; cache por trecho da pilha e
  prévia em resolução reduzida durante o arraste do slider.
- **Testes/gate**: LUT confere com referência, ajuste só na camada recortada,
  ligar/desligar sem perder parâmetros, round-trip `.btpic`.
- **Tamanho**: ~80–140 KB. Runtime: LUT desprezível; cache como na 1.1.

### 1.3 Seleção refinável + máscara rápida
- **Usuário PS/CSP**: expandir/contrair/suavizar (feather), selecionar por cor,
  refinar borda, pintar a seleção como máscara rápida.
- **Desenho**: operações morfológicas sobre o alfa da seleção atual
  (retângulo/laço/varinha já existem), feather por desfoque do alfa; máscara
  rápida é uma camada temporária vermelha editável com pincel.
- **Depende de**: 1.1 ajuda (mesma infraestrutura de máscara).
- **Riscos**: morfologia em seleção gigante; trabalhar só no retângulo envolvente.
- **Testes/gate**: expandir/contrair/feather conferem em forma conhecida;
  máscara rápida vira seleção e volta.
- **Tamanho**: ~40–70 KB.

## Fase 2 — Desenho (o coração do CSP)

### 2.1 Estabilizador de traço
- **Usuário CSP**: linha limpa com a mão tremendo, sobretudo em mesa simples.
- **Desenho**: no motor compartilhado, ao lado da pressão da caneta (1.13.2):
  suavização por média móvel/corda (pull-string) configurável 0–100, com
  prévia do ponto real vs. ponto desenhado; vale para pincel/lápis/borracha e
  pincel de arte, nos três editores. Desligado por padrão em pixel art.
- **Depende de**: nada (pressão já entrou).
- **Riscos**: sensação de atraso; teto de suavização e compensação no fim do traço.
- **Testes/gate**: traço sintético tremido sai suavizado; desligado = idêntico a hoje;
  gate manual na XP-Pen G450S.
- **Tamanho**: ~15–30 KB.

### 2.2 Camada vetorial / caneta Bézier editável
- **Usuário CSP/Illustrator**: corrigir a linha depois de desenhada, espessura
  variável por ponto, apagar só um trecho do vetor.
- **Desenho**: camada `kind:'vector'` guardando traços como polilinhas com
  pressão/largura por ponto (o pincel já captura isso), render rasterizado sob
  demanda com cache; ferramentas: selecionar ponto, mover, apagar trecho,
  ajustar largura. Exporta raster no PSD/PNG e caminho no SVG.
- **Depende de**: 2.1 ajuda (traço limpo), não bloqueia.
- **Riscos**: é a fase mais “formato novo”; versionar no `.btpic` com fallback
  raster para versões antigas abrirem sem quebrar.
- **Testes/gate**: desenhar/mover ponto/apagar trecho, round-trip, exportar SVG,
  arquivo antigo abre.
- **Tamanho**: ~120–200 KB. Runtime: pontos são leves; cache raster por camada.

### 2.3 Réguas de perspectiva e guias de desenho
- **Usuário CSP**: 1/2/3 pontos de fuga guiando o traço; réguas paralela,
  concêntrica, simétrica avançada.
- **Desenho**: réguas como objetos da página (não exportam), traço projeta na
  direção da régua ativa com tolerância; reaproveita simetria atual e a Guia 3D
  para sugerir pontos de fuga.
- **Depende de**: nada; conversa com 2.2.
- **Riscos**: UX de criar/ajustar régua sem poluir; começar por perspectiva.
- **Testes/gate**: traço segue a fuga, desligar volta ao normal, régua não exporta.
- **Tamanho**: ~50–90 KB.

## Fase 3 — Quadrinhos (o que faz usuário de CSP migrar)

### 3.1 Quadros/painéis, balões e retícula
- **Usuário CSP**: moldura de painel cortável, balão com rabinho editável,
  screentone/retícula para sombra de mangá.
- **Desenho**: quadro = pasta com máscara retangular/poligonal editável (usa
  1.1); balão = camada de forma com texto dentro e rabinho arrastável (reusa
  texto editável e onomatopeias); retícula = preenchimento procedural
  (pontos/linhas, ângulo, densidade) como camada de ajuste/padrão (usa 1.2),
  sem pacote de tons.
- **Depende de**: 1.1 e 1.2.
- **Riscos**: texto dentro do balão quebrar feio; medir e avisar, nunca cortar calado.
- **Testes/gate**: cortar painel em diagonal, balão com rabinho, retícula em
  página de mangá, exportar PDF/PNG.
- **Tamanho**: ~120–200 KB, zero asset.

### 3.2 Sub View de referência + Navigator
- **Usuário PS/CSP**: referência fixa ao lado (personagem, paleta), minimapa.
- **Desenho**: painel recolhível com imagem da galeria/projeto, conta-gotas
  direto nela, zoom próprio; Navigator é a miniatura da página com retângulo da
  vista arrastável. Barato e muda o dia a dia.
- **Depende de**: nada.
- **Riscos**: espaço em tela pequena; recolhido por padrão no mobile.
- **Testes/gate**: pegar cor da referência, navegar pelo minimapa, mobile ok.
- **Tamanho**: ~40–70 KB.

## Fase 4 — Fluxo e repetição

### 4.1 Histórico visual com snapshots
- **Usuário PS**: voltar a um estado nomeado, comparar antes/depois.
- **Desenho**: painel de histórico sobre o undo atual, snapshot manual nomeado
  (miniatura + estado), teto configurável com aviso de memória; snapshot guarda
  referência aos canvases com cópia só do que mudar depois (copy-on-write onde der).
- **Depende de**: nada, mas conversa com 1.1/1.2 (estado inclui máscaras/ajustes).
- **Riscos**: memória — é o item mais faminto do plano; teto duro e medidor visível.
- **Testes/gate**: snapshot, voltar, ramificar sem perder o caminho, teto respeitado.
- **Tamanho**: ~50–90 KB de código; runtime é o custo (controlado por teto).

### 4.2 Ações/macros e lote
- **Usuário PS/CSP**: gravar sequência (redimensionar, ajuste, exportar) e aplicar
  em páginas/arquivos.
- **Desenho**: gravar comandos de alto nível já existentes (não cliques crus),
  salvar como ação nomeada, aplicar em página/seleção/lote da galeria com
  relatório do que fez e desfazer do lote quando possível.
- **Depende de**: comandos estáveis das fases 1–3 rendem mais; pode começar simples.
- **Riscos**: ação quebrando no meio do lote; parar, relatar e não gravar metade calado.
- **Testes/gate**: gravar/aplicar em 3 páginas, erro no meio para e relata.
- **Tamanho**: ~70–120 KB.

### 4.3 Objeto inteligente / camada vinculada
- **Usuário PS**: editar a fonte uma vez, atualizar onde foi usada (logo, cenário,
  personagem recorrente da obra).
- **Desenho**: camada `kind:'linked'` apontando para arquivo/projeto da obra ou
  página do próprio `.btpic`; render com cache, aviso quando a fonte muda,
  “editar fonte” abre a origem, “desvincular” vira raster. Encaixa na biblioteca
  de universos/obras que o Studio já tem.
- **Depende de**: 1.1 ajuda (máscara sobre vinculado).
- **Riscos**: fonte movida/apagada — mostrar estado quebrado com caminho, nunca sumir.
- **Testes/gate**: editar fonte reflete, fonte ausente avisa, desvincular preserva pixels.
- **Tamanho**: ~60–110 KB.

## Fase 5 — Acabamento (vistoso, entra por último)

### 5.1 Filtros e efeitos
- **Usuário PS**: desfoque gaussiano/movimento/radial, nitidez, ruído, pixelizar,
  lens flare, filtros artísticos (aquarela, óleo, posterizar, meio-tom).
- **Desenho**: galeria de filtros com prévia, aplicar na camada/seleção ou como
  **filtro inteligente** sobre objeto vinculado/ajuste (reeditável); convolução
  separável para gaussiano, prévia reduzida, cancelar em imagem grande. Lens
  flare e artísticos são procedurais, sem asset.
- **Depende de**: 1.2 (mesma moldura de efeito reeditável) e 4.3 para o modo inteligente.
- **Riscos**: filtro lento em página grande; prévia em escala e progresso/cancelar.
- **Testes/gate**: gaussiano confere com referência, cancelar não grava, prévia fiel.
- **Tamanho**: ~100–180 KB para o conjunto inicial.

### 5.2 Liquify e deformação
- **Usuário PS**: empurrar/inchar/murchar/girar com pincel, malha de deformação,
  marionete simples.
- **Desenho**: campo de deslocamento sobre a camada com prévia ao vivo,
  congelar/descongelar área (máscara da 1.1), reconstruir, aplicar como um undo;
  malha de deformação reaproveita a fatiação do pincel de arte.
- **Depende de**: 1.1 (congelar) ajuda; pincel de arte já deu a base de fatias.
- **Riscos**: desempenho do campo em tempo real; trabalhar em resolução de prévia
  e aplicar em resolução cheia ao confirmar.
- **Testes/gate**: empurrar/inchar conferem, congelado não mexe, cancelar intacto.
- **Tamanho**: ~80–140 KB.

### 5.3 Estilos de camada
- **Usuário PS**: contorno, sombra projetada, brilho interno/externo, relevo,
  sobreposição de cor/gradiente/padrão — editáveis.
- **Desenho**: efeitos por camada calculados no render a partir do alfa
  (distância/desfoque), parâmetros no `.btpic`, prévia ao vivo; exportar PSD
  grava raster com aviso quando o estilo não tem equivalente fiel.
- **Depende de**: 1.1/1.2 (mesma infraestrutura de efeito).
- **Riscos**: relevo convincente é o mais caro; começar por contorno/sombra/brilho.
- **Testes/gate**: contorno/sombra conferem, ligar/desligar, round-trip.
- **Tamanho**: ~70–120 KB.

### 5.4 Mesclagem avançada
- **Usuário PS**: modos de mesclagem que faltam, “blend if” (mesclar por
  luminância), opacidade de preenchimento separada, grupos pass-through/isolados.
- **Desenho**: completar a tabela de modos no compositor, blend-if como curva
  sobre a luminância da camada/base, fill opacity separada da opacidade.
- **Depende de**: 1.1 (compositor já revisitado lá).
- **Riscos**: divergência sutil do Photoshop; documentar onde é aproximação.
- **Testes/gate**: cada modo confere em par de cores conhecido; blend-if suave.
- **Tamanho**: ~40–80 KB.

---

## Ordem sugerida e por quê

0. **Fase 0** (ribbon só compacta + descoberta): limpa a interface antes de
   somar recurso novo, para nenhuma fase seguinte nascer poluindo a tela.
1. **Fase 1** (máscara/clipping → ajuste → seleção): sem isso, todo o resto
   queima pixel e o usuário de Photoshop volta para ele no meio da página.
2. **Fase 2** (estabilizador → vetor → perspectiva): com pressão e multi-touch
   já entregues (1.13.2), é o que fecha a experiência de desenhar.
3. **Fase 3** (quadros/balões/retícula, Sub View/Navigator): o diferencial de
   quadrinhos, reaproveitando a fundação.
4. **Fase 4** (histórico, ações/lote, vinculado): produtividade de quem produz série.
5. **Fase 5** (filtros, liquify, estilos, mesclagem avançada): acabamento
   vistoso sobre uma base que já não destrói nada.

Cada fase entra em lote pequeno, com testes antes/depois, suíte completa,
checklist de clique manual no Windows/Android e as duas perguntas de sempre
antes de qualquer publicação: público? stable?
