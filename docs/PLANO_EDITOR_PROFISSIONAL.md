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
   - **Entregue (lazy load dos editores, 2026-12-19, v1.13.3 privada)**:
     casca inicial com 446 KB de JS (antes 3,21 MB, −86%); imagem/texto/
     vídeo/3D baixam na primeira abertura da aba e VTuber/Lizandra
     (~844 KB) só ao abrir máscara/.btmask/camada VTuber, via
     `ui/lazy_editors.js` (ordem de dependência preservada, erro com
     retry acessível, deep-link/hash/start_tab/galeria/projetos
     enfileirando a chamada); UI com ETag+`no-cache` (revalidação 304).
     Medições e limites no CHANGELOG v1.13.3; gate: sensação no
     Yoga/Windows/Android real.
3. **Medir antes/depois** em hardware modesto (Yoga): tamanho do pacote, tempo de
   abrir a página de referência e memória no pior caso da fase; regressão de
   tamanho/tempo sem justificativa reprova a fase.
4. **Interface sem poluição**: recurso novo entra em menu, menu de contexto ou
   painel sob demanda — não vira botão permanente na toolbar/ribbon por padrão;
   opções avançadas nascem recolhidas; workspace/preset opcional só se a fase
   realmente precisar (e nunca como padrão carregado).

---

## Fase 0 — Ribbon só compacta (entregue na v1.13.3, 2026-12-18)

- **Decisão**: remover a **ribbon expandida** e manter só a compacta. É só a
  ribbon: **todos os menus sanduíche implementados permanecem intactos**
  (moldura externa, ☰ Menu, submenus de contexto).
- **Compensar a descoberta** (o que a expandida dava de graça): tooltip com
  nome + atalho em todo botão da ribbon, rótulo visível ao focar por teclado, e
  avaliar busca de comandos **Ctrl+K** (digitar o nome da ação e executar) —
  se entrar, é painel sob demanda, não barra permanente.
- **Entregue na 1.13.3** (não entrou na 1.13.2): expandida e toggle removidos, sanduíches intactos, tooltip nome+atalho, rótulo no foco por teclado e busca de comandos Ctrl+K sob demanda; gate visual/clique do Fausto pendente.
- **Testes/gate**: nenhum comando some (inventário antes/depois), teclado chega
  em tudo com rótulo, tooltip confere nome+atalho, sanduíches intactos, print
  compacto nos quatro editores, clique manual do Fausto.
- **Tamanho**: negativo — remove CSS/JS da expandida; Ctrl+K, se aprovado,
  ~20–40 KB.

## Fase 1 — Fundação não destrutiva (o coração do Photoshop)

### 1.1 Máscara de camada + clipping mask (entregue na v1.13.3, 2026-12-18 — editor de imagens)
- **Entregue**: máscara em tons de cinza no `.btpic` (branca/preta/da seleção/invertida), pintar com pincel/borracha/spray/balde/gradiente/conta-gotas (simetria/Junta/pressão/toque iguais), inverter/aplicar/descartar/ativar-desativar, Alt+clique ver máscara, miniatura + menu de contexto + botão nas ações da camada (sem toolbar nova), clipping `clipToBelow` sequencial pela alfa mascarado da base (menu/↳/Ctrl+Alt+G), cache mascarado/recortado com teto (40 MP/16 entradas LRU, retângulo sujo no traço), PNG/achatado coerente e PSD importando/exportando máscara (-2) e clipping editáveis (vetorial vira raster; desativada/invertida preservadas). Testes em `tests/test_layer_mask_clipping.py`.
- **Parcial/limites declarados**: animação/vídeo fora deste lote (modelo keyframe próprio); transformação livre e seleção arrastada não movem a máscara (avisa na tela); prévia de forma/flutuante sem máscara; sem máscara em pasta/Guia 3D; gate visual/clique do Fausto e desempenho A4/300 dpi no Yoga pendentes.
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

### 1.2 Camadas de ajuste (entregue na v1.13.3, 2026-12-18 — editor de imagens)
- **Entregue**: os 8 tipos (curvas com editor de pontos + canais, níveis por canal, matiz/saturação + colorir, balanço de cor, preto e branco por pesos de matiz, mapa de gradiente com paradas, inverter, posterizar) como `kind:'adjustment'` com parâmetros no `.btpic` (sem pixels; arquivo antigo abre igual), máscara própria e clipping à base reusando a 1.1, ligar/desligar/opacidade/blend, duplicar/excluir/reordenar/undo, LUT 256/canal onde aplicável, compositor por trechos com cache limitado (40 MP/8 entradas LRU), prévia reduzida no arraste, diálogo com prévia ao vivo + histograma e avançado recolhido, criar por menu de contexto/ações da camada (sem toolbar nova), achatado/PNG/PDF/spread coerentes. PSD: exportar rasterizado com aviso (merged exato, parâmetros não viajam); importar Inverter/Posterizar editáveis, demais pelo raster cacheado. Testes em `tests/test_adjustment_layers.py`.
- **Parcial/limites declarados**: animação/vídeo fora (modelo próprio); Junta com ajuste bloqueada com explicação; mesclar para baixo bloqueado (mesclar visíveis queima); prévia flutuante/forma por cima do composto; preto e branco é aproximação por pesos; gate visual/clique e desempenho A4/300 dpi no Yoga pendentes.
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

