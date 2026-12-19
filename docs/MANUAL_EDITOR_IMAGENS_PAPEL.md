# 📄 Manual — Papel, DPI, Sangria, Marcações, Multipágina, PDF e Simetria (Editor de Imagens)

Guia das funções de impressão e multipágina do **Editor de Imagens** (v1.10.0): presets de papel em milímetros, DPI, sangria, marcações de impressão, várias páginas por arquivo `.btpic` v2, capa separada, PDF com brochura e modelos de quadrinhos que se adaptam ao papel.

> **Sobre os prints:** os diagramas abaixo foram gerados a partir dos valores reais do código. Os prints da interface ainda precisam ser recapturados no Windows — cada seção traz um marcador `[PRINT: ...]` dizendo exatamente o que fotografar. Não use um print de outra versão no lugar: a régua, a faixa de páginas e o diálogo de exportação mudaram nesta versão.

> **Acesso rápido dentro do editor:** no Editor de Imagens, botão **📖 Manual Papel & Impressão** na barra superior (ao lado de **📦 Exportar / Salvar...**), ou **📖 Guia** no topo do Studio → cartão *Papel, Sangria & Multipágina*. O resumo rápido também abre em modal pelo mesmo botão do editor.

---

## 1. Papel: o milímetro é o mestre

> [PRINT: seletor de papel e DPI — abrir o Editor de Imagens, aba "🖼 Tela & Visão", fotografar o trecho Papel / Orientação / DPI / "A4 · 210×297 mm → 1240×1754 px @ 150 dpi"]

- **Onde:** aba **🖼 Tela & Visão**, seção **📄 Papel & DPI** (recolhível, começa aberta).
- **Presets (retrato, sem offset):**

  | Papel | mm (largura × altura) | px @ 150 dpi |
  |---|---|---|
  | A3 | 297 × 420 | 1754 × 2480 |
  | A4 | 210 × 297 | 1240 × 1754 |
  | A5 | 148 × 210 | 874 × 1240 |
  | Ofício | 216 × 330 | 1276 × 1949 |
  | Livre (px) | — | tamanho digitado em **Tela** |

- **A conta é sempre `px = mm / 25,4 × DPI`.** O milímetro manda: trocar o papel ou o DPI redimensiona a página ativa para o tamanho em pixels correspondente. A linha abaixo dos seletores mostra o resultado, ex.: `A4 · 210×297 mm → 1240×1754 px @ 150 dpi`.
- **Orientação:** **Retrato** ou **Paisagem** — em paisagem, largura e altura trocam de lugar (A4 paisagem = 297 × 210 mm).
- **Passo a passo:**
  1. Abra ou crie a imagem no Editor de Imagens.
  2. Em **🖼 Tela & Visão**, escolha o papel em **Papel**.
  3. Escolha **Retrato** ou **Paisagem** em **Orientação**.
  4. Confira o tamanho em pixels na linha `#ed-paper-info` antes de desenhar.
- **Atenção:** trocar o papel depois de desenhar redimensiona a tela — textos e balões fora da nova Caixa de Desenho **não** são cortados, mas o editor avisa para revisar a posição deles.

---

## 2. DPI: 72, 150, 300 ou personalizado

> [PRINT: seletor de DPI — mesmo trecho da seção 1, com o seletor aberto mostrando 72 / 150 / 300 / Personalizado]

- **Onde:** seção **📄 Papel & DPI**, seletor **DPI** (padrão **150**).
- **O que muda:** o DPI define quantos pixels vale cada milímetro. O mesmo A4 vira 595×842 px a 72 dpi, 1240×1754 px a 150 dpi e 2480×3508 px a 300 dpi.
- **Quando usar cada um:**
  - **72 dpi** — rascunho rápido, teste de layout, tela.
  - **150 dpi** — padrão de trabalho do Studio: bom equilíbrio entre qualidade e peso.
  - **300 dpi** — arte-final para impressão.
  - **Personalizado** — qualquer valor de **36 a 600 dpi** (digite no campo que aparece ao lado).
- **Passo a passo:**
  1. Escolha o DPI **antes** de começar a desenhar, de preferência junto com o papel.
  2. Para a exportação final, o DPI pode ser trocado de novo no diálogo de exportação (ver seção 7) sem mexer no original.
- **Dica:** DPI é por página — cada página do arquivo pode ter seu próprio papel, orientação e DPI.

---

## 3. Sangria: a arte vaza para fora do corte

> [PRINT: sangria ligada — A4 com sangria 3 mm: fotografar o palco com a faixa magenta fora da linha de corte visível e o campo "3 mm" na seção "✂️ Sangria & Marcações"]

- **Onde:** seção **✂️ Sangria & Marcações**, checkbox **Sangria** + campo em **mm**.
- **Padrão: 3 mm.** Opções rápidas **3** e **5 mm** (digite outro valor no campo) e personalizado de **0 a 10 mm**, passo de **0,5 mm**.
- **O que acontece:** com a sangria ligada, a tela vira **papel + 2× sangria** em cada direção — ex.: A4 com 3 mm vira 216×303 mm de tela, e a linha de corte (210×297 mm) fica desenhada por dentro. O desenho pode (e deve) vazar até a borda da tela: o que passar do corte é o que garante que não fique filete branco depois do refilo.
- **Passo a passo:**
  1. Marque **Sangria** e ajuste os **mm** (3 mm resolve quase tudo).
  2. Estenda fundos, cores e imagens até a borda da tela, por cima da linha de corte.
  3. Mantenha texto e balões dentro da Caixa de Desenho (seção 4).
- **Atenção:** a sangria **não** sai na exportação final — o PDF/PNG sai cortado no tamanho do papel. Para conferir a sangria no arquivo, exporte uma **prova** (seção 7).

---

## 4. Marcações: régua, corte, Caixa de Desenho e numeração

![Geometria da sangria e das marcações — A4 @ 150 dpi](img/18-sangria-marcacoes.svg)

- **Onde:** seção **✂️ Sangria & Marcações**, checkbox **Marcações**.
- **O que aparece (só na tela, como camada de referência):**
  - **Régua milimetrada nos 4 lados**, com origem **0 na linha de corte** — a sangria aparece em milímetros negativos. Tiques a cada 1 mm, rótulos a cada 10 mm.
  - **Linha de corte** (tracejado magenta): o retângulo exato do papel.
  - **Marcas de corte nos 4 cantos**: ~5 mm de comprimento, ~3 mm afastadas do corte.
  - **Caixa de Desenho** (tracejado azul): recuo de **10 mm** para dentro do corte — é a área segura para texto, falas e balões.
  - **Área de numeração** no rodapé: **~30×10 mm**, a 5 mm da linha de corte inferior, com o texto **"Página X de Y"** — só no miolo, nunca na capa.
- **Como funciona por dentro:** as marcações vivem numa camada de referência (`isRef`, tipo `bleed-marks`), **sem raster próprio** — ela não tem pixels, é redesenhada a partir dos metadados da página (papel, DPI, sangria). Por isso ela **não entra** no `.btpic` como imagem nem na exportação final: viaja só como metadados e reaparece quando o arquivo é reaberto.
- **Passo a passo:**
  1. Marque **Marcações** para ver régua, corte e Caixa de Desenho no palco.
  2. Desenhe o fundo vazando até a borda (sangria) e o texto dentro da Caixa de Desenho.
  3. Desmarque para ver a página limpa — as marcações somem da tela, mas continuam guardadas na página.
- **Atenção:** ligar só a **Sangria** (sem **Marcações**) já mostra a faixa de sangria; a régua, o corte e a numeração exigem **Marcações** ligado.

---

## 5. Multipágina: uma página por vez no palco, todas no arquivo

> [PRINT: faixa de páginas — fotografar a faixa embaixo do palco com os botões de ação (▾ Páginas / ⧉ Dupla / 🖨 Visualizar impressão) centralizados ACIMA das miniaturas, e embaixo 3–4 miniaturas 64×96; depois, com muitas páginas, fotografar que os botões + Página / ⧉ Duplicar / 🗑 Apagar continuam visíveis sem rolar a faixa]
>
> [PRINT: 46-faixa-paginas-divs-separadas.png — faixa com 14 páginas: as miniaturas rolam sozinhas na div de páginas e as ferramentas (+ Página / ⧉ Duplicar / 🗑 Apagar e os botões de ação) continuam visíveis na div de ferramentas, sem precisar rolar]

- **Onde:** faixa **#ed-pages-strip** embaixo do palco, com miniaturas **64×96** + abas numeradas.
- **Páginas e ferramentas em divs separadas (v1.10.16):** as miniaturas ficam na div própria **`#ed-pages-strip-pages`** — é a **única** parte que rola (`overflow-x: auto`); **todas** as ferramentas ficam na div própria **`#ed-pages-strip-tools`**, que **não rola** com as miniaturas. Com muitas páginas, os botões **+ Página / ⧉ Duplicar / 🗑 Apagar** e os botões de ação continuam visíveis e acessíveis, sem precisar rolar a faixa até o fim para achá-los. Antes, páginas e ferramentas ficavam na mesma div e as ferramentas eram empurradas para o fim da linha e cortadas.
- **Rótulo da página no palco** (`#ed-current-page-label`): acima da visualização, no cabeçalho do palco (não cobre a página), aparece a página exibida — **"Página 2"** na página única, **"Páginas 2 e 3"** com a dupla ligada ou com par marcado, **"Capa"** / **"Contracapa"** quando for o caso. Atualiza sozinho ao clicar numa miniatura, trocar de página, ligar/desligar a Dupla, marcar/desmarcar dupla fixa, reordenar, duplicar ou apagar.
- **O palco mostra só a página ativa** (ou as duas da dupla, com ⧉ Dupla). As demais ficam guardadas no arquivo; trocar de página salva a atual e carrega a outra com suas camadas, papel, DPI, sangria e marcações próprios.
- **Botões da faixa (div de ferramentas `#ed-pages-strip-tools`, acima das miniaturas):**
  - **▾ Páginas** — recolhe/expande a faixa. Recolhida, **as ferramentas e as miniaturas somem** e o palco ganha o espaço; só o botão **▸ Páginas** fica visível para expandir de volta. (Antes, recolhida, só as miniaturas sumiam e a linha de botões continuava visível.)
  - **⧉ Dupla** — página dupla (seção 11).
  - **⧉ Marcar como página dupla** — só aparece com duas páginas selecionadas (seção 13).
  - **🖨 Visualizar impressão** — prévia do livro inteiro (seção 12).
- **Botões da faixa (também na div de ferramentas, junto com os de cima):**
  - **+ Página** — cria uma página nova herdando papel, DPI e sangria da atual. (Se o arquivo aberto for `.btpic` v1, ele é convertido para v2 na hora, com aviso — ver seção 6.)
  - **⧉ Duplicar** — copia a página atual com todas as camadas.
  - **🗑 Apagar** — apaga a página atual (a última página não pode ser apagada: o arquivo tem sempre ao menos 1).
  - **Arrastar a miniatura** — reordena as páginas (a numeração "Página X de Y" acompanha), tal como arrastar as layers: arraste a miniatura e solte antes ou depois de outra — a faixa mostra uma linha laranja indicando onde ela vai cair, e a faixa rola sozinha perto das bordas. Com o mouse, a aba inteira arrasta; no toque, arraste pela alça **⠿** do rótulo (para a faixa poder rolar). O clique depois do arraste não troca de página. **Arrastar uma página marcada como dupla fixa puxa as duas juntas, na mesma ordem, sem separar** — e soltar no meio de outro par marcado **não separa** esse outro par: a unidade cai inteira antes ou depois dele. **A capa e a contracapa não se arrastam** para o meio do miolo, nem o miolo pode cair antes da capa ou depois da contracapa. Se você tentar soltar uma dupla marcada numa posição que quebraria ela na impressão (ex.: a segunda página cairia em ordem ímpar), **a moldura das duas fica vermelha só durante a tentativa**, com o motivo no tooltip, e **o soltar é bloqueado** — o editor avisa na barra de status e nada se move. Soltar numa posição válida não tem moldura vermelha. Parado na faixa, não há moldura vermelha permanente (ver seção 13).
