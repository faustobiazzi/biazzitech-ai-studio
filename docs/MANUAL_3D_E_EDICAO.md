# 🗿 Manual das Novidades — Modelador 3D, Guia 3D, Rig 2D, Seleção e Máscara VTuber

Guia rápido das novas ferramentas integradas entre o **Modelador 3D**, o **Editor de Imagens** e a aba **Animação / Vídeo** (v1.8.0).

---

## 1. Modelador 3D: Ribbon, Multi-Objetos, Agrupamento e Barra de Apoio

![Modelador 3D — Ribbon, Multi-Objetos e Barra de Apoio](img/14-modelador-3d.png)

- **Ribbon separada por categorias:**
  - **📄 Arquivo:** `📄 Novo (Limpar Palco)`, `📂 Abrir .bt3d`, `📥 Importar .OBJ/.STL`, `💾 Salvar .bt3d`, `⬇ .OBJ` e `⬇ .STL`.
  - **🧱 Objetos & Formas:** primitivas (Esfera, Cubo, Cilindro, Pirâmide e Trapézio, cada botão com o ícone da sua forma em vez do “+” genérico — patch v1.10.23; `+Dorso`, `+Mão`, `+Boneco`), inserir primitiva constrói a forma direto, sem executar código (`eval`), patch v1.10.36; opção **`Adicionar ao palco`** (empilha novas peças sem apagar as existentes), seletor de objetos, **`🔗 Agrupar`**, **`🔓 Desagrupar`** e **`🗑️`** (excluir selecionado).
  - **🔨 Malha & Simetria:** `▦ Subdividir`, `Simetria X` e `Arame`.
  - **👁️ Vistas & Motor:** `⊞ 5 Vistas`, `↺ Restaurar 5` e alternância entre **Canvas 2D** e **WebGL2 (MatCap GPU)**.
- **Ferramenta `📦 Sel./Mover`:**
  - Clique para selecionar um objeto (ou todo o seu grupo).
  - `Shift + clique` seleciona ou remove múltiplos objetos para agrupar.
  - Arraste para mover; `Alt + arraste` escala; `Ctrl + arraste` rotaciona.
- **Barra de apoio do objeto:** aparece automaticamente abaixo da Ribbon quando há objeto/grupo selecionado para ajustar com precisão **Posição (`X, Y, Z`)**, **Orientação (`Rot X°, Y°, Z°`)**, **Cor de exibição**, contagem de **polígonos (`faces`)**, **Segmentos (`Seg.`)** em formas paramétricas e **`▦ +Polígonos`**.

---

## 2. Modelador 3D: 5 Vistas, Referência 2D, Zoom e Janela Destacada

![Modelador 3D — 5 Vistas Ortogonais e Livre](img/15-modelador-5vistas.png)

- Ative **`⊞ 5 Vistas`** na aba **👁️ Vistas & Motor** para trabalhar simultaneamente com **Frontal**, **Lateral**, **Superior**, **Isométrica** e **Livre**.
- **Inversão rápida de eixo:** alterne entre `Frente ⇄ Costas`, `Direita ⇄ Esq` e `Topo ⇄ Inf`.
- **Camada de Referência 2D (`Ref 2D`):** carregue uma imagem 2D translúcida em qualquer vista (não tangível pelo ponteiro) para esculpir por cima.
- **Zoom e janela separada:** use `−`, `+`, `1:1` (ou roda do mouse) em qualquer vista, ou clique no ícone de **janela destacada** para abrir a vista em uma janela auxiliar maior.

---

## 3. Botão Direito Inteligente no Modelador 3D

- **Arrastar com o botão direito:** continua orbitando a câmera normalmente.
- **Clique direito (sem arrastar):**
  - **Sobre uma junta do Rig (`🦴`):** remove o ponto imediatamente (sem precisar abrir a aba *Juntas Rig*), reconectando juntas filhas.
  - **Em qualquer ferramenta:** abre o menu flutuante no cursor para **Inverter o comando** (ex.: Clay `+ Agregar` ↔ `− Cavar`; Pintura `🖌️ Pintar` ↔ `🩹 Apagar`), **trocar de ferramenta**, alternar **Simetria X** ou **Desfazer**.
  - O botão **`⇄ Modo`** na barra lateral e a cor do anel do cursor indicam se o modo invertido está ativo.