### 1.3 Seleção refinável + máscara rápida (entregue na v1.13.3, 2026-12-18 — editor de imagens)
- **Entregue**: seleção raster com alfa (branco, alfa=força) ao refinar/selecionar por cor/entrar na máscara rápida; expandir/contrair, feather (3 box blurs), refino básico (suavizar/contraste/deslocar), selecionar por cor (clique armado ou cor atual, tolerância régua do balde, contíguo/solto, substituir/somar/subtrair/interseção), máscara rápida vermelha (Q/Esc, branco inclui, preto/borracha exclui, simetria/pressão, véu proporcional, round-trip exato), painel 🎯 sob demanda na ribbon existente + menu de contexto do palco (sem toolbar nova), morfologia só no bbox+folga com filtro separável O(n), alfa respeitado por máscara de camada/ajuste (checkbox ao criar ajuste), balde/varinha, gradiente, pincel/borracha/spray, Delete, copiar/cortar, limpar fundo e pincel de arte; undo da seleção com copy-on-write; arrastar/virar/girar levam o raster. Testes em `tests/test_selection_refine.py`.
- **Parcial/limites declarados**: animação/vídeo fora; refino sem detecção de cabelo/franja (básico); formas/texto/clone/pincel de arte ancorados não limitados pela seleção raster; balde/gradiente não pintam na máscara rápida (avisa); seleção não persiste no `.btpic`; gate visual/clique e desempenho A4/300 dpi no Yoga pendentes.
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

### 2.1 Estabilizador de traço (entregue na v1.13.3, 2026-12-18 — três editores)
- **Entregue**: motor compartilhado (`ui/brush_engine.js`) com corda (pull-string) + média móvel curta ou média móvel ponderada, força 0–100 (padrão 25/corda), modo e prévia persistidos (`bt_stroke_stabilizer`) nas opções do pincel existentes (sem toolbar nova); 0 = idêntico ao traço cru, pixel art ignora (imagens: página livre sem papel ≤512; vídeo: palco ≤320), corda em px de tela com teto de atraso (~44 px no 100) e aceleração em movimento rápido, 1º ponto no lugar real, compensação ao soltar até o ponto real no mesmo undo, prévia real vs desenhado só no palco. Pincel/lápis/borracha/spray/clone/pincel de arte, máscara de camada e máscara rápida, simetria/Junta/pressão/toque; 3D em Textura UV e Traços 3D (arte fora, costuras UV). Testes em `tests/test_stroke_stabilizer.py`.
- **Parcial/limites declarados**: heurística de pixel art por tamanho/papel (sem modo explícito no app); gate manual na XP-Pen G450S e sensação no Yoga pendentes.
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

### 2.2 Camada vetorial / caneta Bézier editável (entregue na v1.13.3, 2026-12-18 — editor de imagens)
- **Entregue**: camada `kind:'vector'` com traços-polilinha `[x, y, largura, pressão, cor, alfa]` por ponto, capturados de pincel/lápis com estabilizador/pressão/simetria/Shift (prévia, um undo, Esc/2º dedo cancelam); canvas da camada como cache raster versionado e preguiçoso (abrir usa o raster do arquivo, editar re-renderiza só o retângulo sujo; tetos 2.000 traços/200 mil pontos), reaproveitando máscara/clipping/ajuste/compositor/achatado. Criar por menu de contexto/ações da camada (sem toolbar nova); borracha apaga trecho partindo o traço; Editar pontos (menu/duplo clique, painel sob demanda) seleciona/move nó, ajusta largura de ponto/traço, apaga ponto/traço e alterna suavização **Catmull-Rom → Bézier cúbica** (render e SVG). Duplicar/excluir/reordenar/undo comuns; virar/girar/recortar/redimensionar/Junta transformam e recortam pontos (dobra parte o traço; vetor sobre raster com pixels na Junta bloqueia com explicação). `.btpic` versionado com fallback raster (antiga abre o raster, arquivo antigo abre igual, futura cai para o raster; validação espelhada em `btpic.py`). PNG/PDF achatam; PSD rasteriza com aviso/nome; SVG no modal existente ganha modo de caminhos reais (contorno preenchido, largura variável, cor/alfa por ponto) com demais camadas em PNG por trecho; mesclar rasteriza com aviso. Testes em `tests/test_vector_layer.py`.
- **Parcial/limites declarados**: sem alças Bézier independentes (nós = pontos da polilinha, curva derivada); ponta customizada/macia/spray/clone/forma/texto/balde/gradiente/pincel de arte não viram vetor (guardas avisam; colar nasce em raster acima; aplicar máscara bloqueado); seleção não limita o traço vetorial; vetor com máscara/clipping/quadro, ajuste acima ou blend raster rasteriza no SVG (nomes no aviso); animação/vídeo fora (modelo próprio); gate visual/clique e desempenho A4/300dpi no Yoga pendentes. Tamanho medido: `ui/pixel_editor.js` +~63 KB de fonte (estimativa da fase era 120–200 KB com testes/docs).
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