- **Passo a passo (livrinho de 4 páginas):**
  1. Crie a página 1 (capa vai separada — ver seção 6).
  2. Clique em **+ Página** 3 vezes.
  3. Clique numa miniatura para ir até a página e desenhar nela.
  4. Arraste as miniaturas para reordenar, se precisar.
  5. Salve em **.btpic** (seção 6) ou exporte o PDF (seção 7).

---

## 6. Arquivo .btpic v2, v1 legado e capa separada

> [PRINT: diálogo de exportação com formato BTPIC — fotografar o seletor "Versão do arquivo .btpic" com as opções Automática / v2 / v1]

- **Arquivo novo é sempre v2.** O formato v2 é versionado e guarda, **por página**, papel, orientação, DPI, sangria, marcações, modelo de HQ e se a página é capa/contracapa.
- **Abrir v1 (legado):** abre normalmente, como 1 página, sem reescrever nada — v1 é só leitura até você decidir.
- **Salvar um v1 aberto:** o editor **pergunta** se você quer manter v1 ou atualizar para v2.
  - **Manter v1:** só funciona com **1 página**. Com mais páginas, o editor **bloqueia e informa** — v1 só guarda 1 página.
  - **Atualizar para v2:** libera multipágina, papel/DPI/sangria por página e todo o resto.
- **Adicionar página num v1 aberto:** converte para v2 **na hora**, com aviso — não dá para ter 2 páginas em v1.
- **Salvar como:** no diálogo de exportação, formato **BTPIC**, seletor **Versão do arquivo .btpic**:
  - **Automática (manter a atual; v1 pergunta)** — o padrão.
  - **v2 (recomendado — várias páginas)**.
  - **v1 (legado, só 1 página)**.
- **Capa separada:** como no `.btdoc`, a **capa e a contracapa não são páginas do miolo** — elas vivem separadas (`is_cover_front` / `is_cover_back`). Por isso a numeração "Página X de Y" conta só o miolo e a capa não ganha número nem área de numeração. Para editar a capa, abra-a pelo fluxo de capa do projeto (o editor avisa se já houver uma capa aberta).

---

## 7. PDF com brochura e prova

> [PRINT: diálogo de exportação com formato PDF — fotografar o seletor "Layout do PDF" (Normal / Brochura / 2 por folha), o checkbox "Incluir marcações (prova)" e o seletor "DPI de exportação"]

- **Onde:** **📦 Exportar / Salvar...** → formato **PDF**.
- **Layouts (só com mais de 1 página):**

  | Layout | O que sai | Sufixo do arquivo |
  |---|---|---|
  | Normal (1 página por folha) | uma página do miolo por folha, na ordem | *(nenhum)* |
  | Brochura (livreto) | folhas na ordem de impressão da brochura (grampeada no centro) | `_brochura` |
  | 2 por folha | 2 páginas por folha | `_2porfolha` |

- **Prova:** marque **Incluir marcações (prova)** para exportar com régua, corte e numeração desenhados por cima — o arquivo sai com sufixo **`_prova`** (ex.: `arte_prova.pdf`, `arte_brochura_prova.pdf`). É a prova para conferir sangria e corte antes da impressão final.
- **Conferir antes de exportar:** o botão **🖨 Visualizar impressão (com este layout)**, ao lado do seletor de layout, abre a prévia do livro inteiro já com este layout, esta prova e este DPI — sem exportar nada (ver seção 12).
- **DPI de exportação:** **Igual à página** (padrão), **72**, **150** ou **300 dpi**. O PDF é montado em milímetros — o servidor recebe `paper_mm` e nunca pixels como pontos.
- **Passo a passo (brochura):**
  1. Monte o miolo com as páginas em ordem (seção 5).
  2. **📦 Exportar / Salvar...** → **PDF** → **Layout do PDF: Brochura (livreto)**.
  3. Exporte. O arquivo sai como `nome_brochura.pdf`, pronto para imprimir frente e verso e grampear no centro.
  4. Para conferir antes, exporte de novo com **Incluir marcações (prova)** marcado.
- **Atenção:** brochura e 2-por-folha usam a rota nova `POST /api/image/export-pdf`. Se o servidor ainda não tiver a rota, o editor avisa e exporta só a página atual no layout normal.

---

## 8. Modelos de quadrinhos se adaptando ao papel

> [PRINT: diálogo "Importar Quadrinhos" — fotografar a grade de modelos com a linha de informação do preset, ex.: "A4 Retrato · 150 dpi", e um quadro com sangria vazando a moldura]

- **Onde:** aba **📰 Quadrinhos** → **📰 Importar Quadrinhos**.
- **O que muda com o papel:** os modelos são uma **grade em frações** da página, não um desenho fixo. Ao importar, o modelo é dimensionado para a página atual (papel, DPI e sangria) com **escala uniforme `s = min(sx, sy)` — sem distorção**: se o aspecto do modelo for diferente do da página, ele é **centralizado com sobra** nas laterais, e o diálogo avisa (`"será centralizado com sobra nas laterais, sem distorcer"`). A linha de informação mostra o preset atual, ex.: `A4 Retrato · 150 dpi`.
- **Margem e sarjeta proporcionais:** a margem da página e a sarjeta (espaço entre quadros) acompanham o tamanho da página — o mesmo modelo fica proporcional em A5 e em A3.
- **Quadro com sangria:** quadros marcados para vazar usam o painel com sangria (`bleed_panel`), estendido até a borda da sangria — o desenho do quadro pode ir até fora da linha de corte, como o fundo da seção 3.
- **Ajustar modelo à Caixa de Desenho:** com **Sangria** e **Marcações** ligadas, o diálogo ganha a opção **Ajustar modelo à Caixa de Desenho**. Marcada, a grade é dimensionada com escala uniforme para caber dentro da **Caixa de Desenho** (área segura, recuo de 10 mm do corte) — os quadros não vazam para fora da Caixa, salvo os marcados "quadro com sangria", que continuam vazando até a borda da sangria. Sem a opção, o modelo é importado no tamanho da página, como antes. A opção fica **desabilitada** com explicação quando a Caixa de Desenho não está ativa (ligue **Marcações** na aba 🖼 Tela & Visão).
- **Ajustar tamanho da tela:** a opção **Ajustar tamanho da tela para o tamanho da página do modelo** agora vem **desmarcada por padrão** — antes vinha marcada e redimensionava a tela a cada importação. Marque-a só quando quiser que a tela vire o tamanho do modelo.
- **Passo a passo:**
  1. Escolha o papel e o DPI da página (seções 1 e 2).
  2. **📰 Quadrinhos** → **📰 Importar Quadrinhos**.
  3. Confira a linha do preset e o aviso de aspecto, se houver.
  4. Clique no modelo: cada quadrinho vira uma camada própria (com **Vazar**, **Ocultar moldura**, **Galeria** e **IA**).
  5. Se trocar o papel depois, importe o modelo de novo — ele se readapta; o desenho antigo não é redimensionado junto.

---

## 9. Atalhos e lembretes

- **Seções recolhíveis:** **📄 Papel & DPI** e **✂️ Sangria & Marcações** recolhem pelo título (clique no `▾`); a faixa de páginas recolhe pelo botão **▾ Páginas**. Tudo começa aberto.
- **Tooltips:** passe o mouse sobre qualquer controle novo (papel, DPI, sangria, marcações, páginas) — o balãozinho explica o que ele faz sem abrir este manual.
- **Checklist de impressão:** papel certo → DPI 150 ou 300 → sangria 3 mm com fundo vazando → texto dentro da Caixa de Desenho → prova `_prova` conferida → PDF final (ou `_brochura` para livreto).
- **O que NÃO vai para a impressão final:** marcações, régua e camada Guia 3D sem "Exportar na cena" — a não ser na prova.

---

## 10. Simetria: 1 traço, até 8 cópias

> [PRINT: seletor "Eixo Simetria" com o modo "Radial · 8 segmentos (✳)" escolhido e o palco mostrando as 4 linhas-guia cruzadas no centro]

![Diagrama: 8 setores de 45° da simetria radial](img/11-simetria-radial.svg)

- **Onde:** controles do editor, junto aos controles de papel/canvas — seletor **Eixo Simetria** + checkbox **Mostrar guias**. (Os checkboxes antigos **Espelho X / Espelho Y** continuam existindo e somam-se ao modo escolhido: espelham na borda do canvas.)
- **Modos:** `Desligado` · `1 eixo · Vertical (|)` — 1 traço gera 2 cópias · `1 eixo · Horizontal (—)` — 2 cópias · `2 eixos cruzados (+)` — vertical + horizontal ao mesmo tempo, 1 traço gera 4 cópias · `Radial · 8 segmentos (✳)` — vertical + horizontal + 2 diagonais a 45°, 1 traço gera 8 cópias, 8 setores de 45° (como no vídeo do olho no Procreate: os 4 eixos cruzam na pupila e cada traço aparece nos outros 7 setores) · `Ângulo livre (╱)` — 1 eixo no ângulo do controle deslizante (modo antigo, mantido).
- **Tempo real:** cada traço aparece instantaneamente em todos os setores, com a mesma cor, espessura e direção espelhada/rotacionada. Vale para pincel, borracha, spray, carimbo, linha, formas e balde/varinha — tudo na camada ativa, com undo por página como sempre (um traço com suas cópias é um só passo de Ctrl+Z).
- **Centro movível:** por padrão o centro é o centro do canvas/página. Arraste o **ponto azul** onde os eixos se cruzam para mover o centro — o espelhamento passa a ser em torno do ponto escolhido (em radial, os 4 eixos continuam se cruzando nele). O botão **↺ Centralizar barra** volta o centro para o meio.
- **Guias:** linhas finas tracejadas atravessando o canvas, como camada de referência — **nunca entram** no PNG, no PDF nem no PSD final (são desenhadas só no palco, como a Guia 3D e as marcações de sangria). O checkbox **Mostrar guias** esconde as linhas; o ponto central continua arrastável enquanto o modo estiver ligado.
- **Por página:** o modo, o centro e o mostrar/ocultar guias são salvos em cada página (`page.symmetry = {mode, center, guides}` — `center: null` significa "centro da página", acompanhando um resize). Trocar de página restaura a simetria daquela página; duplicar ou criar página herda a simetria da página atual. Arquivo **.btpic v1** não tem o campo e abre com a simetria desligada; ao salvar como v2 o campo passa a existir.
- **Passo a passo (olho simétrico):**
  1. Escolha o modo **Radial · 8 segmentos (✳)**.
  2. Arraste o ponto azul até o centro da pupila.
  3. Desenhe um traço num setor — ele aparece nos outros 7 na hora.
  4. Desligue as guias (**Mostrar guias**) só para conferir o desenho limpo; exporte normal — as guias nunca vão para o arquivo.

> [PRINT: mesmo desenho com o centro movido para fora do meio da página — guias cruzadas no ponto azul deslocado e o traço espelhado em torno dele]