---

## 4. Guia 3D no Editor de Imagens e Animação / Vídeo (Rascunho no 3D, Importação e Exportação)

- **Guia 3D no Editor de Imagens e na Animação / Vídeo:** as primitivas (Cubo 3D, Esfera, Cilindro, Pirâmide e Trapézio) têm o ícone da forma no botão (patch v1.10.23), com o nome no tooltip; o comportamento de adicionar ao palco não muda.

![Guia 3D — Rascunhar no 3D e Controle de Exportação](img/16-guia3d-rascunho.png)

- **Importar modelos externos:** clique em **`📥 .OBJ/.STL/.bt3d`** dentro de **Referência 3D** (Editor de Imagens) ou na aba **💡 Guia 3D** (Animação / Vídeo) para trazer esculturas do Modelador 3D ou arquivos externos.
- **`🖌️ Rascunhar no 3D`:** com o modo ativo, use **Lápis/Pincel**, **Borracha**, **Cor** e **Tamanho** da barra de ferramentas para desenhar diretamente sobre a superfície do modelo 3D.
- **Câmera: tipos de lente/projeção (patch v1.10.31):** na aba **📷 Câmera** da Guia 3D (Imagens e Vídeo), além de Yaw/Pitch/Dist/FOV, o seletor **Lente** troca a projeção: **Perspectiva** (padrão, como sempre foi), **Ortográfica** (paralelas não convergem, boa para isométrico e referência técnica, na mesma escala da perspectiva no alvo), **Fisheye** (grande-angular extrema, linhas curvam) e **Panorâmica** (cilíndrica, curva horizontal para cenário/fundo). O slider **Distorção** (0–100) controla a força nas duas últimas — em 0, volta à perspectiva. Arquivo antigo, sem esses campos, abre em Perspectiva.
- **Efeitos de foco pré-definidos (patch v1.10.31):** o seletor **Foco**, na mesma aba, oferece **Sem foco** (padrão, tudo nítido), **Retrato** (fundo desfocado), **Macro** (plano de foco bem raso), **Paisagem** (quase tudo nítido, desfoque leve) e **Tilt-shift** (faixa nítida no meio, efeito miniatura). **Dist. foco** escolhe a profundidade nítida e **Intensidade** a força do desfoque; Retrato/Macro/Paisagem desfocam pela profundidade real da cena. Handles, gizmos de luz e seleção ficam sempre nítidos. No Vídeo, mudar a distância de foco entre keyframes faz **rack focus**; tipo de lente e preset de foco trocam no ponto médio entre keyframes.
  - [PRINT: 63-guia3d-camera-foco.png — Guia 3D com Lente em Fisheye e Foco em Retrato (ou Tilt-shift), aba Câmera visível com os seletores e sliders, nos dois editores se der]
- **Referência por padrão vs. Parte da cena:**
  - Por padrão, toda camada **Guia 3D** serve apenas de referência e **não sai** na exportação.
  - Marque **`Exportar na cena`** se quiser incluir o modelo 3D (e seus rascunhos) no arquivo exportado (`PNG`, `JPG`, `PDF`, `MP4`, `GIF`).
  - Clique em **`🖼️ → Camada`** / **`🎬 → Camada`** para converter a vista 3D atual em uma camada normal de desenho ou animação 2D editável.

---

## 5. Inverter Seleção (`Ctrl+Shift+I`) e Rig 2D de Mão Articulada

![Animação / Vídeo — Rig 2D e Seleção](img/17-animacao-rig-mao.png)

- **Inverter Seleção (`Ctrl+Shift+I`):**
  - Disponível no **Editor de Imagens** (aba *Edição & Cores* e menu de contexto; funciona com seleção retangular `⬚` e laço/laço magnético) e na aba **Animação / Vídeo** (ferramenta **`⬚`** na barra lateral + botão **`⇄ Inverter Seleção`** na Ribbon).
  - Ao inverter, operações de **Delete/Backspace**, **Copiar (`Ctrl+C`)**, **Cortar (`Ctrl+X`)** e **Limpar Fundo da Seleção** passam a atuar na área externa à seleção original.