### 2.3 Réguas de perspectiva e guias de desenho (entregue na v1.13.3, 2026-12-18 — editor de imagens)
- **Entregue**: réguas como objetos da página (`page.rulers` versionado no `.btpic`, omitido vazio, validação espelhada em `btpic.py`; nunca camada — overlay só no palco, fora de achatado/miniatura/PNG/PDF/PSD/SVG), perspectiva 1/2/3 fugas (1 soma horizontal/vertical, 2 soma vertical, 3 usa a 3ª fuga), paralela (ângulo) e concêntrica (raio fixo); simétrica avançada = simetria existente apontada no painel, sem duplicar espelho. Snap estilo CSP: direção inicial escolhe a guia mais próxima dentro da tolerância (2–60°, padrão 30°) e trava; fora dela, traço livre; força 0–100 mistura mão/projeção, desligar (geral/régua/força 0) volta ao normal. Pincel/lápis/borracha/spray/clone/máscara/máscara rápida/vetor (desenhar+apagar trecho)/pincel de arte/ponta da Linha, depois do estabilizador, com simetria/pressão/toque; Shift reto manda, Junta suspende como a simetria. Painel sob demanda (ribbon de Vista + menu de contexto, Esc fecha, sem toolbar nova), até 12 réguas/página, arrastar fugas/horizonte/centro com o painel aberto (fechado não rouba desenho), sugestão de fugas da câmera da Guia 3D (ortográfica avisa), overlay leve sem canvas extra, herança/cópia/transformação com a página e metadados de página não visitada preservados ao salvar. Testes em `tests/test_perspective_rulers.py`. Tamanho medido ≈60 KB com testes/docs (estimativa da fase: 50–90 KB).
- **Parcial/limites declarados**: animação/vídeo fora; alças da Linha pendente, polígono/laço/formas/texto/balde/gradiente não guiados; edição de régua fora do undo de camadas (como a simetria); gate visual/clique e sensação XP-Pen/Yoga pendentes.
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

### 3.1 Quadros/painéis, balões e retícula (entregue na v1.13.3, 2026-12-19 — editor de imagens)
- **Entregue**: quadro = pasta com `panelPoly` editável + `panelFrame` (espessura/cor) reusando o recorte/moldura existentes — criar por menu/contexto/ações da camada, painel sob demanda arrasta vértices/quadro, duplo clique insere vértice, Alt+clique remove, **corte diagonal ↘/↗** duplicando filhas recortadas complementarmente com respiro, vazar/ocultar moldura; balão `kind:'balloon'` (6 formas, rabinho arrastável com curva/bolhinhas, texto editável medido/quebrado por largura, fonte encolhe até o mínimo e overflow **avisa e desenha tudo, nunca corta calado**); retícula `kind:'tone'` procedural zero asset (pontos/linhas/cruz/grade, ângulo/espaçamento/densidade) limitada por máscara/clipping/quadro. Parâmetros + raster de fallback no `.btpic` (antiga abre o raster, arquivo antigo abre igual; validação em `btpic.py`), cache raster lazy p/ máscara/clipping/ajuste/compositor/achatado/PNG/PDF, PSD rasteriza com aviso, SVG caminho+texto/`<pattern>` (máscara/clipping/quadro/blend rasteriza nomeando), mesclar com aviso, undo/duplicar/transformações/Junta coerentes (conflito dos dois lados bloqueado). Testes em `tests/test_comic_panels_balloons_tone.py`. Tamanho medido ≈95 KB com testes/docs (estimativa da fase: 120–200 KB).
- **Complemento entregue (v1.13.3 privada, 2026-12-19 — confirmado pelo Fausto)**: retícula personalizada — usuário sobe imagem própria como tone/padrão reutilizável. Biblioteca própria do usuário no servidor (pasta `patterns/`, `/api/patterns`, espelho da biblioteca de pontas mas separada p/ não poluir pontas com imagem em cores; reserva `localStorage` sem servidor; lazy, só ao abrir o diálogo; teto 200 itens, sem asset embutido). Importar de arquivo (múltiplo), Galeria ou projeto/obra (listas da Sub View), reduzindo na importação ao tile (máx. 512×512 px / 512 KB PNG, encolhe até caber e avisa); nomear/renomear, duplicar, excluir, exportar/importar pacote `.bttone.json`. Aplicar como camada `kind:'tone'` `pattern:'custom'` com escala (5–800%), rotação, opacidade da retícula e offset, além dos procedurais (que ganharam opacidade/offset no diálogo); limitar por seleção atual (vira máscara ao aplicar, um undo), máscara, clipping ou quadro. **`.btpic`: tile reduzido EMBUTIDO** (tetos duros 512px/512KB validados em `btpic.py`) + raster de fallback já existente — abre e continua editável sem a biblioteca/outra máquina, sem inflar; custom sem tile válido volta ao raster, nunca inventa padrão. Cache LRU de tiles decodificados (8), decode lazy (raster atual preservado até decodificar), SVG `<pattern>` com `<image>` do tile, painel sob demanda no diálogo existente sem toolbar nova, sanduíches intactos. Editor de imagens apenas; animação/vídeo/3D fora (declarado). Testes em `tests/test_tone_custom_patterns.py`.
- **Parcial/limites declarados**: animação/vídeo fora; corte diagonal duplica filhas (lados independentes depois); texto do balão sem rich-text por trecho; gate visual/clique e desempenho A4/300dpi no Yoga pendentes.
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