---

## 11. Página dupla (spread): duas páginas lado a lado

> [PRINT: faixa de Páginas com o botão "⧉ Dupla ✓" ativo e o palco mostrando as páginas 1 e 2 lado a lado, com a dobra tracejada no centro]

- **Onde:** faixa de Páginas, embaixo do palco — botão **⧉ Dupla**. Página única continua sendo o padrão.
- **O que é:** só visualização. Ligado, o palco mostra a página ativa e a seguinte lado a lado, com a dobra no centro, como livro/quadrinhos. Desligado, volta para página única.
- **A dobra não é uma página:** cada página continua sendo uma página no `.btpic` v2, com suas camadas, papel, DPI e simetria próprios. Com número ímpar de páginas, a última fica sozinha, sem inventar página em branco no arquivo.
- **Como usar:** zoom e arrastar funcionam no modo dupla, as duas páginas cabendo juntas no palco, centralizadas. Clique na página da direita para torná-la a ativa — a dupla passa a ser ela e a seguinte. O HUD mostra "Dupla X–Y de N".
- **Exportar:** continua por página, não exporta o spread como uma página só. Para livreto impresso, use o PDF com brochura (seção 7), que já faz a imposição.

---

## 12. Visualizar impressão: o livro inteiro antes de exportar

> [PRINT: pré-visualização em tela cheia dentro do Studio — modo Impresso com a faixa preta da dobra no meio do spread e o aviso "Arte cruza a dobra"; depois o mesmo spread no modo Digital, emendado sem vão]

- **Onde:** faixa de Páginas, botão **🖨 Visualizar impressão**, ao lado de **⧉ Dupla**. Ou, dentro do diálogo de exportação (formato **PDF**), o botão **🖨 Visualizar impressão (com este layout)**, ao lado das opções de layout.
- **O que é:** uma pré-visualização do documento inteiro, **só leitura** — não dá para editar nela. Abre em **tela cheia dentro do próprio Studio**, com botão **✕ Fechar** bem visível no topo. **Não abre nova guia nem nova janela** — por decisão do Fausto: a versão anterior abria uma nova guia e ela ficava em branco (`about:blank`) enquanto a prévia aparecia dentro do Studio, então a abertura em nova janela foi removida.
- **Ordem do livro:** capa separada primeiro (sozinha), depois o miolo em duplas, contracapa no fim (sozinha). A numeração "Página X de Y" continua contando só o miolo.
- **Dois formatos, com seletor na própria visualização:**
  - **📱 Digital** — as páginas duplas se emendam e viram visualmente uma coisa só, sem dobra e sem vão no meio: a arte atravessa o centro sem quebrar, como num mangá lido na tela.
  - **🖨 Impresso** — mostra a sangria/dobra no meio: uma **faixa preta** (a dobra/lombada) comendo o centro, a **linha de dobra** e a **área de segurança** tracejada em vermelho por cima da arte. É o que acontece de verdade no papel: o que estiver no meio some ou distorce.
- **Aviso de centro:** quando a arte atravessa o centro de um spread, a prévia mostra o aviso **"⚠ Arte cruza a dobra"** com a porcentagem da faixa central com tinta, e o spread ganha um alerta explicando que, no impresso, texto ou rosto perto do meio pode sumir. **Por enquanto o aviso é só visual**: o Studio mede a quantidade de tinta na faixa central (5% da largura), mas não detecta sozinho se ali há texto ou rosto — é você quem olha e decide se afasta o conteúdo do centro ou aceita a perda. Detecção automática de texto/rosto no centro fica para depois (precisaria de OCR/reconhecimento, que não existe no Studio hoje).
- **Do diálogo de exportação:** o botão abre a prévia **já com o modo apontado** — o mesmo layout escolhido (Normal, Brochura ou 2 por folha), a mesma prova (marcações ligadas ou não) e o mesmo DPI. A regra é simples: **brochura ou prova marcada → modo Impresso** (é para conferir a impressão); o resto → **Digital**. Com layout **Brochura**, as duplas seguem a imposição do livreto (`booklet_order()`): a última folha pode ter um lado em branco, que aparece como "Página em branco (folha da brochura)" — é um branco da folha impressa, não uma página inventada no arquivo. O botão **não exporta nada**; se você mudar o modo dentro da prévia, não precisa voltar ao diálogo — e ao voltar, o diálogo mantém exatamente o que estava. Depois de conferir, é só clicar em **⬇ Exportar / Salvar** no diálogo, com os mesmos parâmetros.
- **Passo a passo (conferir antes de imprimir):**
  1. Monte o livro (capa separada, miolo em ordem).
  2. **📦 Exportar / Salvar...** → **PDF** → escolha o layout (**Brochura** para livreto).
  3. Clique em **🖨 Visualizar impressão (com este layout)**.
  4. No modo **Impresso**, confira cada spread: se houver aviso de dobra, afaste texto/rosto do centro ou aceite a perda.
  5. Troque para **Digital** para ver como fica na tela.
  6. Feche a prévia (✕ Fechar, no topo) e exporte com os mesmos parâmetros — fechar volta ao editor sem perder a página ativa.

---

## 13. Marcar páginas como dupla fixa

> [PRINT: faixa de Páginas com duas miniaturas selecionadas e o botão "⧉ Marcar como página dupla" visível; depois as duas miniaturas com a indicação ⧉ de dupla fixa]
> [PRINT: tentativa de arraste que quebraria a dupla — as duas miniaturas do par com a moldura vermelha durante o arraste e o tooltip com o motivo]

- **Onde:** faixa de Páginas, embaixo do palco. **⧉ Dupla** (seção 11) é só visualização temporária; **⧉ Marcar como página dupla** é fixo: fica gravado no `.btpic` v2 (`page.spread_id` compartilhado pelas duas) até desmarcar. Página única continua sendo o padrão.
- **Como selecionar duas páginas:** **Ctrl+clique** (ou Cmd+clique) na primeira e depois na segunda miniatura — a seleção não troca a página ativa. Ou clique na primeira e depois na segunda sem Ctrl: com 1 selecionada, o segundo clique completa o par, também sem trocar a ativa. Com as duas selecionadas, aparece o botão **⧉ Marcar como página dupla** na faixa de Páginas. Para desmarcar, selecione o par de novo e clique em **⧉ Desmarcar dupla**. **A ordem do clique não importa:** pode clicar na da direita antes da da esquerda — o par é ordenado pela ordem do documento, e a visualização respeita o estilo: no **Ocidental** a primeira do documento fica à esquerda, no **Mangá** fica à direita.
- **Selecionou 3 ou mais? Não linka:** com 3 ou mais páginas selecionadas, **só dá para marcar 2 por vez** — as molduras das selecionadas ficam **âmbar** e o botão **⧉ Marcar como página dupla some** — não fica desabilitado visível; a moldura âmbar com o tooltip é o aviso. Ao clicar num terceiro, some a opção de linkar. Para voltar a 2, **Ctrl+clique** numa das selecionadas tira ela da seleção. Um **clique simples** numa página **limpa a seleção** e troca a página ativa (é o comportamento antigo). E um detalhe que já deu bug: um Ctrl+clique com o mouse tremendo (>= 5 px de movimento) era engolido pelo arrastar e a segunda página nunca era selecionada — agora o clique só é engolido quando o arraste vai soltar de fato; sem soltar, o clique passa e a seleção acontece.
- **O que muda quando marca:** o par aparece junto como dupla no palco (modo ⧉ Dupla), na **Visualizar impressão** e na exportação. Se a ativa for a da direita do par, o palco mostra o par inteiro, não só ela. Apagar uma página da dupla desfaz a dupla (a parceira volta ao normal); duplicar uma página não herda a dupla. **Arrastar uma página da dupla puxa as duas juntas** (ver seção 5) — o par viaja inteiro para a nova posição, na mesma ordem.
- **Regra principal — paridade/ordem do livro:** capa sozinha, miolo em duplas, contracapa sozinha. Contando só o miolo (1, 2, 3, 4...), um spread válido é **(1,2), (3,4), (5,6)...** — a segunda página está numa posição **par**. **Exemplo válido:** miolo 1 e 2. **Exemplo inválido:** miolo 2 e 3 — a segunda está em **ordem ímpar** e, na impressão, **sairia sozinha em outra página**, em vez de ficar junto com a primeira como dupla.
- **Quando a disposição é inválida, a moldura vermelha só aparece na tentativa de arrastar:** se você tentar soltar o par numa posição que quebraria ele na impressão, a moldura das duas fica vermelha **só durante a tentativa**, com tooltip explicando o motivo, por exemplo: *"Segunda página em ordem ímpar — na impressão ela sairia sozinha em outra página."* — e o soltar é bloqueado. Parado na faixa, **não há moldura vermelha permanente**, mesmo que o par esteja numa posição com a paridade quebrada (por exemplo, depois de trocar a direção para Mangá): o par inválido continua sendo avisado **por escrito** na exportação e na Visualizar impressão, sem bloquear em silêncio — na exportação aparece uma confirmação com os motivos, e na prévia aparece o aviso no topo. Outros casos inválidos: páginas não consecutivas (ex.: 1 e 3); papel, orientação ou DPI diferentes entre as duas; uma das duas já marcada como dupla com outra página; capa ou contracapa marcada com o miolo. Um par inválido **não é marcado** — o botão avisa os motivos.
- **Várias duplas numa publicação:** uma publicação pode ter **várias duplas marcadas** — cada par tem o seu próprio `spread_id`, sem limite de 1. Marque (1,2), depois (3,4), depois (5,6): as três ficam gravadas no `.btpic` v2, cada uma independente. **Desmarcar um par não afeta os outros** (selecione só aquele par e clique em ⧉ Desmarcar dupla); **arrastar um par puxa só aquelas duas juntas**, sem separar nem mover os outros pares; duplicar/apagar segue a regra de cima, por par. No palco, a dupla que aparece é a da página ativa — clique numa página de outro par para ver aquele par. Na **Visualizar impressão** e no **PDF 2-por-folha** todos os pares marcados aparecem juntos como spreads (no PDF, cada par é uma folha; um par com paridade inválida continua junto, com o aviso). Na **brochura** quem manda continua sendo a imposição, não a marcação (ver abaixo).
- **E a brochura?** Na prévia em modo **Brochura**, as duplas seguem a **imposição** (`bookletOrder()`): lá os spreads são (2,3), (4,5)... do miolo, porque a folha dobrada junta outras páginas. Ou seja: a dupla marcada vale para a **ordem do livro** (digital/normal); no livreto impresso, quem manda é a imposição. Se o seu par marcado não aparece como spread na prévia em modo Brochura, é por isso — confira no modo Digital como ele fica, e no modo Impresso como a dobra o corta.

> [PRINT: prévia com 3 pares marcados (1,2), (3,4) e (5,6) aparecendo como 3 spreads seguidos, e o PDF 2-por-folha com as mesmas 3 folhas]

---

## 14. Direção de leitura: Ocidental / Mangá e página de alerta

> [PRINT: faixa de Páginas com o seletor "Direção" em "Mangá →" e o botão "⚠ Página de alerta" — fotografar a linha de botões acima das miniaturas]
> [PRINT: página de alerta no palco com o modelo "STOP! / VOCÊ ESTÁ LENDO DO LADO ERRADO!" e a miniatura com o ⚠ na faixa]