- **Wizard de Rig 2D — `🖐 Mão Articulada (5 dedos)`:**
  - Disponível em **🦴 Rig 2D** na aba **Animação / Vídeo**, com pulso (raiz), palma e 5 dedos de 2 falanges com IK nas pontas.

---

## 6. Modo Mobile do Modelador 3D

- **Modo Mobile do Modelador 3D:**
  - Em telas estreitas (`≤ 768px`), os painéis laterais (`Escultura` e `Código JS / Juntas Rig`) ficam recolhidos e abrem como gavetas flutuantes pelos botões inferiores (**`⚙ Ações`**, **`🖌 Ferramentas`**, **`🦴 Código/Rig`**), deixando o palco 3D em tela cheia com a barra de propriedades em uma linha rolável.

---

## 7. Novidades da 1.8.1 — Biblioteca 3D Compartilhada, Pastas/Limites de Rig e Múltiplas Luzes

- **Modelos 3D nos dois sentidos:** os modelos do Modelador 3D (`Dorso`, `Mão`, `Boneco` e esculturas enviadas via `💡 → Guia 3D`) ficam disponíveis com preview 3D em **`📚 Modelos 3D`** no Editor de Imagens e na Animação / Vídeo; da mesma forma, os modelos articulados da Guia 3D (`Boneco Articulado`, `Mão Articulada`, `Dorso / Cabeça`) ficam na aba **`📚 Modelos`** do Modelador 3D já trazendo suas juntas Rig.
- **Remover modelos customizados (`✕`):** cards customizados/externos exibem o botão `✕`, perguntando se deseja remover apenas da lista atual ou também apagar o arquivo do disco.
- **Pastas de Rig por objeto e limites de rotação:** organize juntas em pastas/subpastas por objeto (`📁+ Pasta`) e restrinja os eixos de cada junta (**Vertical `Rot X`**, **Horizontal `Rot Z`**, **Giro `Rot Y`**) com presets (`🔓 Livre`, `↕ Só Vert.`, `↔ Só Horiz.`, `🔒 Travar`).
- **Aba `💡 Luzes` e Painel de Pintura 3D:** adicione múltiplas luzes coloridas no Modelador 3D, use a paleta de cores/tamanho/opacidade/ponta na pintura, converta a malha em script com **`⇄ Modelo → Código`** e use **`Ctrl+Z` / `Ctrl+Y`** (até 25 ações).

---

## 8. Máscara VTuber pré-definida (mockup, patch v1.10.32)

> Os exemplos Lizandra/Lagartixa usam âncoras pré-definidas. **➕ Novo**
> e **🧭 Wizard** criam modelo próprio em etapas, com pseudo-3D
> simplificado — não é 3D real. Não há câmera virtual e gravar para a
> timeline ainda é caminho futuro.

- **Abrir:** editor de **Vídeo → Animação & Rig → 🎭 Máscara VTuber
  (mockup)**. A prévia tem fundo transparente; o quadriculado é só
  referência visual. O exemplo padrão é a **Lizandra** (arte/personagem
  do Fausto), recortada em partes PNG transparentes das folhas de exemplo:
  cabelo branco com pontas laranja, crista laranja/preta, escamas, olhos
  âmbar de pupila vertical, roupa preta/laranja e cauda. As expressões
  da folha (alegre/piscando, brava, triste/preocupada, surpresa,
  entediada, envergonhada, beicinho e piscadinha/língua) entram como
  sprites ligados aos sliders/parâmetros, por peso suave sobre o rosto
  base neutro. No seletor
  **Exemplo**, a lagartixa/gecko anterior (patch v1.10.35) continua
  selecionável, junto de **Modelo próprio**.