### 3.2 Sub View de referência + Navigator (entregue na v1.13.3, 2026-12-19 — editor de imagens)
- **Entregue**: painel recolhível sob demanda (ribbon de Vista + menu de contexto, Esc fecha, sem toolbar nova), recolhido por padrão e sempre recolhido ao abrir no mobile/tela pequena (≤820 px); Sub View com imagem da Galeria/projetos-obras/arquivo/retrato da página, busca com teto de lista, zoom/pan próprios e conta-gotas direto nela (clique Cor 1, Alt+clique Cor 2), referência em canvas com teto 1280 px/~1,6 MP lazy (fonte maior reduzida com aviso); Navigator miniatura da página ativa (teto 320 px, mesmo achatado da miniatura da faixa, debounce só com painel aberto) com retângulo da vista arrastável; preferências em `localStorage` (`bt_ed_refnav`, fonte galeria/projeto recarrega lazy; arquivo/retrato não persistem); teclado/foco/aria nas duas vistas. Testes em `tests/test_subview_navigator.py`. Tamanho medido ≈52 KB com testes/docs (estimativa da fase: 40–70 KB).
- **Parcial/limites declarados**: animação/vídeo fora (modelo próprio); conta-gotas lê a referência reduzida ao teto; retrato da página não acompanha a edição; dupla mostra só a página ativa e vista girada tem retângulo aproximado; gate visual/clique no Yoga/Android pendente (headless desktop/mobile conferido).
- **Usuário PS/CSP**: referência fixa ao lado (personagem, paleta), minimapa.
- **Desenho**: painel recolhível com imagem da galeria/projeto, conta-gotas
  direto nela, zoom próprio; Navigator é a miniatura da página com retângulo da
  vista arrastável. Barato e muda o dia a dia.
- **Depende de**: nada.
- **Riscos**: espaço em tela pequena; recolhido por padrão no mobile.
- **Testes/gate**: pegar cor da referência, navegar pelo minimapa, mobile ok.
- **Tamanho**: ~40–70 KB.

## Fase 4 — Fluxo e repetição

### 4.1 Histórico visual com snapshots (entregue na v1.13.3, 2026-12-19 — editor de imagens)
- **Entregue**: painel recolhível sob demanda sobre o undo atual (ribbon de Vista + menu de contexto, Esc fecha, sem toolbar nova; recolhido por padrão e sempre recolhido ao abrir no mobile ≤820 px) com contagem desfazer/refazer, snapshot manual nomeado por página (miniatura + estado completo: camadas, máscaras, clipping, ajustes, vetor, balão, retícula, quadro, texto, Guia 3D, seleção/máscara rápida, simetria e réguas), **copy-on-write** de canvas/máscara (criar não duplica a página; detach só da camada ativa no `pushUndo`, dos renders paramétricos e do mesclar para baixo), voltar **ramificando sem perder o caminho** (estado atual entra no Ctrl+Z em COW, snapshots intactos), teto configurável (nº/MB, teto duro 50/512 MB, padrão 12/192 MB) com **medidor visível** (canvas retido compartilhado conta uma vez), despejo do mais velho não fixado (📌 fixa) sempre com aviso nomeado e recusa explicada quando não cabe, renomear/apagar/limpar, preferências em `localStorage` (`bt_ed_history`), liberação ao apagar a página/abrir documento/página nova. Testes em `tests/test_history_snapshots.py`. Tamanho medido ≈44 KB com testes (estimativa da fase: 50–90 KB); conferido em Chromium headless (desktop/mobile recolhido, pixel vermelho→azul→voltar vermelho→Ctrl+Z azul→refazer vermelho→verde→voltar vermelho, teto despejando com aviso).
- **Parcial/limites declarados**: snapshot é só da sessão — **não persiste no `.btpic`** (pesado no arquivo; declarado no painel); animação/vídeo fora (modelo próprio); na Junta guardar/voltar bloqueados com aviso (estado é por página; desuna para usar); estimativa de bytes é RGBA por canvas retido (navegador pode comprimir/otimizar por dentro); gate visual/clique e memória A4/300dpi no Yoga pendentes.
- **Usuário PS**: voltar a um estado nomeado, comparar antes/depois.
- **Desenho**: painel de histórico sobre o undo atual, snapshot manual nomeado
  (miniatura + estado), teto configurável com aviso de memória; snapshot guarda
  referência aos canvases com cópia só do que mudar depois (copy-on-write onde der).