- **Onde:** faixa de Páginas, linha de botões acima das miniaturas — seletor **Direção** (**Ocidental ←** / **Mangá →**) e botão **⚠ Página de alerta**. A direção é do **documento**, não da página: vale para o arquivo inteiro e fica gravada no `.btpic` v2 (`reading_direction`); arquivo novo e `.btpic` v1 abrem como **Ocidental**.
- **O que muda no Mangá:** o mangá é lido **da direita para a esquerda, começando no canto superior direito** — a ação, os efeitos sonoros e a ordem dos balões são o inverso da ordem ocidental. A ordem das páginas **não muda** (a página 1 do miolo continua sendo a primeira que se lê); o que muda é como elas se encontram na impressão:
  - **Spreads (digital/normal):** no ocidental, (1,2), (3,4)... — a primeira do par fica à esquerda. No mangá, a primeira página do miolo fica **sozinha à direita** (verso da capa) e os pares são **(2,3), (4,5)...**, com a página posterior à esquerda e a anterior à direita — no palco, a primeira lida do spread aparece à direita.
  - **Dupla marcada:** a regra da paridade **inverte** (seção 13). No mangá, um spread válido é (2,3), (4,5)... — a segunda página numa posição **ímpar**; um par (1,2) marcado no modo mangá **nunca ficaria frente a frente** na impressão, e o par é avisado por escrito na exportação e na prévia; a moldura vermelha só aparece se você tentar arrastar o par para uma posição que quebraria ele (seção 13). Trocar a direção revalida os pares marcados na hora.
  - **Brochura:** a imposição **espelha cada lado da folha** (esquerda ↔ direita) — o livreto é dobrado ao contrário. A capa continua sozinha no início e a contracapa no fim, na ordem de leitura.
  - **Numeração:** **"Página X de Y"** continua contando só o miolo, na ordem de leitura, nos dois modos — capa, contracapa e alerta não têm número.
  - **Dupla no palco não replica a página (fix 2026-12-05, patch v1.10.11):** no Mangá, com **Páginas 3 e 4**, os dois lados do spread mostravam a página 3 — a da esquerda viva e a da direita achatada — em vez de 3 e 4. Causa: o palco assumia que o primeiro item do spread era a ativa, mas no mangá a primeira lida fica à direita. Agora o palco localiza a ativa e a parceira pelo número da página, não pela posição: no Mangá, **Páginas 3 e 4** mostram a 3 à direita e a 4 à esquerda, sem replicar. O mesmo valia para a dupla marcada com a ativa sendo a segunda do par, nos dois modos.
- **Página de alerta (opcional):** o aviso das edições ocidentais de mangá, como o do One-Punch Man — **"STOP! / VOCÊ ESTÁ LENDO DO LADO ERRADO!"** — para o leitor que abrir o livro pelo lado ocidental. Clique em **⚠ Página de alerta** para incluir; clique de novo (com confirmação) para remover.
  - **Posição:** **primeira página na leitura ocidental, última na leitura mangá**, sempre entre capa e contracapa. Se você trocar a direção com o alerta ligado, ele **muda de ponta do miolo sozinho**, sem reordenar o resto.
  - **Fora da numeração:** o alerta **não é miolo** — não entra no "Página X de Y", nunca faz dupla (nem marcada, nem no palco) e aparece sozinho na **Visualizar impressão**, com o título "⚠ Página de alerta — fora da numeração do miolo".
  - **Editável:** o modelo inicial são **camadas de texto editáveis** (duplo clique para editar o texto, arraste com T para mover) — troque o texto e a arte à vontade, inclusive para uma arte personalizada. **Não é arte final:** é só o ponto de partida. Se o editor de texto não carregar, a página é criada em branco e você desenha o aviso à mão.
  - **No arquivo:** o alerta é uma página normal do `.btpic` v2 (`is_alert: true`), com papel/DPI/sangria herdados da página atual. Apagar a página remove o alerta; duplicar o alerta não é recomendado (o arquivo só aceita um — o validador recusa dois).

---

## 15. Ribbon só compacta: só os ícones, nome no tooltip/foco e Ctrl+K

- **Fase 0 (v1.13.3): a ribbon expandida saiu.** Todas as ribbons (texto, imagens, vídeo e 3D) ficam só com os ícones — sem toggle ▤ Compacta/Expandida e sem preferência de densidade (a antiga `bt_rib_density` é limpa automaticamente). **Todos os menus sanduíche continuam intactos** (moldura externa, ☰ Menu, submenus de contexto e o ☰ de overflow). Para descobrir cada comando: o **tooltip** mostra nome + atalho (quando há atalho), navegar com **Tab** mostra o **nome do comando no foco**, e **Ctrl+K** abre a **busca de comandos** da ribbon visível — digitar o nome (sem acento também acha), setas + Enter executa, Esc fecha; é painel sob demanda, sem barra nova. Checkbox continua sempre com o texto e nenhum comando sumiu. Os itens abaixo registram o histórico dos patches que levaram até aqui; onde falam em alternar expandida/compacta, vale esta regra nova.

- **Primitivas 3D com o ícone da forma** (patch v1.10.23): os botões “+” das primitivas (Esfera, Cubo, Cilindro, Pirâmide, Trapézio) no Modelador 3D e no Guia 3D (Editor de Imagens e Animação / Vídeo) agora mostram o ícone da forma; o tooltip continua com o nome e o comportamento de adicionar ao palco não muda.

> [PRINT: 65-primitivas-icone-forma.png — a aba Primitivas do Modelador 3D com os cinco botões mostrando o ícone da sua forma (esfera, cubo, cilindro, pirâmide e trapézio) em vez do “+” genérico]

> [PRINT: a mesma ribbon nos dois modos — expandida com ícones + rótulos ("📄 Novo", "💾 Salvar na Galeria", "Modo de Leitura") e compacta só com os ícones, com o mouse sobre um botão mostrando o tooltip com o nome]

> [PRINT: ribbon expandida no estilo do print 1 — botões com o ícone em cima e o rótulo embaixo, agrupados com o nome do grupo embaixo (ex.: "Modos de Exibição", "Páginas", "Abrir", "Salvar") — e a aba Exibição do editor de texto na compacta, com a barra baixa e uniforme e os checkboxes "Painel lateral" e "Marcas de formatação" com o texto visível]

> [PRINT: aba "🖼 Tela & Visão" do Editor de Imagens na expandida — grupo Tela com o seletor e as medidas em cima e os botões "Novo" e "Redim." embaixo, na linha de baixo; zoom e "Ajustar" compactos alinhados à direita; botões "Grade", "Régua", "Retícula" e "Fundo" só com o ícone]

> [PRINT: Editor de Texto — aba "✏️ Formatação" só com texto e a aba nova "📄 Página" com tamanho, orientação, estilo e "Repaginar"; na Formatação, o seletor de fonte com o "Carregar fontes do sistema" em cima e o "📥 Importar fonte" embaixo, sem o "218 fontes do sistema" visível na barra]