- **Novo/Wizard — modelo próprio:** **➕ Novo (editor livre)** começa
  em branco com todas as seções abertas, em qualquer ordem e sem
  checklist; **🧭 Wizard (guiado)** mostra uma etapa por vez, com
  orientação, checklist, etapas futuras bloqueadas até desbloquear e
  resumo final. Dá para alternar Livre/Guiado sem perder o rascunho.
  Ambos abrem o criador em **janela separada** com preview persistente
  (fechar mantém o rascunho; concluir salva na biblioteca). No topo do
  criador, em qualquer etapa/modo, **📂 Importar .btmask** carrega um
  arquivo (v2 modelo próprio ou v1 antigo) atualizando rascunho,
  preview e biblioteca **sem fechar a janela** — se o rascunho atual
  ainda não está salvo na biblioteca local, ele pede confirmação antes
  de substituir, e arquivo inválido não altera nada — e **💾 Exportar
  .btmask** salva o estado atual do rascunho/modelo. O mesmo par fica
  na etapa **Testar/Salvar**. Cada
  expressão controla **olho esquerdo, olho direito, sobrancelhas e
  boca** juntos. A etapa Corpo e acessórios tem seções **Cauda,
  Orelhas, Busto, Mãos/antebraços, Asas/acessório de costas, Brincos,
  Colares e Itens customizados**. Na
  **Biblioteca de VTubers** dá para excluir modelos seus com
  confirmação; Lizandra/Lagartixa são padrão protegidas e excluir não
  apaga `.btmask` exportado. **✨ Gerar via IA** nos itens/partes monta
  prompt do tipo de asset e devolve rascunho para
  aceitar/regenerar/descartar; com IA desabilitada nas Configurações o
  botão não aparece e o servidor bloqueia a geração.
  Etapas:
  **Imagens** (frontal de busto obrigatória; esquerda/direita/cima/
  baixo opcionais, preview/remover/trocar), **Rosto** (olhos separados,
  sobrancelhas, boca, orelhas, cabelo, rosto/base; upload ou recorte da
  frontal, posição/escala/rotação/ordem/visibilidade/âncora),
  **Expressões** (neutra, alegre, brava, triste/preocupada, surpresa,
  entediada, envergonhada, beicinho, piscadinha/língua, boca
  fechada/aberta; upload/recorte ou folha 3×3), **Corpo e acessórios**
  (pescoço/torso, busto, cauda opcional atrás ou à frente, mãos/
  antebraços à frente do corpo, asas/acessório de costas atrás do
  corpo — asas, tentáculos, pernas de aranha etc. —, acessório e itens
  customizados como brincos/colares, com rig cabeça/corpo/física/idle/
  twitch/olhar/boca), **Física** (orelhas acima/laterais/abaixo com idle
  cachorro/gato/cavalo desligável; física secundária selecionável por
  item — busto, cauda, acessório, asas/costas e mãos, cada um com
  preset Desligado/Discreto/Cartoon/Exagerado e intensidade, salvos no
  `.btmask`) e
  **Testar/Salvar**. Yaw/pitch/inclinação fazem crossfade/parallax/
  deformação leve entre frontal e vistas opcionais; sem vista, só a
  frontal se move.
- **Keyframes na timeline:** abaixo do preview, em **Live**, ajuste
  **Manter pose por (frames)** e **Interpolar até o próximo em
  (frames)** e clique **⏺ Adicionar para keyframe**. A janela não
  fecha; a pose atual entra na camada própria da personagem
  (`🎭 VTuber — <nome>`, criada ou reutilizada e selecionada, nunca a
  camada ativa qualquer). Hold mantém a pose exata e a transição
  interpola cabeça, olhos, sobrancelhas, boca e sorriso até o próximo
  keyframe. A lista na janela edita hold/transição, remove e reordena;
  salvar/abrir `.btvideo` preserva tudo.