- **Depende de**: nada, mas conversa com 1.1/1.2 (estado inclui máscaras/ajustes).
- **Riscos**: memória — é o item mais faminto do plano; teto duro e medidor visível.
- **Testes/gate**: snapshot, voltar, ramificar sem perder o caminho, teto respeitado.
- **Tamanho**: ~50–90 KB de código; runtime é o custo (controlado por teto).

### 4.2 Ações/macros e lote (entregue na v1.13.3, 2026-12-19 — editor de imagens)
- **Entregue**: painel recolhível sob demanda (ribbon de Vista + menu de contexto, Esc fecha, sem toolbar nova; recolhido por padrão e sempre recolhido ao abrir no mobile ≤820 px) com ação nomeada de comandos de alto nível existentes — redimensionar (exato/%/encaixar, escala desenho ou só tela), girar 90°, espelhar camada, recortar para seleção, inverter (camada/todas), camada de ajuste com parâmetros/opacidade/blend/máscara da seleção, filtros & cores, remover fundo dos cantos, nova/duplicar/renomear camada, opacidade/mesclagem, seleção (tudo/limpar/expandir/contrair/feather) e exportar PNG (cópia na Galeria/baixar) — nunca cliques crus. Gravação pelos comandos estáveis da UI (ajuste grava parâmetros finais do diálogo; opacidade coalesce) e montagem manual passo a passo (ligar/desligar, reordenar, apagar). Aplicar em página atual/páginas selecionadas (Ctrl+clique)/todas/lote da Galeria (selecionadas lá) com relatório por página/arquivo; cada página/arquivo é transacional (snapshot profundo, um Ctrl+Z por ação na página; erro restaura aquela página, não salva aquele arquivo, para o lote e relata feitos/restantes) e **Desfazer lote** volta os concluídos. Galeria: cópias com sufixo por padrão (original intacto; desfazer apaga cópias), sobrescrever só com confirmação + backup na Galeria antes de cada arquivo (desfazer restaura do backup); `.btpic` multipágina recebe em todas as páginas e só salva se todas passarem; documento aberto preservado (páginas/camadas/undo/snapshots). Persistência em `localStorage` (`bt_ed_actions_v1`, tetos 50/100) + exportar/importar `.btaction.json`; painel de fora baixa o editor lazy. Testes em `tests/test_actions_batch.py`. Tamanho medido ≈92 KB com testes/docs (estimativa da fase: 70–120 KB); conferido em Chromium headless desktop/mobile 16/16 (gravar, 3 páginas, desfazer, erro com rollback, lote galeria em cópias + desfazer).
- **Parcial/limites declarados**: conjunto seguro inicial (pintura/cliques, mesclar, texto, transformação livre não gravam); ações não sincronizam com o servidor (localStorage + arquivo); exportar-baixar em lote de páginas pode esbarrar no bloqueio de downloads múltiplos (avisado); no lote da Galeria o passo exportar é atendido pelo salvamento do lote; Junta bloqueada com aviso; animação/vídeo fora; gate visual/clique no Yoga/Android pendente.
- **Usuário PS/CSP**: gravar sequência (redimensionar, ajuste, exportar) e aplicar
  em páginas/arquivos.
- **Desenho**: gravar comandos de alto nível já existentes (não cliques crus),
  salvar como ação nomeada, aplicar em página/seleção/lote da galeria com
  relatório do que fez e desfazer do lote quando possível.
- **Depende de**: comandos estáveis das fases 1–3 rendem mais; pode começar simples.
- **Riscos**: ação quebrando no meio do lote; parar, relatar e não gravar metade calado.
- **Testes/gate**: gravar/aplicar em 3 páginas, erro no meio para e relata.
- **Tamanho**: ~70–120 KB.