- **Onde (histórico):** o botão **▤ Compacta** ficava na própria toolbar, na linha das abas — saiu na v1.13.3 (Fase 0, acima); a ribbon é sempre compacta em todos os editores.
- **Expandida (padrão):** ícone em cima e rótulo embaixo, centralizados, agrupados com o nome do grupo embaixo — como já era a aba Exibição ("Modo de Leitura", "Layout de Impressão", "Layout da Web", com "Modos de Exibição" embaixo) e agora é em **todas** as abas (Arquivo, Editar, Formatação, Tela & Visão, Quadrinhos, Animação, 3D...). Ex.: "📄 Novo", "💾 Salvar (.DOCX + .JSON)", "Lado a Lado", "Livreto (brochura)". Botões só de texto ("Novo", "Ajustar") não têm ícone: o rótulo fica em negrito, sem virar "N" + "ovo". Os grupos são os que os separadores da aba já delimitavam (ex.: "Abrir", "Salvar e Exportar", "Papel e Tela", "Visão", "Zoom"); onde a aba já tinha o nome no título da seção (Papel & DPI, Sangria & Marcações, Exibição), não há legenda duplicada. A barra rápida do topo (Desfazer, Salvar...) continua horizontal — é atalho rápido, não aba da ribbon.
- **Compacta:** só os ícones, sem rótulo visível — ex.: "📄", "💾", "↩", "📖". O nome de cada botão continua no **mouseover** (tooltip) e no **aria-label** (leitor de tela): passe o mouse sobre o ícone para ver o que ele faz. Botões sem ícone (só texto, ex.: "Novo", "Ajustar") ficam com a 1ª letra, sempre com o nome completo no tooltip. As abas da ribbon (Arquivo, Editar, Formatação...) **mantêm** os rótulos — são navegação, não botões — e o próprio botão ▤ também mantém o texto, para você sempre achar como voltar para a expandida.
- **Compacta, só na aba Exibição do editor de texto:** a barra fica **mais baixa e uniforme**, como uma barra de ferramentas comum — os botões grandes viram botões baixos de ícone só (~26 px de altura) e os grupos de Zoom e Mostrar, que na expandida são colunas de 2 linhas, viram **uma linha só**. E as **caixas de seleção / toggles mantêm o texto**: "Painel lateral" e "Marcas de formatação" continuam com o rótulo visível na compacta, lado a lado, em vez de virarem só o checkbox. Isso vale **só** para essa aba — a compacta dos outros editores e das outras abas não muda.
- **Compacta:** só os ícones, sem rótulo visível — ex.: "📄", "💾", "↩", "📖". O nome de cada botão continua no **mouseover** (tooltip) e no **aria-label** (leitor de tela): passe o mouse sobre o ícone para ver o que ele faz. Botões sem ícone (só texto, ex.: "Novo", "Ajustar") ficam com a 1ª letra, sempre com o nome completo no tooltip. As abas da ribbon (Arquivo, Editar, Formatação...) **mantêm** os rótulos — são navegação, não botões — e o próprio botão ▤ também mantém o texto, para você sempre achar como voltar para a expandida.
- **O que não muda:** é a **mesma** faixa, sem botão duplicado e sem atalho quebrado — alternar só esconde/mostra os rótulos e restaura o conteúdo original ao voltar. Selects e campos de valor (zoom, DPI, tamanho de fonte) continuam visíveis nos dois modos, só um pouco menores na compacta; as legendas dos grupos de Exibição e os status da barra rápida somem na compacta.
- **Persistência (histórico):** a escolha era por usuário (`localStorage`, `bt_rib_density`); na v1.13.3 a chave é ignorada e limpa na carga — não há mais o que persistir.
- **Auto-ocultar ribbon (patch v1.10.34):** checkbox **Auto-ocultar ribbon** na linha das abas de todas as ribbons, desligado por padrão e guardado por usuário (`localStorage`, `bt_rib_autohide`). Ligado, a ribbon recolhe para uma faixa fina **▾ Ribbon** e reaparece como overlay ao passar o mouse sobre a faixa, sem empurrar o palco; sair oculta. Foco de teclado dentro da ribbon, menu ☰ aberto e toque/clique na faixa mantêm visível. No celular, a gaveta ⚙ Ações continua valendo. Na **Tela & Visão** expandida em tela larga, os grupos se distribuem pela largura e o Zoom não fica isolado à direita.
- **Tela & Visão otimizada (patch v1.10.14):** na aba **🖼 Tela & Visão** do Editor de Imagens, o grupo **Tela** virou uma caixa de 2 linhas: o seletor de tamanho e as medidas (largura × altura) ficam em cima e os botões **Novo** e **Redim.** vão para baixo, na linha de baixo — antes ficavam todos na mesma linha do seletor. Os botões de **zoom e Ajustar** seguem no **formato compacto, alinhados sempre à direita** (nos dois modos). E os itens de Visão — **Grade, Régua, Retícula e Fundo** — ficam **sempre compactados, só com o ícone**, mesmo no modo expandido (o nome continua no mouseover).
- **Editor de Texto: Formatação e Página em telas diferentes (patch v1.10.14):** a aba **✏️ Formatação** ficou só com texto (fonte, tamanho, negrito/itálico, parágrafo, alinhamento...) e os controles de página — **tamanho (A4/A5/Carta), orientação, estilo e ↻ Repaginar** — foram para a aba nova **📄 Página**. Nada muda de função: os mesmos controles, só em telas separadas.
- **Fontes empilhadas e sem o contador na barra (patch v1.10.14):** ao lado do seletor de fonte, o **Carregar fontes do sistema** fica em cima e o **📥 Importar fonte** embaixo, um em cima do outro, em vez de lado a lado. O info **"218 fontes do sistema"** não fica mais visível na barra — ele vai para o **mouseover** (tooltip) do "Carregar fontes do sistema": passe o mouse sobre o switch para ver quantas fontes do sistema estão carregadas. A lista de fontes do seletor continua igual (incluindo o grupo "Do sistema (N)" dentro do seletor).
- **Checkbox nunca perde o texto + menu hambúrguer (patch v1.10.19):** regra nova, em **todas** as ribbons (texto, imagens, vídeo e 3D) e nos **dois modos**: o checkbox nunca perde o texto — um checkbox ou toggle **nunca** vira só o quadradinho — "Sangria", "Marcações", "Painel lateral", "Espelho X/Y", "Mostrar no documento" continuam sempre com o rótulo visível. Antes, na compacta, o texto sumia (o "Marcações" da Sangria & Marcações virava um ☐ sem nome). E se a aba não couber na largura da janela, os grupos que não couberem vão **inteiros** para um menu **☰** no fim da aba, com o nº de grupos no botão — clique no ☰ para abrir, clique fora, no ☰ de novo ou Esc para fechar. Nada é escondido, cortado ou compactado sem texto para caber.
- **Tela & Visão na expandida, sem espremer (patch v1.10.19):** a aba **🖼 Tela & Visão** estava "horrível" na expandida, com Papel & DPI + Tela + Sangria & Marcações + Visão + Zoom espremidos numa linha só e a linha "Sangria [3] mm Marcações" cortada. Agora o grupo Papel & DPI + Tela **empilha** (o details do papel em cima, a Tela embaixo) e os grupos podem quebrar de linha em vez de espremer tudo. A Sangria empilhou em 2 linhas no v1.10.19 (Sangria em cima, Marcações embaixo) — corrigido no **patch v1.10.20** (seção 18): os três itens voltaram para **uma linha só, Sangria [3] mm Marcações**, nos dois modos e no mobile.
- **"Edição & Cores" dividida em dois ribbons (patch v1.10.19):** a aba antiga virou duas, por afinidade — **🎨 Cores** (Fundo: Remover fundo, Limpar Fundo (Seleção), Limpar Trecho (IA); Cores: Inverter Cores, Inverter Seleção, Filtros & Cores) e **🔀 Transformar** (Transformar: Espelhar Horizontal/Vertical, Girar 90°, Recortar Tela, Copiar, Cortar, Colar, Transformar (Ctrl+T); Vetor: Vetorizar (.SVG)). Nenhum botão nem atalho se perdeu, e o toggle Compacta/Expandida e o hambúrguer valem nas duas.
- **Formatação do editor de texto empilhada na expandida (patch v1.10.19):** na aba **✏️ Formatação**, os ícones empilham em 2 linhas para aproveitar o espaço, como no mockup: no grupo Estilo, **N, I, S** ficam em cima e cor / marca-texto / remover embaixo; no grupo Alinhamento, esquerda / centro em cima e direita / justificar embaixo. Só na expandida — na compacta os ícones continuam numa linha só.
- **Expandida desativada no release (patch v1.10.21):** o modo expandido ainda está muito zoado e não vai para a versão release ainda — quando o Studio é um release (`release == true`), a ribbon fica só na **compacta**. O servidor injeta `window.BT_RELEASE` no HTML (`BIAZZITECH_RELEASE=1`, ou o `.exe` congelado pelo PyInstaller, ou o launcher do `.deb`); fora do release (`release == false`, rodando do fonte), a expandida continua livre para testar e arrumar. No release, o botão **▤ Compacta / ▤ Expandida** continua visível, mas fica **cinza e desabilitado**, com o motivo no mouseover ("Ribbon expandida desativada nesta versão de release (ainda em testes) — a ribbon fica na compacta") — e mesmo que algo tente ligar a expandida, ela é forçada de volta para a compacta. A compacta continua com tudo: checkbox sempre com texto, hambúrguer ☰, divisão Cores/Transformar, Formatação empilhada, fontes padronizadas e mobile. Para testar o comportamento de release rodando do fonte, basta setar `BIAZZITECH_RELEASE=1` antes de abrir o Studio.

> [PRINT: a mesma ribbon na compacta com os checkboxes "Sangria" e "Marcações" com o texto visível, e o botão ☰ com o menu hambúrguer aberto mostrando os grupos que não couberam]

> [PRINT: abas "🎨 Cores" e "🔀 Transformar" do Editor de Imagens, e a aba "✏️ Formatação" do Editor de Texto na expandida com N, I, S em cima e o alinhamento embaixo, empilhados]

---

## 16. Junta: trabalhar a dupla linkada como uma só (unir pela sangria central)

> [PRINT: palco com a dupla junta — as duas páginas sem vão, com a faixa magenta da sangria central e o rótulo "Sangria central", e o botão "⧉ Desunir pela sangria central" na faixa de Páginas]

- **Onde:** faixa de Páginas, linha de botões acima das miniaturas — botão **⧉ Unir pela sangria central**. Ele só aparece com a **⧉ Dupla ligada** e duas páginas no spread (a última ímpar fica sozinha, sem Junta). O rótulo acima do palco passa a mostrar **"Páginas X e Y — Junta"**.
- **O que é:** as duas páginas do spread ficam juntas como **uma tela só, sem o vão**, unidas pela **sangria central** — a soma da sangria interna das duas páginas, centrada na dobra, marcada em magenta no palco, com a linha da dobra e o rótulo **"Sangria central"**. Dá para **desenhar e pintar atravessando a dobra**: o traço que cruza o meio pinta nas duas páginas, sem parar na dobra. A sangria central é só referência: a arte pode atravessá-la, como a sangria de fora do corte — o que vale na impressão é a dobra comer o centro (ver seção 12).
- **O arquivo não muda:** as duas páginas **continuam separadas no `.btpic` v2**, cada uma com as suas camadas. A Junta é só da sessão — ao clicar em **⧉ Desunir pela sangria central**, ou ao **salvar, trocar de página, reordenar ou trocar a direção**, cada lado volta para a sua página, esquerda/direita, conforme o estilo ocidental/mangá. O que você pintou atravessando a dobra fica no lado certo: a parte esquerda do traço na página da esquerda, a direita na página da direita.
- **O que funciona na Junta:** lápis, pincel, borracha, formas, balde e seleção — tudo que pinta nas camadas funciona no canvas junto, porque as camadas das duas páginas viram uma pilha só enquanto junta. Camadas novas criadas na Junta vão só para o lado onde pintaram (o outro lado não ganha uma cópia vazia). Texto e quadros de quadrinhos acompanham: o texto de cada lado continua editável, com as coordenadas de volta à página ao desunir.
- **Limites, documentados:** a **simetria fica suspensa** na Junta — o espelho é por página e o centro do canvas junto não é o centro de nenhuma das duas; desuna para voltar a usar a simetria (o modo e o centro de cada página não se perdem). A **guia 3D vira imagem** ao juntar (o guia não atravessa a dobra). As **marcações por página** (sangria, Caixa de Desenho, numeração) não aparecem no canvas junto — só a faixa da sangria central; ao desunir, elas voltam. O **undo da Junta é só da sessão junta**: ao desunir, cada página volta ao seu próprio undo — o que foi pintado fica, só o histórico junto se perde.
- **Passo a passo:** 1. Marque a dupla (seção 13) ou ligue a ⧉ Dupla num spread de duas páginas. 2. Clique em **⧉ Unir pela sangria central**. 3. Desenhe atravessando a dobra — confira a faixa magenta da sangria central. 4. Clique em **⧉ Desunir pela sangria central** e confira que cada página ficou com o seu lado do traço.

## 17. Menu de contexto da faixa de Páginas, capa, contracapa e lombada

> [PRINT: 48-menu-contexto.png — menu de contexto aberto sobre uma miniatura de página do miolo, com as opções Abrir página, Renomear…, Duplicar página, Apagar página, Mover para trás/frente, Marcar como dupla, Unir/Desunir pela sangria central e Definir como capa/contracapa]

> [PRINT: 49-capa-contracapa-lombada.png — faixa de Páginas com os botões "📕 Capa", "📗 Contracapa" e "📏 Lombada" e o palco com a página estreita da lombada]

- **Menu de contexto — onde:** faixa de Páginas, **botão direito** numa miniatura. O menu abre a página clicada primeiro e mostra só as ações **daquela página** — cada tipo tem as suas. Ele fecha com clique fora, **Esc** ou redimensionar a janela.
- **Miolo:** Abrir página, Renomear… (prompt, como renomear camada), Duplicar página, Apagar página, Mover para trás/frente (mesmo arraste da seção 14 — par marcado viaja junto, capa/contracapa/lombada não entram no miolo), Marcar como dupla com a próxima/anterior (ou Desmarcar dupla, se já for um par), Unir/Desunir pela sangria central (seção 16), Definir como capa/contracapa (desabilitado com o motivo quando já existe uma).
- **Capa/contracapa:** Abrir, Renomear…, Tirar de capa/contracapa (virar página do miolo), Remover, Duplicar desabilitado (só há uma capa e uma contracapa por arquivo).
- **Lombada:** Abrir, Renomear…, Recalcular largura da lombada, Remover, Duplicar desabilitado.
- **Página de alerta:** Abrir, Renomear…, Remover, Duplicar desabilitado.
- **Botões 📕 Capa / 📗 Contracapa / 📏 Lombada — onde:** faixa de Páginas, ao lado do botão ⚠ Página de alerta, mesmo padrão dele: clique para incluir, clique de novo (com confirmação) para remover, ✓ quando existe. **Capa** é a primeira página do livro, **contracapa** é a última (antes da lombada), **fora da numeração "Página X de Y"** e sem fazer dupla — páginas editáveis como qualquer outra, com papel/DPI/sangria herdados da atual. A posição respeita a direção de leitura porque a ordem armazenada já é a de leitura, **nos dois modos** (o mangá espelha só a folha da capa inteira na prévia: contracapa | lombada | capa vira capa | lombada | contracapa).
- **Lombada — o que é:** uma página estreita editável, a tira da encadernação. Largura = **folhas × 0,10 mm, mínimo 3 mm** (mesma conta da capa para gráfica; ex.: 80 páginas de miolo → 40 folhas → 4 mm), altura = a da página. Fica depois da contracapa, fora do miolo, sem fazer dupla e **fora da imposição da brochura** — na prévia ela é uma unidade própria depois da contracapa; no PDF em brochura ela é excluída da imposição (senão o total deixava de fechar em múltiplo de 4); no PDF normal sai como página estreita depois da contracapa. Se o miolo crescer, **Recalcular largura da lombada** no menu de contexto (página da lombada aberta) recalcula a largura.
- **Definir como capa/contracapa:** no menu de contexto de uma página do miolo, transforma ela em capa (primeira) ou contracapa (última) — se era dupla fixa, a dupla se desfaz (o parceiro volta a ser miolo sozinho). **Tirar de capa/contracapa** volta a página ao miolo, onde está. **Duplicar uma página especial não herda a flag** (a cópia nasce como miolo — o `.btpic` v2 só admite uma capa, uma contracapa, uma lombada e um alerta). **"+ Página" com a ativa especial** cria a página no fim do miolo, sem cair depois da contracapa nem da lombada. A lombada não se arrasta para o miolo e o miolo não passa da contracapa nem da lombada.
- **Passo a passo:** 1. Clique em **📕 Capa** e desenhe a capa; clique em **📗 Contracapa** e desenhe a contracapa. 2. Clique em **📏 Lombada** e confira a largura estreita (ex.: 4 mm para 80 páginas de miolo). 3. Abra a **Visualizar impressão** e confira a ordem (capa, miolo, contracapa, lombada) e a numeração só do miolo. 4. Botão direito numa miniatura e confira as opções do tipo dela.

