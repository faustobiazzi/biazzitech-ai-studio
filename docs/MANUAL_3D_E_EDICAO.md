# 🗿 Manual das Novidades — Modelador 3D, Guia 3D, Rig 2D, Seleção e Máscara VTuber

Guia rápido das novas ferramentas integradas entre o **Modelador 3D**, o **Editor de Imagens** e a aba **Animação / Vídeo** (v1.8.0).

---

## 1. Modelador 3D: Ribbon, Multi-Objetos, Agrupamento e Barra de Apoio

![Modelador 3D — Ribbon, Multi-Objetos e Barra de Apoio](img/14-modelador-3d.png)

- **Ribbon separada por categorias:**
  - **📄 Arquivo:** `📄 Novo (Limpar Palco)`, `📂 Abrir .bt3d`, `📥 Importar .OBJ/.STL`, `💾 Salvar .bt3d`, `⬇ .OBJ` e `⬇ .STL`.
  - **🧱 Objetos & Formas:** primitivas (Esfera, Cubo, Cilindro, Pirâmide e Trapézio, cada botão com o ícone da sua forma em vez do “+” genérico — patch v1.10.23; `+Dorso`, `+Mão`, `+Boneco`), opção **`Adicionar ao palco`** (empilha novas peças sem apagar as existentes), seletor de objetos, **`🔗 Agrupar`**, **`🔓 Desagrupar`** e **`🗑️`** (excluir selecionado).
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

> **É um mockup/protótipo**, não um editor VTuber completo: a máscara é
> pré-definida (âncoras fixas), o yaw/pitch é aproximação 2D, não há
> câmera virtual e gravar para a timeline ainda é caminho futuro.

- **Abrir:** editor de **Vídeo → Animação & Rig → 🎭 Máscara VTuber
  (mockup)**. A prévia tem fundo transparente; o quadriculado é só
  referência visual. O personagem de exemplo é uma lagartixa/gecko laranja de olhos grandes, sorrisão e crista (patch v1.10.35), desenhada por código,
  sem asset externo e sem usar foto como textura; tronco e patas ficam fora da máscara transparente. As sobrancelhas do controle viram crista/cílios discretos sobre os olhos no exemplo.
- **O que foi reaproveitado:** o modelo é um rig compatível com o
  **Rig 2D** existente (bones, pai/filho, comprimento, ângulo,
  `bone.part`, pose e âncoras calculadas pela mesma estrutura), com
  partes em ordem de camada: cabelo de trás, rosto/base, olhos,
  sobrancelhas, boca, cabelo da frente e acessório. O render usa o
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
  **Restaurar exemplo** volta à lagartixa de código.
  **💾 Exportar .btmask** / **📂 Importar .btmask** salvam e carregam
  a configuração e as partes no formato versionado `.btmask` v1; uma
  cópia leve também fica no navegador quando cabe. Isso não altera
  `.btvideo` nem `.btpic`.
- **Webcam opcional:** **📷 Rastreamento por webcam** abre uma janela
  isolada. Nada é baixado e a webcam não liga até clicar em
  **Baixar módulo e ligar webcam** nela. Esse clique baixa o módulo
  externo **MediaPipe Face Landmarker**
  (`@mediapipe/tasks-vision@1.2.3`, **Apache-2.0**; bundle/WASM de
  `cdn.jsdelivr.net` e modelo de `storage.googleapis.com`) — por isso
  essa etapa precisa de internet na primeira vez. O processamento é
  local, em baixa resolução/FPS para hardware modesto; nenhum frame é
  enviado ou gravado, só parâmetros numéricos de cabeça/olhos/boca
  chegam ao Studio neste PC. **Desligar webcam** para as tracks;
  fechar a janela também para. Sem internet/permissão, o modo
  simulado continua funcionando.
- **OBS:** **🟩 Página OBS transparente** abre `/vtuber-obs.html`.
  No OBS, adicione uma **Browser Source** apontando para esse endereço
  no mesmo PC/localhost (ex.: `http://127.0.0.1:9090/vtuber-obs.html`,
  ajustando a porta do Studio). O fundo é transparente; a máscara e os
  parâmetros sincronizam pelo estado local em memória. Não é uma
  câmera virtual.
- **Limites atuais:** máscara editável livre, física secundária,
  gravação de keyframes para a timeline e câmera virtual não fazem
  parte deste mockup. O botão **Gravar p/ timeline (futuro)** está
  desabilitado de propósito.
  - [PRINT: 64-mascara-vtuber-mockup.png — modal da Máscara VTuber (mockup) com a prévia transparente, sliders de simulação e botões de webcam/OBS; se der, a página OBS transparente ao lado]