### 4.3 Objeto inteligente / camada vinculada (entregue na v1.13.3, 2026-12-19 — editor de imagens)
- **Entregue**: camada `kind:'linked'` + `linkSource` (não confundir com `l.linked` 🔗 de quadrinhos) apontando para Galeria (`.btpic` anexo com escolha de página), arquivo de projeto/obra (imagem/`.btpic`; PSD/ORA/KRA/XCF/LIP/TIF/TGA pela imagem mesclada) ou outra página do próprio documento (recursivo direto bloqueado; vinculada dentro da página-fonte entra pelo fallback, sem cadeia). Canvas da camada = cache raster + **fallback portátil no `data_url`** (versão antiga abre o raster; inválido/futuro segue raster), então máscara/clipping/ajuste/compositor/achatado/PNG/PDF reusam o caminho raster. Entrada sob demanda (🧩+ nas ações da camada, menu de contexto, duplo clique; barra do objeto ao selecionar; sem toolbar/ribbon nova, sanduíches intactos): arrastar corpo/canto no palco, Posição… (x/y/largura/altura/rotação/espelho/autoUpdate), ↻ Atualizar, ⛓ Trocar fonte, Desvincular (vira raster, Ctrl+Z desfaz). Verificação preguiçosa (abrir mostra fallback; página ativa verifica em seguida, troca de página e foco da janela com throttle; meta antes do conteúdo): fonte mudou avisa (status + selo ⚠) e atualiza sozinha se `autoUpdate`, senão espera Atualizar; **fonte movida/apagada = ⛓‍💥 quebrado com caminho completo e raster preservado, nunca some**. Editar fonte: página troca de página; externa abre em sessão segura (hospedeiro guardado via captura de documento, Concluir salva de volta Galeria/projeto com backup e atualiza, Descartar volta sem salvar); formato de outro programa declarado (edita lá, mudança detectada). Guardas raster com explicação (pintar/filtro/inverter/remover fundo/cor/aplicar máscara/transformação livre/ações), virar/girar/redimensionar/recortar levam a posição, mesclar/PSD/SVG rasterizam com aviso/nome, Junta bloqueada com explicação. Servidor `/api/linked-source` (meta/conteúdo): Galeria por dono, projeto só local/admin **e** dentro das raízes vinculadas visíveis com realpath (symlink para fora não atravessa), teto 64 MB; cache de fontes decodificadas LRU com teto (40 Mpx/8, lado 8192, redução avisada). Testes em `tests/test_linked_layer.py` (21); tamanho medido ≈88 KB de código + ≈16 KB de testes (estimativa da fase: 60–110 KB); conferido em Chromium headless desktop/mobile (criar da Galeria, painel, máscara, fonte apagada quebrada com caminho, desvincular, modal mobile sem estourar).
- **Parcial/limites declarados**: Junta não atravessa vínculo; editar fonte dentro só salva de volta em PNG/JPG/WebP/`.btpic` (demais formatos no programa de origem); fonte de projeto fora das raízes vinculadas não resolve (vincule a pasta à obra); animação/vídeo/3D fora; gate visual/clique no Yoga/Windows/Android pendente.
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

### 5.1 Filtros e efeitos — **entregue na 1.13.4 privada (2026-12-19)**
- **Entregue**: galeria com prévia (miniaturas lazy, cache teto 32) e prévia
  grande reduzida com parâmetros escalados; aplicar na camada/máscara
  limitado por seleção (alfa/feather) e máscara opcional, um undo, job em
  faixas com progresso/cancelar (cancelar não grava nem muta a entrada);
  filtro inteligente `kind:'smartfilter'` reeditável sobre o composto
  (vinculada/ajuste/vetor/balão/retícula inclusos), com máscara, recorte
  (entrada = só o trecho recortado, mistura por delta premultiplicado),
  opacidade e mesclagem; gaussiano separável premultiplicado, movimento,
  radial, nitidez unsharp, ruído determinístico, pixelizar, lens flare,
  aquarela, óleo Kuwahara, posterizar e meio-tom — tudo procedural.
  `.btpic` com parâmetros + raster de reserva (antiga abre a arte;
  inválido/futuro segue raster); PSD/SVG rasterizados com aviso/nome;
  comando `filter_effect` nas ações/macros; virar/girar/recortar/
  redimensionar transformam os parâmetros.
- **Parcial/limites declarados**: Junta e mesclar-para-baixo bloqueados com
  explicação (mesclar visíveis queima); blend de filtro recortado é
  calculado contra o trecho, não contra o fundo (aproximação); animação/
  vídeo/3D fora; gate visual/clique e desempenho A4/300 dpi no Yoga
  pendentes do Fausto.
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