---

## 18. Fontes padronizadas e modo mobile

> [PRINT: 52-fontes-padronizadas.png — a mesma ribbon nos dois modos (compacta e expandida) com os rótulos, botões, tooltips e a faixa de Páginas todos no mesmo tamanho de fonte, sem fonte gigante num lugar e minúscula noutro]

> [PRINT: 53-modo-mobile.png — o Studio aberto no celular (360–430 px): a gaveta da ribbon aberta pelo botão ⚙ Ações com a aba 🖼 Tela & Visão cabendo inteira, o palco com a página cabendo na tela e a faixa de Páginas com as ferramentas numa linha só que rola]

- **Escala tipográfica única (patch v1.10.20):** toda a UI usa só estes passos, definidos como variáveis CSS em `:root` no `ui/studio.css` e usados em `ui/studio.css` e em `studio_ui.html` — **--fs-xs: 10 px** (selos, ticks, notas mínimas), **--fs-sm: 11 px** (rótulos, mini-btn, legendas, texto muted), **--fs-md: 12 px** (botões, inputs, abas, texto de UI), **--fs-lg: 13 px** (mensagens, texto corrido, menus de contexto), **--fs-xl: 14 px** (marca, títulos de seção), **--fs-2xl: 16 px** (h2 de modal), **--fs-3xl: 18 px** (h2 de Projetos), **--fs-ico-sm: 14 px** (glifo de botão compacto), **--fs-ico: 20 px** (glifo de botão vertical da ribbon) e **--fs-display: 30 px** (coração do "Pague um cafézinho"). Antes havia 10,5 / 11,5 / 12,5 / 13,5 px espalhados — um botão com 11 px ao lado de um input com 12,5 px e um título com 13,5 px. Agora, para mudar o tamanho de um nível, muda-se uma variável só. **O que fica fora da escala:** o conteúdo do documento (cabeçalho/rodapé/notas da folha, sumário dentro da página, prévia do papel) e as miniaturas de página do diálogo de PDF — ali o tamanho é proporcional à folha, não é texto de UI.
- **No celular, os passos menores sobem um degrau:** em telas de até 768 px, --fs-xs vira 11 px, --fs-sm vira 12 px e --fs-md vira 13 px — o texto continua na mesma escala, só um pouco maior para leitura e toque. Os demais passos não mudam.
- **Sangria & Marcações numa linha só (patch v1.10.20, refinamento do Fausto):** no v1.10.19 a Sangria tinha ficado empilhada — checkbox Sangria numa linha, o input 3 noutra, "mm" noutra, checkbox Marcações noutra — e o Fausto devolveu o print: "isso não faz menor sentido, coloque os três itens na mesma linha". Agora os três itens ficam **numa linha só, Sangria [3] mm Marcações**, nos **dois modos** (compacto e expandido) e **no mobile**, sem empilhar sem necessidade: os três itens cabem (~275 px), os checkboxes continuam sempre com o texto visível (seção 15) e, se a aba não couber, o grupo inteiro vai para o menu ☰, nunca é partido ao meio.
- **Modo mobile — o que era o problema (patch v1.10.20):** no celular a ribbon **🖼 Tela & Visão** estourava a tela, a página ficava fora da tela e a faixa de Páginas ficava espremida. As causas e as correções: (1) a gaveta da ribbon (botão **⚙ Ações** no dock inferior) tinha grupos com largura fixa de 340–380 px (Papel & DPI + Tela, Sangria) numa gaveta de ~330 px — agora, no celular, **cada grupo vira uma linha de largura total** e os details de Papel e de Sangria perdem o max-width fixo; (2) o menu **☰** de overflow era absoluto dentro da gaveta com rolagem e ficava cortado, e o overflow não era recalculado ao abrir a gaveta (a ribbon estava escondida, com largura 0) — agora o ☰ vira uma **folha inferior fixa, acima do dock**, e o overflow é recalculado ao abrir a gaveta; (3) a faixa de Páginas quebrava as ferramentas em 3–4 linhas, que comiam a altura do palco — agora as ferramentas ficam numa **linha só que rola na horizontal** (como as toolbars do chat) e as miniaturas continuam rolando na div própria; (4) as **réguas laterais somem no celular** (22 px cada) e a página ganha esses 44 px — o toggle Régua continua valendo no desktop; (5) o editor de texto montava **duas folhas lado a lado** (Lado a Lado e Livreto) em 360 px — agora é **uma folha por linha** no celular; (6) a barra de busca do editor de texto caía fora da tela — agora fica dentro, nas duas bordas.
- **Botões tocáveis no celular:** o dock inferior (**⚙ Ações / 🖌 Ferramentas / 📚 Camadas**) tem botões de 40 px de altura e largura total (Desfazer/Refazer ficam estreitos, só com o ícone); os botões da faixa de Páginas e as abas da ribbon têm 36 px; as ferramentas no drawer têm 40 px. **Nada some:** todas as ferramentas continuam acessíveis — a ribbon, as ferramentas e as camadas abrem como gavetas pelo dock, como já era; o hambúrguer ☰ continua funcionando dentro da gaveta; a ribbon continua só compacta (seção 15) e os checkboxes continuam sempre com o texto.
- **Como testar no celular:** abrir o Studio no celular (360–430 px de largura), nos dois modos (compacto e expandido), no Editor de Imagens e no Editor de Texto: conferir que a ribbon aberta pelo ⚙ Ações cabe inteira na gaveta (Tela & Visão sem nada cortado), que a página cabe no palco, que a faixa de Páginas rola sem espremer o palco, que os botões do dock têm 40 px e que o ☰ abre os grupos que não couberam. Recapturar os prints 34 e 35 da tabela abaixo.

---


## 19. Barra lateral de ferramentas: só rolagem vertical, scrollbar temática

- **Nunca rolagem horizontal, só vertical (patch v1.10.22):** a barra lateral de ferramentas — a mesma classe `.ed-tools` nas três barras (Editor de Imagens, 168 px; Vídeo, `#vid-tools`; Modelador 3D, `#m3d-tools`, 112 px) — agora tem `overflow-x: hidden` e `overflow-y: auto`. Antes a regra só dizia `overflow-y: auto` e o `overflow-x` ficava no padrão (`visible`): com a coluna estreita, selects com opção longa ("★ Ponta da biblioteca"), linhas flex e rótulos estouravam para a direita e o texto era cortado, como no print do Fausto (Raio, Força, Modo Normal, Pintura, Pincel, Opac., Ponta, Traços, Limpar, Textura).
- **Ela se redimensiona para caber os itens dentro do limite atual:** a largura da coluna continua a atual — o que se redimensiona é o conteúdo: todo filho da barra tem `min-width: 0` e nada passa de 100% da largura (`.ed-tool-opts` e filhos, selects com `width: 100%` e `min-width: 0`). O que não cabe vai para baixo, e a rolagem que sobra é só vertical. `scrollbar-gutter: stable` reserva o espaço da barra fina para o conteúdo não pular quando a rolagem aparece ou some. O menu flyout de formas é `position: fixed`, então não é cortado pelo `overflow-x: hidden`. Recolher a barra continua escondendo o conteúdo, como antes.
- **Scrollbar com o aspecto do resto do design:** nada de scrollbar padrão do navegador — a barra fina usa as variáveis `--scroll-track` (trilho = fundo do painel), `--scroll-thumb` (polegar = borda mais clara) e `--scroll-thumb-hover` (accent), definidas em `:root` para o tema escuro e sobrescritas em `body.light-mode` para o tema claro. No Firefox, `scrollbar-width: thin` e `scrollbar-color` com as variáveis; no Chrome/Edge, as regras `::-webkit-scrollbar` com trilho, polegar arredondado com borda do trilho e hover no accent.
- **Como testar:** abrir o Modelador 3D e o Editor de Imagens, encher a barra de opções (Pintura 3D com paleta, Traços/Textura, opções do pincel) e conferir que nada é cortado à direita e que não aparece rolagem horizontal — só a vertical, fina e temática; trocar para o tema claro e conferir que a scrollbar muda junto com o painel. Recapturar os prints 36 e 37 da tabela abaixo.

[PRINT: 54-barra-lateral-sem-rolagem-horizontal.png]
[PRINT: 55-scrollbar-tema-claro-escuro.png]

---

## 20. Scrollbar temática em todas as barras de rolagem

- **A mesma folha da barra lateral, em todo o sistema (patch v1.10.24):** a scrollbar temática feita para a barra de ferramentas de desenho (seção 19) agora vale para **todas as barras de rolagem do Studio** — painéis, listas, faixa de Páginas, Timeline, editor de texto, modais, grades de modelos e qualquer div com rolagem — para ficar coerente visualmente. Antes, só a `.ed-tools` tinha a folha temática e o resto do sistema usava a scrollbar padrão do navegador, com outro trilho, outro polegar e outra largura.
- **Uma regra só, sem tocar em cada área:** em `ui/studio.css`, um seletor global `*` com `scrollbar-width: thin` e `scrollbar-color` nas mesmas variáveis `--scroll-*` (trilho = fundo do painel, polegar = borda mais clara, hover = accent), e as regras `*::-webkit-scrollbar` com 10 px de largura e de altura (vertical e horizontal), trilho, polegar arredondado com borda do trilho, hover no accent e canto com o trilho. As áreas que rolam (`.ed-layers-list`, `.doc-pages`, `.vid-timeline-wrap`, `.doc-sidebar`, `.proj-exp-tree`, `.vid-assets-list`, `.rib-overflow-menu`, entre outras, e os modais e grades com `overflow` inline no HTML/JS) passam a usar a folha **sem mudar o HTML nem o JS delas** — a regra global herda sozinha.
- **Claro e escuro:** as variáveis continuam definidas em `:root` (tema escuro) e sobrescritas em `body.light-mode` (tema claro), então a global muda junto com o tema sem duplicar valores; `:root` agora declara `color-scheme: dark`, para os controles nativos seguirem o tema escuro por padrão.
- **Nada quebra:** a regra global só muda o **aspecto** da barra, não a rolagem — nenhum `overflow` mudou, nada é cortado e nenhuma rolagem some. As barras escondidas de propósito continuam escondidas: `.toolbar`, `#m3d-obj-bar`, `#ed-pages-strip-tools` e `.vid-kf-props` têm `scrollbar-width: none` + `::-webkit-scrollbar { display: none }`, e a regra com classe tem especificidade maior que o `*` e vem depois no arquivo, então a global não as revela. A regra da barra lateral (`.ed-tools`) continua intacta, como antes. A cópia antiga `studio.css` na raiz do repositório não é servida (o servido é `ui/studio.css`, via `/ui/studio.css`) e não foi tocada.
- **Como testar:** abrir o Editor de Imagens, o Editor de Texto, a Animação / Vídeo e o Modelador 3D, rolar as listas e os painéis (camadas, páginas do documento, Timeline, lista de projetos) e conferir que **todas** as scrollbars têm o mesmo aspecto — fina, trilho do painel, polegar mais claro, hover no accent — nos dois temas (claro e escuro); conferir que as barras de rolagem escondidas de propósito (toolbar da ribbon, faixa de ferramentas de Páginas) **não** apareceram. Recapturar o print 39 da tabela abaixo.