- **O que foi reaproveitado:** o modelo é um rig compatível com o
  **Rig 2D** existente (bones, pai/filho, comprimento, ângulo,
  `bone.part`, pose e âncoras calculadas pela mesma estrutura), com
  partes em ordem de camada: asas/acessório de costas, cauda, crista,
  cabelo de trás, pescoço/ombros/busto, rosto/base, olhos,
  sobrancelhas, boca, cabelo da frente/franja, acessório e mãos/
  antebraços. **Franja sempre à frente** (ligada por padrão, no modal e
  no criador) desenha a franja por último, à frente de rosto, expressão,
  acessório e itens — corrige a quebra em que o patch de expressão
  cobria o centro da franja; **Cauda à frente** joga a cauda para a
  frente do corpo/mãos. As opções ficam no `.btmask`
  (`layerOptions`); arquivo antigo sem o campo abre com franja à frente
  e cauda atrás. Os itens são combináveis para animação em geral, não
  só VTuber/narradora: preview, OBS, keyframes da timeline e
  spritesheet/export usam o mesmo render, sem sistema paralelo. A
  etapa Expressões traz a **pré-lista pronta** (neutra, alegre, brava,
  triste/preocupada, surpresa, entediada, envergonhada, beicinho,
  piscadinha/língua, boca fechada/aberta): clique para preencher ou
  remover cada uma. **Rotação**: parte/item e personagem inteiro giram
  até 360° (slider -360° a 360°), salvo no `.btmask`, com encaixe do
  quadro sem distorcer nem cortar. O render usa o
  canvas transparente do palco de Vídeo. O código novo é o modelo
  facial pré-definido, a deformação das partes e o adaptador de face
  mesh para parâmetros.
- **Simulação sem webcam:** sliders de cabeça X/Y, inclinação, virar
  rosto, cima/baixo, piscada esquerda/direita, olhar X/Y,
  sobrancelhas, boca abrir e sorriso. **Calibrar neutro** usa a pose
  atual como referência; **Sensibilidade** e **Suavização** ajustam a
  resposta; **Mostrar âncoras/partes** exibe as caixas do modelo.
- **Desenho próprio:** escolha a parte e use **📂 Imagem da parte**
  (PNG/JPG/WebP, de preferência transparente), ou **🖼 Imagem única**
  para recortar uma imagem pelas regiões pré-definidas.
  **Restaurar exemplo** volta ao exemplo selecionado (Lizandra ou
  lagartixa) sem as imagens importadas. Cabelo, crista, cauda,
  busto/roupa e acessório têm balanço de física secundária com presets
  discretos, determinístico por parâmetros + tempo de simulação.
  A Lizandra tem **torso estático** (pescoço/ombros/alças) e **busto**
  em camada separada: o bounce translada só o busto. No modelo
  próprio, separe igual — torso parado, parte **Busto** com a física —
  e envie **olho esquerdo/direito fechado** na etapa Expressões para
  piscar trocando a imagem, sem esmaecer nem achatar; expressão
  dominante entra inteira, sem crossfade com a base.
  **💾 Exportar .btmask** / **📂 Importar .btmask** salvam e carregam
  a configuração e as partes no formato versionado `.btmask` v2
  (modelo próprio) ou v1 (exemplos antigos, que continuam abrindo); uma
  cópia leve também fica no navegador quando cabe. Isso não altera
  `.btvideo` nem `.btpic`.
- **Editar .btmask no Editor de Imagens (v1.11.7):** **🎭 Abrir
  .btmask** (Arquivo) abre a máscara sem zip: página **Base / Neutra**
  com cada parte como camada nomeada na ordem de render (vistas,
  asas/costas, cauda, crista, cabelo de trás, orelhas, torso, busto,
  rosto, olhos abertos/fechados, sobrancelhas, boca, franja,
  acessório, mãos/antebraços, itens customizados) e **uma página
  nomeada por humor/expressão**, com olhos/sobrancelhas/boca (ou patch
  legado) como camadas sobre cópias `Base — …`. Edite as camadas e
  devolva com **Exportar/Salvar → BTMASK**: o round-trip preserva
  partes, humores/componentes, nomes/ordem, transparência,
  posição/escala/rotação e metadados não editados; camada editada é
  recortada ao tamanho original da parte, apagar camada/página remove
  o slot/humor, e camada nova sem vínculo é ignorada com aviso.
  Salvar `.btpic` no meio guarda a origem para continuar. A Lizandra
  padrão (sem PNGs no arquivo) materializa as PNGs embutidas com
  aviso; editada, exporta como modelo próprio “Lizandra (editada)”.
  Checklist manual: abrir um `.btmask` próprio, conferir ordem/nomes,
  pintar numa página de humor, exportar BTMASK e reimportar na
  Máscara VTuber conferindo o humor editado.
  **Programa padrão:** com a associação ligada em Sobre/Atualizações,
  duplo clique num `.btmask` abre o Studio já no Editor de Imagens
  (inclusive se ele já estiver aberto); conferir ícone/descrição
  “Máscara VTuber do BiazziTech Studio”. Se o Windows já tiver outro
  padrão escolhido, ele não é substituído à força: use botão direito →
  **Abrir com → BiazziTech Studio → Sempre** (ou Configurações →
  Aplicativos → Aplicativos padrão). Desligar a associação no Studio
  remove o registro dele sem apagar o de outros programas.