### 5.2 Liquify e deformação — **entregue na 1.13.4 privada (2026-12-19)**
- **Entregue**: painel sob demanda (ações da camada, menu de contexto,
  botão no modal Filtros & Cores; sem toolbar/ribbon nova, sanduíches
  intactos, avançado recolhido) com campo de deslocamento sobre a
  camada/máscara em edição e prévia reduzida ao vivo (só o retângulo
  sujo redesenha, buffer reutilizável); pincel empurrar/inchar/
  murchar/girar (sentido configurável)/reconstruir, tamanho/força/
  pressão, segurar continua, teclas 1–7 e `[`/`]`; congelar/
  descongelar com plano próprio que nasce da máscara da 1.1 (onde ela
  oculta, congelado) sem mutá-la; malha de pontos 3–7 por eixo
  (arrasto + setas) gerando o mesmo campo por interpolação bilinear,
  gelo compartilhado entre pincel e malha; seleção (alfa/feather) e
  máscara limitando a mistura final; aplicar em resolução cheia em
  faixas com progresso/cancelar (cancelar não grava nem empilha
  undo), um undo; campo com teto de 2 milhões de células (~18 MB)
  mesmo em A4/300 dpi; amostragem bilinear premultiplicada.
  Testes em `tests/test_liquify.py`; tamanho medido ≈44 KB de código
  + ≈16 KB de testes; Chromium headless desktop/mobile conferido.
- **Parcial/limites declarados**: marionete simples não entrou;
  a fatiação do pincel de arte (ao longo de caminho) não coube numa
  malha 2D — a malha reaproveita o campo, não a fatiação; camada
  editável/vinculada recusa com explicação (rasterizar cópia ou
  deformar a máscara); animação/vídeo/3D fora; gate visual/clique e
  desempenho A4/300 dpi no Yoga pendentes do Fausto.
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

### 5.3 Estilos de camada — **entregue na 1.13.4 privada (2026-12-19)**
- **Entregue**: painel sob demanda (ações da camada, menu de
  contexto, botão fx na linha da camada, botão no modal Filtros &
  Cores; sem toolbar/ribbon nova, sanduíches intactos, efeito
  recolhido) com prévia ao vivo reduzida e um undo por edição
  confirmada (cancelar restaura sem empilhar undo); contorno
  fora/centro/dentro, sombra projetada (distância/ângulo/
  desfoque/expansão), brilho externo/interno, relevo interno/
  externo/em relevo (gradiente do alfa borrado contra a luz) e
  sobreposição de cor/gradiente/padrão procedural — tudo a partir
  do alfa já mascarado/recortado, liga/desliga geral e por efeito
  sem perder parâmetros. Cálculo no retângulo envolvente do alfa
  + margem (planos de 1 byte/px), resultado no LRU com teto da
  1.1; ajuste/filtro inteligente acima enxergam o composto
  estilizado. `.btpic` com parâmetros + raster já estilizado de
  reserva (antiga abre a arte) + fonte sem estilo (esta versão
  não queima duas vezes); PSD/SVG rasterizados com aviso/nome;
  mesclar queima o estilo da de cima (o da de baixo continua,
  como no PS); virar/girar/redimensionar levam ângulos/tamanhos.
  Testes em `tests/test_layer_styles.py`; tamanho medido ≈43 KB
  de código + ≈15 KB de testes.
- **Parcial/limites declarados**: ajuste/filtro inteligente/
  pasta/Guia 3D não levam estilo (sem alfa próprio, recusa com
  explicação); reserva `.btpic`/PSD reaplica máscara/recorte por
  cima do raster estilizado (sombra fora do recorte pode ser
  cortada neles; o achatado continua exato); clipping de ajuste
  sobre base estilizada usa o alfa do conteúdo, não o do efeito;
  Junta com estilo bloqueada com explicação; comando gravável em
  ações/macros não entrou; animação/vídeo/3D fora; gate visual/
  clique e desempenho A4/300 dpi no Yoga pendentes do Fausto.
- **Usuário PS**: contorno, sombra projetada, brilho interno/externo, relevo,
  sobreposição de cor/gradiente/padrão — editáveis.
- **Desenho**: efeitos por camada calculados no render a partir do alfa
  (distância/desfoque), parâmetros no `.btpic`, prévia ao vivo; exportar PSD
  grava raster com aviso quando o estilo não tem equivalente fiel.
- **Depende de**: 1.1/1.2 (mesma infraestrutura de efeito).
- **Riscos**: relevo convincente é o mais caro; começar por contorno/sombra/brilho.
- **Testes/gate**: contorno/sombra conferem, ligar/desligar, round-trip.
- **Tamanho**: ~70–120 KB.