[PRINT: 57-scrollbars-globais.png]

## 21. Acessibilidade: teclado, foco visível e contraste (WCAG 2.2 AA)

- **Auditoria completa (patch v1.10.25):** o Studio inteiro foi percorrido contra a **WCAG 2.2 nível AA** da W3C/WAI e o **WAI-ARIA Authoring Practices Guide (APG)** — o relatório, com achados, correções e o que ficou pendente de decisão, está em `docs/AUDITORIA_UI_UX_ACESSIBILIDADE.md`. Sem redesenho: o visual, os fluxos e os formatos não mudam.
- **Teclado:** o primeiro **Tab** mostra "Pular para o conteúdo". Nas **abas** (principais, editores, configurações e ribbons), **setas** trocam de aba e **Home/End** vão para a primeira/última. Nos **modais**, o foco entra ao abrir, fica preso no **Tab**, **Esc** fecha e o foco volta para o botão que abriu. No **menu de contexto da página**, setas navegam e Esc fecha.
- **Foco visível:** tudo que recebe foco pelo teclado ganha um anel de 2 px na cor de destaque, nos dois temas — dá para saber onde você está sem mouse.
- **Alvos e contraste:** botões e campos têm no mínimo **24 px** (40 px no celular); o tema claro foi escurecido onde o contraste ficava abaixo de **4,5:1** e a borda dos campos passou a ter contraste próprio. A barra de status agora é anunciada por leitores de tela, e botão só de ícone tem nome acessível (o mesmo texto do tooltip).
- **Como testar:** navegar só com **Tab/Shift+Tab** e setas pelas abas e ribbons conferindo o anel de foco; abrir um modal, apertar **Esc** e conferir que fecha e o foco volta; trocar para o tema claro e conferir leitura de botões e campos; no celular, conferir alvos de toque. Recapturar o print 40 da tabela abaixo.

[PRINT: 58-acessibilidade-foco.png]

## 22. Texto alternativo por página (alt text para leitor de tela)

- **O que é (patch v1.10.26):** cada página pode ter uma **descrição escrita pelo autor** para quem usa leitor de tela — o que acontece na arte, falas importantes. Vale para miolo, capa, contracapa, lombada e página de alerta. É **opcional**: pode ser escrita à mão ou rascunhada por IA e revisada pelo autor (patch v1.10.28, abaixo); página sem descrição não gera bloqueio nem erro.
- **Como editar:** botão direito (ou tecla de menu) na miniatura da página, na faixa de Páginas → **"Texto alternativo…"** — o item mostra **✓** quando a página já tem descrição e **(sem descrição)** quando não tem. Abre um diálogo com o campo da descrição: escreva e **Salvar descrição**, ou **Limpar** para voltar a sem descrição; **Esc**/Cancelar fecha sem mudar, e o foco volta para a miniatura.
- **Indicador discreto:** quando alguma página já tem descrição, as miniaturas ganham um selo **ALT** no canto — cheio nas páginas descritas, vazado nas que faltam. Se nenhuma página tem descrição, nenhum selo aparece (quem não usa não é punido).
- **Leitor de tela no Studio:** o palco anuncia **"Página X de Y. <descrição>"** (ou "Capa. …", "Contracapa. …", "Lombada. …") quando a página ativa tem descrição, e volta ao nome genérico quando não tem. Na Dupla, anuncia as duas páginas na ordem de leitura. A miniatura anuncia se tem ou não descrição, sem despejar o texto inteiro.
- **Onde fica salvo:** no **`.btpic` v2**, por página (chave `alt_text`; página sem descrição não grava a chave, e arquivo antigo sem a chave abre igual). Duplicar a página copia a descrição (a arte é a mesma — edite se mudar); arrastar/reordenar, marcar dupla, Junta e direção Ocidental/Mangá não perdem nem trocam as descrições. No **v1 legado** não cabe (é dado só-v2, como papel/sangria): salvar como v1 avisa que a descrição se perde.
- **Exportação — onde vai e onde não vai:** vai no **`.btpic` v2** (e, por consequência, no pacote de projeto que contém o `.btpic`) e no **PNG exportado** da página (chunk `iTXt` **Description**, UTF-8 — leitores e ferramentas de acessibilidade leem de lá); a **prévia de impressão** usa a descrição como texto alternativo da imagem da página; no **PDF**, vai quando a opção de PDF marcado está marcada (patch v1.10.29, abaixo). **Não vai** no JPG, PSD ou SVG.
- **Arquivo acompanhante (patch v1.10.27):** como o metadado do PNG pode ser removido no upload pelas plataformas, dá para exportar só as descrições em **📦 Exportar / Salvar... → Texto alternativo acompanhante (.TXT)** (legível, para colar: cabeçalho por página — "Capa", "Página 2 de 5", "Contracapa" — seguido da descrição; página sem descrição sai marcada como "(sem descrição)") ou **(.JSON)** (estruturado: lista em ordem de leitura com tipo da página, número/rótulo e `alt_text`, vazio quando não há descrição). A ordem respeita a direção de leitura (alerta antes do miolo no ocidental, depois no mangá; capa primeiro, contracapa e lombada no fim, fora da numeração). O arquivo sai em UTF-8 com o nome do documento + sufixo `_texto-alternativo.txt`/`_texto-alternativo.json`.
- **Por quadro ou página inteira (patch v1.10.28):** no diálogo, escolha **Página inteira** ou **Por quadro**. Por quadro só fica disponível quando a página tem modelo/grade de quadrinhos com quadros conhecidos — cada quadro ganha um campo, na ordem de leitura (Ocidental esquerda→direita, Mangá direita→esquerda), editável um a um; ao salvar, as descrições compõem o texto da página ("Quadro 1: …", "Quadro 2: …") e a lista por quadro fica guardada no `.btpic` v2 (campo opcional `alt_panels`, com o polígono normalizado de cada quadro; arquivo antigo abre igual). Sem grade conhecida, o diálogo explica e oferece só a página inteira — nenhum quadro é inventado. O acompanhante .TXT sai quadro a quadro e o .JSON ganha o campo opcional `alt_panels` por página (formato continua v1).
- **Rascunho por IA (patch v1.10.28):** o botão **✨ Gerar rascunho com IA** usa só os motores já configurados no Studio e só modelos que enxergam imagens, local/grátis primeiro (Ollama local com modelo de visão, Gemini, OpenRouter `:free` com visão, personalizado com visão; pagos por último). A imagem só sai da máquina ao clicar: em provedor na nuvem, a imagem da página/quadro vai para aquele provedor e pode custar conforme a conta dele; Ollama local fica no PC. O resultado é **rascunho editável**: nada é salvo sem revisar e clicar em **Salvar descrição**; erro de provedor/sem chave/sem visão mostra o motivo e mantém o texto manual. **Se os recursos de IA estiverem desativados nas Configurações do Studio, o botão fica desabilitado com o motivo e nenhuma chamada acontece** — a descrição manual, o opt-out e o alerta continuam normais.
- **Opt-out e alerta na exportação (patch v1.10.28):** em **📦 Exportar / Salvar...**, a opção **Não incluir descrições (texto alternativo) nesta exportação** faz o PNG sair sem o `iTXt` Description, sem apagar a descrição do documento (o `.btpic` continua guardando; salvar `.btpic` não perde descrição). Se houver páginas sem descrição, aparece um aviso discreto dentro do próprio modal ("N de M página(s) sem texto alternativo"), que **não bloqueia**: dá para exportar assim mesmo, **Ignorar** na hora ou **Não avisar de novo** (fica guardado no navegador).
- **PDF marcado opcional (patch v1.10.29):** em **📦 Exportar / Salvar... → PDF**, marque **Incluir texto alternativo no PDF (PDF marcado)** para a descrição definida em cada página ir no PDF como texto alternativo para leitor de tela (estrutura de tags de verdade: cada página descrita vira um elemento Figure com a descrição, na ordem de leitura — capa, alerta na sua ponta conforme Ocidental/Mangá, miolo, contracapa, lombada — inclusive na brochura e no 2 por folha, cada página com a sua descrição). Descrição por quadro entra composta no texto da página ("Quadro 1: …"). Nada é gerado na exportação: vale o que foi escrito na criação/edição da página. Página sem descrição sai sem alt inventado (artefato, o leitor pula). Sem marcar a opção, ou com o **opt-out das descrições** marcado (o opt-out vence), o PDF sai como antes, sem descrição — e a descrição continua guardada no documento. Se nenhuma página tem descrição, a opção fica desabilitada com o motivo ao lado. O título do PDF passa a ser o nome do documento.
- **Como testar:** botão direito numa miniatura → "Texto alternativo… (sem descrição)", escrever a descrição e salvar; conferir o selo **ALT** cheio nessa página e vazado nas outras, e o item do menu com ✓; salvar o `.btpic`, fechar e reabrir conferindo que a descrição continua; limpar a descrição e conferir que volta a "(sem descrição)"; exportar PNG e conferir o chunk `iTXt` Description; exportar o acompanhante em .TXT e .JSON e conferir a ordem de leitura e as páginas sem descrição marcadas. Numa página com grade, descrever **Por quadro**, salvar e conferir a composição e o acompanhante quadro a quadro (repetir em Mangá); gerar rascunho por IA e conferir que só salva depois de revisar; desativar a IA nas Configurações e conferir o botão desabilitado; exportar PNG com o opt-out marcado e conferir que sai sem descrição mas o documento mantém; conferir o aviso discreto com páginas sem descrição e o "Não avisar de novo". Exportar PDF com **Incluir texto alternativo no PDF (PDF marcado)** e conferir num leitor de PDF/leitor de tela que as descrições são anunciadas na ordem de leitura (repetir em Mangá e na brochura); exportar sem a opção e com o opt-out e conferir que sai sem descrição. Recapturar os prints 41, 42, 43 e 44 da tabela abaixo.

[PRINT: 59-texto-alternativo.png]

[PRINT: 60-texto-alternativo-exportar.png]

[PRINT: 61-texto-alternativo-quadros-ia.png]

[PRINT: 62-texto-alternativo-pdf-marcado.png]

---

## Prints pendentes (recapturar no Windows)