- **Renomear página:** botão direito na miniatura → **Renomear…**,
  duplo clique na miniatura/rótulo do palco ou **F2** com a miniatura
  focada (**Shift+F10** abre o menu de contexto). O nome é referência
  do autor: aparece na faixa e no rótulo, persiste no `.btpic` v2 e
  não muda numeração, capa/contracapa/lombada/alerta, duplas,
  PDF/booklet nem texto alternativo. Num documento `.btmask`, se o
  nome da página trouxer um humor da pré-lista (ex.: “Alegre”,
  “Expressão — Brava”, “boca aberta”; caixa/acento não importam, mesma
  normalização dos auto-rigs), a página vincula automaticamente àquele
  slot e ganha o selo **🎭** na faixa. Renomear para um nome sem humor
  mantém o vínculo interno; duplicar uma página de humor não herda o
  slot — o conflito aparece com **⚠** e exportar com duas páginas no
  mesmo humor para com erro claro, sem sobrescrever silenciosamente.
- **Tutorial — monte sua própria personagem VTuber:** a Lizandra é só
  o exemplo do processo; o objetivo é cada usuário montar e subir a
  própria personagem, com arte própria ou imagens geradas.
  1. **Gere a folha do personagem** (IA gratuita/local ou desenho
     próprio; nada exige IA paga): frente, busto, fundo simples e a
     mesma personagem em expressões. Prompt de exemplo: *"folha de
     personagem anime, vista frontal de busto, fundo branco simples,
     mesma personagem em grade de expressões: neutra, alegre piscando,
     brava, triste, surpresa, entediada, envergonhada, beicinho,
     piscadinha com língua; cabelo e roupa consistentes, sem texto"*.
     Gere também vista com cauda/acessórios se o modelo tiver — foi
     assim com as folhas da Lizandra (busto + expressões e corpo
     inteiro com cauda).
  2. **Recorte por parte em PNG transparente**, na ordem de desenho:
     asas/acessório de costas, cauda, crista, cabelo de trás,
     pescoço/ombros/busto, rosto/base, olhos/pálpebras, sobrancelhas,
     boca/expressões, cabelo da frente/franja, acessório,
     mãos/antebraços. Remova o fundo e confira sobre fundo escuro:
     sem halo branco.
  3. **Reconstrua o escondido**: pele sob olhos/boca no rosto base e o
     que fica atrás de cabelo/roupa, para não abrir buraco ao mover.
     Expressões da folha viram sprites alinhados a olhos/sobrancelhas/
     boca do rosto base.
  4. **Importe na Máscara VTuber**: escolha a parte e use **📂 Imagem
     da parte** para cada PNG (ou **🖼 Imagem única** para recorte
     automático); ligue **Mostrar âncoras/partes** e alinhe cada parte
     à sua âncora, na ordem acima.
  5. **Teste a simulação**: cabeça, piscar, olhar, sobrancelhas, boca e
     sorriso; balanço de física secundária selecionável em cabelo/
     crista/busto/cauda/acessório/asas/mãos; **Franja sempre à frente**
     se a franja quebrar sobre o rosto e **Cauda à frente** se ela for
     na frente do corpo; **Calibrar neutro**, sensibilidade, suavização
     e espelho.
  6. **Salve e use ao vivo**: **💾 Exportar .btmask** / **📂 Importar
     .btmask**; OBS Browser Source em `/vtuber-obs.html` e
     rastreamento por webcam local após clique.
  7. **Áudio/voz da narradora**: o Studio ainda não gera áudio/voz da
     personagem — não há TTS. Grave/forneça o áudio externamente,
     coloque na trilha do Editor de Vídeo, selecione o clipe e use
     **👄 Sincronizar boca com o áudio** (aba Camadas & Mídia) para
     gerar keyframes editáveis de boca pela amplitude na camada
     VTuber, com Sensibilidade/Suavização. Refazer substitui só os
     keyframes gerados.
  8. **Erros comuns**: partes juntas numa imagem só, fundo branco
     virando retângulo, expressão desalinhada, buraco ao mover
     (faltou reconstruir o escondido) e PNG pesado (reduza para
     ~512–1024 px por parte). O mesmo tutorial está dentro do modal,
     em **Tutorial: seu próprio modelo VTuber**.