### 5.4 Mesclagem avançada — **entregue na 1.13.4 privada (2026-12-19)**
- **Entregue**: tabela completa de **27 modos** (entram Dissolver,
  Superexposição linear, Cor mais escura/clara, Luz vívida/linear/
  de pino, Mistura dura, Subtrair e Dividir) no seletor do painel,
  no diálogo **◑ Mesclagem** (ações da camada e menu de contexto;
  sem toolbar/ribbon nova, sanduíches intactos), nas propriedades
  da camada e nas ações/macros (comando novo **Preenchimento**);
  modo nativo do canvas continua no caminho rápido, modo novo ou
  blend-if compõe **por pixel** (alfa W3C) coerente com máscara,
  clipping, ajuste, filtro inteligente e estilo. **Blend-if** por
  luminância Rec.709 desta camada e do que está abaixo, quatro
  pares início/fim com **rampa suave** (smoothstep; par igual =
  corte seco; slider dividido empurra o outro extremo), seção
  recolhível no diálogo, prévia ao vivo reduzida e um undo por
  edição (cancelar restaura). **Fill opacity** separada: slider
  Preenchimento no painel e no diálogo; com estilo fx escala só o
  conteúdo (sombra/brilho/contorno/relevo/sobreposição ficam, como
  no PS), em ajuste/filtro escala a força do efeito. **Grupos**:
  pass-through (padrão histórico — filhas mesclam com o que está
  abaixo, ajuste dentro afeta abaixo) e isolado (filhas compõem
  num buffer próprio e a pasta entra com modo/opacidade/fill/
  blend-if dela; escolher modo não-Normal, fill <100% ou blend-if
  na pasta promove a isolado). `.btpic` grava `fillOpacity`/
  `blendIf`/`groupMode` só quando fogem do padrão (arquivo antigo
  abre igual; validação espelhada em `btpic.py`). **PSD** mapeia
  nativamente: chaves dos 27 modos + `pass` (pass-through), fill
  em `iOpa`, blend-if em blending ranges (composite gray
  origem/destino) — exporta e importa editável, com aviso quando
  o blend-if importado era por canal (mantém o cinza composto);
  ajuste/filtro continuam rasterizados com aviso, com fill/
  blend-if/dissolve queimados no raster. SVG rasteriza camada com
  mesclagem avançada nomeando no aviso. Caches existentes com teto
  (trechos 40 MP/8, mascarado/estilizado 40 MP/16) ganham as
  chaves novas; nenhum cache novo sem teto. Testes em
  `tests/test_advanced_blending.py` (pares de cores conhecidos de
  cada modo novo, cores neutras, rampa blend-if suave/monótona/
  corte seco, dissolve determinístico, compositor por pixel, fill
  x estilo, espelho `.btpic`, round-trip PSD dos 27 modos + fill/
  blend-if/pass-through, fiação); conferido em Chromium headless
  desktop/mobile (diálogo, aplicar Luz vívida + fill 50 +
  blend-if 20/120, mobile sem overflow).
- **Aproximações vs Photoshop (declaradas)**: luminância Rec.709
  (a interna do PS pode divergir sutilmente); Dissolver é
  determinístico por hash de posição (estável entre renders/
  exportações, em vez de sorteio novo; na prévia reduzida o padrão
  muda de resolução); Cor mais escura/clara escolhem o pixel
  inteiro pela soma dos canais RGB; matiz/saturação/cor/
  luminosidade no caminho por pixel usam HSL (pode diferir
  sutilmente do canvas/PS); blend-if “abaixo” sobre base
  transparente usa o RGB acumulado mesmo com alfa zero; grupo
  isolado compõe como unidade na posição do cabeçalho (camada
  externa intercalada entre filhas não mantém a ordem visual de
  um grupo contíguo do PS); subpasta dentro de pasta no PSD segue
  a limitação pré-existente (só filhas diretas); Guia 3D com modo
  novo/blend-if cai para modo nativo/Normal (3D fora desta fase);
  versão antiga abrindo `.btpic` novo ignora as chaves novas —
  modo novo pode cair para Normal e fill/blend-if/isolado não têm
  raster de reserva próprio, então a aparência pode divergir nela.
- **Parcial/limites**: gate visual/clique e desempenho A4/300 dpi
  no Yoga e conferência do PSD (blend-if/fill/grupo) no
  Photoshop/Krita/GIMP pendentes do Fausto.
- **Usuário PS**: modos de mesclagem que faltam, “blend if” (mesclar por
  luminância), opacidade de preenchimento separada, grupos pass-through/isolados.
- **Desenho**: completar a tabela de modos no compositor, blend-if como curva
  sobre a luminância da camada/base, fill opacity separada da opacidade.
- **Depende de**: 1.1 (compositor já revisitado lá).
- **Riscos**: divergência sutil do Photoshop; documentar onde é aproximação.
- **Testes/gate**: cada modo confere em par de cores conhecido; blend-if suave.
- **Tamanho**: ~40–80 KB (estimativa; snapshot sem diff medível).

> **Plano completo (2026-12-19)**: com a 5.4, as Fases 0–5 estão
> entregues na 1.13.4 privada. Restam os gates manuais do Fausto
> (clique/sensação no Yoga/Windows/Android, desempenho A4/300 dpi,
> conferência PSD em Photoshop/Krita/GIMP) e as duas perguntas de
> sempre antes de qualquer publicação: público? stable?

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