| # | O quê | Onde / como recapturar |
|---|---|---|
| 1 | Seletor de papel e DPI | Editor de Imagens → aba 🖼 Tela & Visão → trecho Papel / Orientação / DPI com a linha "A4 · 210×297 mm → 1240×1754 px @ 150 dpi" |
| 2 | Seletor de DPI aberto | Mesmo trecho, com o seletor de DPI aberto (72 / 150 / 300 / Personalizado) |
| 3 | Sangria ligada | A4 com Sangria 3 mm ligada: palco com a faixa magenta fora da linha de corte + campo "3 mm" visível |
| 4 | Faixa de páginas | Faixa embaixo do palco com os botões de ação centralizados acima das miniaturas + 3–4 miniaturas 64×96 + botões + Página / ⧉ Duplicar / 🗑 Apagar ao lado + botão ▾ Páginas |
| 5 | Exportar BTPIC | 📦 Exportar / Salvar... → formato BTPIC → seletor "Versão do arquivo .btpic" |
| 6 | Exportar PDF | 📦 Exportar / Salvar... → formato PDF → "Layout do PDF", "Incluir marcações (prova)" e "DPI de exportação" |
| 7 | Importar Quadrinhos | 📰 Quadrinhos → 📰 Importar Quadrinhos → grade de modelos com a linha do preset (ex.: "A4 Retrato · 150 dpi") |
| 8 | Simetria radial | Seletor "Eixo Simetria" em "Radial · 8 segmentos (✳)" + palco com as 4 linhas-guia cruzadas no centro |
| 9 | Simetria com centro movido | Mesmo desenho com o ponto azul arrastado para fora do centro da página e o traço espelhado em torno dele |
| 10 | Página dupla | Faixa de Páginas com "⧉ Dupla ✓" ativo e o palco mostrando duas páginas lado a lado com a dobra no centro |
| 11 | Visualizar impressão | Pré-visualização em tela cheia dentro do Studio, no modo Impresso, com a faixa preta da dobra no meio do spread e o aviso "Arte cruza a dobra" (e, se possível, o mesmo spread no modo Digital, emendado sem vão) |
| 12 | Ajustar modelo à Caixa de Desenho | 📰 Quadrinhos → 📰 Importar Quadrinhos → diálogo com a opção "Ajustar modelo à Caixa de Desenho" marcada e a Caixa de Desenho visível no palco |
| 13 | Marcar dupla fixa | Faixa de Páginas com duas miniaturas selecionadas e o botão "⧉ Marcar como página dupla" visível; depois as duas miniaturas com a indicação ⧉ de dupla fixa |
| 14 | Tentativa de arraste que quebraria a dupla | O mesmo par inválido (miolo 2 e 3, segunda em ordem ímpar) sendo arrastado para uma posição que quebraria ele: as duas miniaturas com a moldura vermelha só durante a tentativa e o tooltip com o motivo |
| 15 | Faixa de páginas e rótulo | Palco com o rótulo "Páginas 2 e 3" acima da visualização e a faixa com os botões de ação centralizados acima das miniaturas |
| 16 | Arrastar páginas | Faixa de Páginas com uma miniatura sendo arrastada (linha laranja de soltar visível antes/depois de outra aba) e, se possível, uma dupla fixa sendo arrastada com as duas miniaturas juntas |
| 17 | Seleção de 3 páginas | 3 miniaturas selecionadas com a moldura âmbar e o botão "Marcar como página dupla" some; depois, com só 2 selecionadas, o botão habilitado |
| 18 | Direção de leitura Mangá | Faixa de Páginas com o seletor "Direção" em "Mangá →" e o palco mostrando um spread com a primeira lida à direita |
| 19 | Página de alerta | Página de alerta no palco com o modelo "STOP! / VOCÊ ESTÁ LENDO DO LADO ERRADO!" e a miniatura com o ⚠ na faixa |
| 20 | Ribbon compacta / expandida | A mesma ribbon nos dois modos: expandida com ícones + rótulos e compacta só com os ícones, com o mouse sobre um botão mostrando o tooltip com o nome |
| 21 | Dupla no Mangá (Páginas 3 e 4) | Direção em "Mangá →", ativa na página 3 do miolo, ⧉ Dupla ✓: palco com a página 3 à direita e a página 4 à esquerda, cada uma com o seu desenho, sem replicar |
| 22 | Ribbon expandida no estilo do print 1 | Uma aba qualquer (ex.: Arquivo do editor de texto) na expandida: botões com o ícone em cima e o rótulo embaixo, agrupados com o nome do grupo embaixo ("Abrir", "Salvar e Exportar") |
| 23 | Compacta da Exibição, barra baixa | Editor de texto, aba Exibição, na compacta: barra baixa e uniforme, botões só com os ícones e os checkboxes "Painel lateral" e "Marcas de formatação" com o texto visível |
| 24 | Tela & Visão otimizada | Editor de Imagens, aba 🖼 Tela & Visão, na expandida: grupo Tela com seletor e medidas em cima e "Novo" e "Redim." embaixo; zoom e "Ajustar" compactos à direita; "Grade", "Régua", "Retícula" e "Fundo" só com o ícone |
| 25 | Formatação e Página separadas | Editor de Texto: aba ✏️ Formatação só com texto e aba 📄 Página com tamanho, orientação, estilo e "Repaginar"; na Formatação, "Carregar fontes do sistema" em cima e "📥 Importar fonte" embaixo, sem o contador visível na barra |
| 26 | Junta (dupla como uma só) | Palco com a dupla junta — as duas páginas sem vão, faixa magenta da sangria central com o rótulo "Sangria central", rótulo "Páginas X e Y — Junta" e o botão "⧉ Desunir pela sangria central" |
| 27 | Moldura vermelha só na tentativa | Tentativa de arraste de um par marcado para uma posição que quebraria ele (miolo 2 e 3): moldura vermelha nas duas miniaturas só durante o arraste, com o tooltip |
| 28 | Páginas e ferramentas em divs separadas | Faixa com 14 páginas: miniaturas rolando sozinhas na div de páginas e as ferramentas (+ Página / ⧉ Duplicar / 🗑 Apagar e os botões de ação) sempre visíveis na div de ferramentas, sem rolar; depois, faixa recolhida (▸ Páginas) com só o botão visível |
| 29 | Várias duplas na prévia | Prévia com 3 pares marcados (1,2), (3,4) e (5,6) aparecendo como 3 spreads seguidos, e o PDF 2-por-folha com as mesmas 3 folhas |
| 30 | Menu de contexto da faixa de Páginas | Menu de contexto aberto sobre uma miniatura de página do miolo, com as opções do miolo (Abrir, Renomear…, Duplicar, Apagar, Mover, Marcar como dupla, Unir/Desunir, Definir como capa/contracapa) |
| 31 | Capa, contracapa e lombada | Faixa de Páginas com os botões "📕 Capa", "📗 Contracapa" e "📏 Lombada" e o palco com a página estreita da lombada |
| 32 | Checkbox sempre com texto + hambúrguer | Ribbon na compacta com os checkboxes "Sangria" e "Marcações" com o texto visível; depois, janela estreita com o botão ☰ e o menu hambúrguer aberto mostrando os grupos que não couberam |
| 33 | Edição & Cores dividida + Formatação empilhada | Editor de Imagens: abas "🎨 Cores" e "🔀 Transformar" separadas; Editor de Texto, aba "✏️ Formatação" na expandida, com N, I, S em cima e o alinhamento embaixo, empilhados |
| 34 | Fontes padronizadas | A mesma ribbon nos dois modos (compacta e expandida) com rótulos, botões, tooltips e faixa de Páginas todos no mesmo tamanho de fonte, sem fonte gigante num lugar e minúscula noutro |
| 35 | Modo mobile no celular | Studio aberto no celular (360–430 px): gaveta da ribbon pelo ⚙ Ações com a aba 🖼 Tela & Visão cabendo inteira, palco com a página cabendo na tela e faixa de Páginas com as ferramentas numa linha só que rola |
| 36 | Barra lateral sem rolagem horizontal | Barra lateral do Modelador 3D com muitos itens cabendo na largura, sem nada cortado à direita e sem rolagem horizontal |
| 37 | Scrollbar no tema claro e escuro | A mesma barra com a rolagem vertical fina no tema escuro e no tema claro |
| 38 | Primitivas 3D com o ícone da forma | Aba Primitivas do Modelador 3D com os cinco botões mostrando o ícone da sua forma (esfera, cubo, cilindro, pirâmide e trapézio) em vez do “+” genérico |
| 40 | Acessibilidade: foco visível no teclado | Editor de Imagens navegando só com Tab: anel de foco visível num botão da ribbon ou da faixa de Páginas; se der, o mesmo no tema claro |
| 41 | Texto alternativo por página | Diálogo "Texto alternativo" aberto sobre uma página (campo com uma descrição escrita) e, atrás, a faixa de Páginas com o selo ALT cheio numa miniatura e vazado em outra |
| 42 | Exportar texto alternativo acompanhante | 📦 Exportar / Salvar... com o formato "Texto alternativo acompanhante (.TXT)" selecionado e a dica do arquivo em ordem de leitura |
| 44 | Texto alternativo no PDF marcado | 📦 Exportar / Salvar... com o formato PDF selecionado, a opção "Incluir texto alternativo no PDF (PDF marcado)" marcada e a nota com quantas páginas têm descrição; se der, o mesmo modal com o opt-out marcado desabilitando a opção |
| 43 | Texto alternativo por quadro + IA | Diálogo "Texto alternativo" no modo Por quadro (campos Quadro 1/2/… na ordem de leitura) com o botão "✨ Gerar rascunho com IA" e o aviso de privacidade; se der, o modal de exportação com o opt-out e o aviso discreto de páginas sem descrição |
| 39 | Scrollbar temática em todas as barras | O mesmo painel com rolagem em duas áreas diferentes (ex.: lista de camadas e faixa de Páginas do documento, ou Timeline e lista de projetos) mostrando a mesma scrollbar fina temática; depois, o mesmo no tema claro |

Depois de recapturar, salve em `docs/img/` como `19-papel-dpi.png`, `20-dpi-aberto.png`, `21-sangria.png`, `22-faixa-paginas.png`, `23-exportar-btpic.png`, `24-exportar-pdf.png`, `25-importar-quadrinhos.png`, `26-simetria-radial.png`, `27-simetria-centro-movido.png`, `28-pagina-dupla.png`, `29-visualizar-impressao.png`, `30-marcar-dupla.png` e `31-dupla-invalida.png` e `32-ajustar-caixa.png` e `33-faixa-paginas-rotulo.png` e `34-arrastar-paginas.png` e `35-selecao-3-paginas.png` e `36-direcao-leitura.png` e `37-pagina-alerta.png` e `38-ribbon-compacta.png` e `39-dupla-manga.png` e `40-ribbon-expandida-estilo.png` e `41-ribbon-compacta-exibicao.png` e `42-ribbon-tela-visao.png` e `43-doc-format-pagina.png` e `44-junta.png` e `45-moldura-vermelha-arraste.png` e `46-faixa-paginas-divs-separadas.png` e `47-varias-duplas-previa.png` e `48-menu-contexto.png` e `49-capa-contracapa-lombada.png` e `50-ribbon-checkbox-hamburger.png` e `51-edicao-cores-dividida.png` e `52-fontes-padronizadas.png` e `53-modo-mobile.png` e `54-barra-lateral-sem-rolagem-horizontal.png` e `55-scrollbar-tema-claro-escuro.png` e `65-primitivas-icone-forma.png` e `57-scrollbars-globais.png` e `58-acessibilidade-foco.png` e `59-texto-alternativo.png` e `60-texto-alternativo-exportar.png` e `61-texto-alternativo-quadros-ia.png` e `62-texto-alternativo-pdf-marcado.png` e troque cada marcador `[PRINT: ...]` pela imagem correspondente, no padrão das seções dos outros manuais (uma linha de imagem apontando para `img/NN-nome.png` com a legenda do print).