- **Webcam opcional (PiP na prévia):** ligue o checkbox
  **📷 Câmera / rastrear** na Máscara VTuber. A câmera aparece em PiP
  pequeno no canto da prévia do modelo e o rastreamento facial dirige
  a personagem ali mesmo, sem abrir outra tela; o botão 👁 oculta o
  PiP sem desligar o rastreamento. Desligada por padrão: nada é
  baixado e a webcam não liga até esse clique, que baixa o módulo
  externo **MediaPipe Face Landmarker**
  (`@mediapipe/tasks-vision@1.2.3`, **Apache-2.0**; bundle/WASM de
  `cdn.jsdelivr.net` e modelo de `storage.googleapis.com`) — por isso
  essa etapa precisa de internet na primeira vez. O processamento é
  local, em baixa resolução/FPS para hardware modesto; nenhum frame é
  enviado ou gravado, só parâmetros numéricos de cabeça/olhos/boca
  chegam à prévia neste PC. Desmarcar o checkbox ou fechar a janela
  para as tracks; permissão negada desmarca o checkbox com aviso e o
  modo simulado continua funcionando. A página separada
  (**🎥 Gravar / página avançada**, `/vtuber-track.html`) fica para
  gravação vídeo/microfone e uso avançado/OBS.
- **OBS:** **🟩 Página OBS transparente** abre `/vtuber-obs.html`.
  No OBS, adicione uma **Browser Source** apontando para esse endereço
  no mesmo PC/localhost (ex.: `http://127.0.0.1:9090/vtuber-obs.html`,
  ajustando a porta do Studio). O fundo é transparente; a máscara e os
  parâmetros sincronizam pelo estado local em memória. Não é uma
  câmera virtual.
- **Captura de vídeo (ribbon do Editor de Vídeo):** em
  **Camadas & Mídia → 🎥 Capturar vídeo**, grave **tela/janela/aba**
  ou **webcam** direto pelo navegador, com **🎙 Incluir microfone**
  e **🔊 Incluir áudio da tela/aba** quando o navegador oferece.
  Ao parar, o clipe `.webm` entra direto na trilha (com trilha de
  áudio vinculada quando há áudio) e pode ser baixado. A captura
  roda no navegador em contexto seguro (localhost/HTTPS) e nunca
  é silenciosa: o navegador sempre pede para escolher a tela e
  confirmar a permissão explicitamente, sem contorno desse
  seletor — o caso de uso é tutorial, como gravar a tela
  explicando cada função do Studio. Vale a tela do dispositivo
  onde o navegador está
  aberto — inclusive em acesso remoto pelo navegador. No
  APK/WebView a captura de tela pode não existir; o painel avisa
  e a webcam continua como opção quando oferecida. Fechar o painel
  ou apertar Esc durante a gravação cancela e para as tracks.
  Em hardware modesto, a câmera é protegida: o rastreamento VTuber
  usa delegate CPU do MediaPipe (GPU só como fallback), inferência
  ~10 fps, uma abertura por vez e captura × rastreamento não abrem
  segunda câmera ao mesmo tempo — o Studio avisa para desligar o
  outro. Fechar/desmarcar durante a permissão cancela a abertura.
