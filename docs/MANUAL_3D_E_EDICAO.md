# 🗿 Manual das Novidades — Modelador 3D, Guia 3D, Rig 2D e Seleção

Guia rápido das novas ferramentas integradas entre o **Modelador 3D**, o **Editor de Imagens** e a aba **Animação / Vídeo** (v1.8.0).

---

## 1. Modelador 3D: Ribbon, Multi-Objetos, Agrupamento e Barra de Apoio

![Modelador 3D — Ribbon, Multi-Objetos e Barra de Apoio](img/14-modelador-3d.png)

- **Ribbon separada por categorias:**
  - **📄 Arquivo:** `📄 Novo (Limpar Palco)`, `📂 Abrir .bt3d`, `📥 Importar .OBJ/.STL`, `💾 Salvar .bt3d`, `⬇ .OBJ` e `⬇ .STL`.
  - **🧱 Objetos & Formas:** primitivas (`+Esfera`, `+Cubo`, `+Cilindro`, `+Dorso`, `+Mão`, `+Boneco`), opção **`Adicionar ao palco`** (empilha novas peças sem apagar as existentes), seletor de objetos, **`🔗 Agrupar`**, **`🔓 Desagrupar`** e **`🗑️`** (excluir selecionado).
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

![Guia 3D — Rascunhar no 3D e Controle de Exportação](img/16-guia3d-rascunho.png)

- **Importar modelos externos:** clique em **`📥 .OBJ/.STL/.bt3d`** dentro de **Referência 3D** (Editor de Imagens) ou na aba **💡 Guia 3D** (Animação / Vídeo) para trazer esculturas do Modelador 3D ou arquivos externos.
- **`🖌️ Rascunhar no 3D`:** com o modo ativo, use **Lápis/Pincel**, **Borracha**, **Cor** e **Tamanho** da barra de ferramentas para desenhar diretamente sobre a superfície do modelo 3D.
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