- **Limites atuais:** pseudo-3D é crossfade/parallax/deformação, não
  reconstrução 3D; recorte é por região retangular, sem remoção
  automática de fundo; gravação de keyframes para a timeline e câmera
  virtual não fazem parte deste mockup. O botão **Gravar p/ timeline (futuro)** está
  desabilitado de propósito.
  - [PRINT: 64-mascara-vtuber-mockup.png — modal da Máscara VTuber (mockup) com a prévia transparente, sliders de simulação e botões de webcam/OBS; se der, a página OBS transparente ao lado]
  - [PRINT: 68-vtuber-novo-wizard.png — Wizard VTuber na etapa Imagens/Rosto e modelo próprio de teste na prévia]
  - [PRINT: 67-vtuber-lizandra.png — Lizandra neutra e alegre/piscando na prévia transparente, com crista/cabelo/cauda visíveis e seletor de exemplo]


## 9. Física secundária genérica no Rig 2D (pós-1.11.0)

- **Onde ligar:** Vídeo → **Animação & Rig** → **🦴 Rig 2D**. Na lista de
  ossos do wizard, cada osso (exceto a raiz) tem **Física secundária**:
  checkbox, preset **Discreto**, **Cartoon** ou **Exagerado** e sliders de
  **rigidez**, **amortecimento**, **gravidade** e **amplitude** (limite do
  desvio em graus). Mexer num slider vira **Personalizado**. O modelo
  **Física secundária — orelha e cauda (exemplo)** já vem ligado, sem
  precisar de imagem externa.
- **Para que serve:** qualquer parte mole ou pendente que deva atrasar e
  balançar em relação ao corpo — cabelo, roupa, orelha, cauda, mochila e
  afins. Anime a pose base com keyframes e **Tween**; a física reage ao
  movimento da âncora e do ângulo base. Handles de edição continuam na
  pose base, então IK e arraste de juntas não mudam.
- **Determinística:** o resultado de cada quadro é função pura das poses
  base dos quadros anteriores, do fps e dos parâmetros. Preview, scrub,
  loop e exportação (WebM/MP4/GIF e **🎞️ → Spritesheet**, que recorta a
  animação pelo mesmo render) mostram exatamente o mesmo balanço, sem
  depender do relógio nem da ordem em que você viu os quadros.
- **Arquivo:** os parâmetros ficam em `bone.physics`, campo opcional do
  rig dentro do `.btvideo`, desligado por padrão. Projeto antigo sem o
  campo abre e anima como antes; valores fora da faixa são clampados.
  - [PRINT: 66-fisica-secundaria-rig.png — wizard do Rig 2D com o modelo orelha/cauda, painel de Física secundária aberto e a cauda deslocada num quadro do meio da animação]


## Legendas SRT (v1.12.7)

No Editor de Vídeo (aba **Camadas & Mídia**), **📝 Gerar SRT** transcreve
o áudio dos clipes da timeline e desloca os timestamps pelo ponto de
cada clipe, gerando e baixando o `.srt`. Gere o SRT **só ao final do
trabalho**, quando não for realizar mais edições: editar a timeline
depois dessincroniza as legendas (o Studio confirma isso ao clicar).

O reconhecimento não exige dependência nova: se houver Whisper local
instalado, ele roda na sua máquina; senão, usa provedor já configurado
com transcrição (Groq/OpenAI), só com clique explícito e aviso de que
o áudio é enviado ao provedor. Com a IA desabilitada nas Configurações,
a transcrição fica bloqueada. Sem nenhum reconhecedor disponível, o
Studio explica o que falta e oferece gerar o SRT das camadas de
texto/legenda da timeline, com os tempos da timeline.

O SRT gerado pode abrir direto no Editor de Texto para revisão. Lá,
**📝 Abrir .SRT** preserva numeração e timestamps, e **📝 Salvar como
SRT** valida o formato ao salvar: erro de sintaxe é avisado sem
destruir o arquivo. **Salvar como SRT** também está nas opções de
saída/exportação do Editor de Vídeo.
