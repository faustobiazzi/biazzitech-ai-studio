# Auditoria de UI/UX e acessibilidade — BiazziTech AI Studio

Patch v1.10.25 (consolidação 1.11.0, `VERSION` continua 1.10.0).
Base auditada: head privado `1b0d63c` (reparo só de docs sobre
`b267073e`, v1.10.24). Auditoria feita subindo o Studio na VM e
percorrendo as telas no navegador (desktop 1440×900 e mobile
390×844), além da leitura estática de HTML/CSS/JS. Prints
antes/depois guardados fora do repo, na workspace do agente
(`a11y-prints/antes` e `a11y-prints/depois`).

## Referências usadas

- **WCAG 2.2 nível AA** — W3C Recommendation, Web Accessibility
  Initiative (WAI): https://www.w3.org/TR/WCAG22/ e a visão geral
  https://www.w3.org/WAI/standards-guidelines/wcag/
- **WAI-ARIA Authoring Practices Guide (APG)** — padrões de tabs,
  diálogo modal, menu e toolbar:
  https://www.w3.org/WAI/ARIA/apg/patterns/
- Boas práticas consagradas de UI/UX: consistência, hierarquia
  visual, feedback de estado, prevenção/recuperação de erro, alvos
  de toque e a escala tipográfica já padronizada no v1.10.20.

Critérios que guiaram as correções: 1.1.1 (texto alternativo),
1.3.1 (info e relações), 1.4.1 (uso de cor), 1.4.3 (contraste
mínimo), 1.4.10 (reflow), 1.4.11 (contraste não-textual), 2.1.1
(teclado), 2.4.3 (ordem do foco), 2.4.7 (foco visível), 2.5.8
(tamanho mínimo do alvo, 24×24 px), 3.3.1 (identificação de erro),
4.1.2 (nome, função e valor) e 4.1.3 (mensagens de status).

## Telas percorridas

Projetos (inicial), Editor de Imagens (ribbon, faixa de Páginas,
barras laterais, Referência 3D), Editor de Texto, Animação/Vídeo
(Timeline), Modelador 3D, Auxiliar de Código & Lore (chat),
Configurações (claro e escuro), modal do Guia, e mobile 390 px
(Projetos e Editor de Imagens). Sem erro de página no console em
nenhuma tela, antes ou depois.

## Achados e adequações aplicadas

| Achado (antes) | Adequação |
|---|---|
| Sem anel de foco visível (`outline: none` nos campos, nenhum `:focus-visible`) | `:focus-visible` global com outline de 2 px no accent + offset; `Highlight` em `forced-colors` |
| 59 botões visíveis abaixo de 24 px só no Editor de Imagens (51 no Vídeo, 36 no 3D, 20 no Texto) | Altura/largura mínimas de 24 px em botões e campos; 40 px no mobile; depois: 0 alvos pequenos nas telas percorridas |
| Tema claro: accent/verde/danger abaixo de 4,5:1 sobre painel alternativo; texto preto sobre accent claro a 4,18:1 | Accent/verde/danger do claro escurecidos; `--on-accent` (preto no escuro, branco no claro) |
| Borda de campo a ~1,4:1 contra o painel | `--border-strong` (≥3:1) nas bordas de select/input/textarea |
| Abas sem semântica (só classe `active`) | `role=tablist/tab/tabpanel`, `aria-selected`, `aria-controls`/`aria-labelledby`, tabindex itinerante e setas/Home/End (APG) nas abas principais, de editores, de configuração e das ribbons |
| Botão só de ícone sem nome acessível (só `title`) | Nome acessível a partir do `title` quando o texto é só símbolo/emoji |
| Ferramenta ativa indicada só pela cor/classe | `aria-pressed` nas ferramentas do Editor de Imagens |
| Modais sem foco gerenciado: Esc não fechava, Tab escapava | `role=dialog` + `aria-modal` + nome pelo título; foco entra ao abrir, fica preso no Tab, Esc fecha pelo mesmo caminho do clique fora, foco volta para quem abriu (login e loader não fecham no Esc) |
| Menu de contexto da página sem itens de menu/teclado | `role=menuitem`, nome do menu, foco no primeiro item, setas/Home/End (Esc já existia) |
| Campos sem rótulo (código 3D, select de salvar imagem, porta) | `aria-label` nos três; reserva automática a partir de `title`/`placeholder` |
| Barra de status silenciosa para leitor de tela | `role=status` + `aria-live=polite` |
| Sem atalho para pular a navegação | Skip link "Pular para o conteúdo" como primeiro Tab |
| Canvas sem nome | `role=img` + nome nos palcos de Imagens, Vídeo, 3D, spritesheet e modelo de página |
| Imagens geradas por JS sem `alt` | `alt` de reserva (título ou vazio decorativo) |
| Arte/página sem descrição do autor para leitor de tela (só nome genérico do palco) | **Resolvido depois da auditoria, no patch v1.10.26**: texto alternativo opcional por página, escrito pelo autor pelo menu de contexto da miniatura, salvo no `.btpic` v2, anunciado no palco e exportado no PNG (`iTXt` Description); PDF com tags continua passo separado |
| Animações/transições sem respeitar preferência | `prefers-reduced-motion: reduce` zera animações/transições |
| Checkbox/radio pequenos no toque | 16 px no desktop, 20 px no mobile, `accent-color` do tema |

O que já estava certo e foi mantido: `lang="pt-BR"`, viewport,
escala tipográfica única, scrollbar temática global, texto de
checkbox sempre visível, Sangria numa linha só, expandida
desativada no release, contraste de texto do tema escuro (muted
5,18:1 ou mais) e ausência de rolagem horizontal da página em
1440 px e 390 px.

## Pendente de decisão do Fausto (não implementado)

1. **Desenhar/editar só pelo teclado nos palcos** (canvas de
   imagens, Timeline, 3D): hoje o palco tem nome acessível, mas
   pintar, arrastar página/camada e orbitar continuam gestos de
   ponteiro. Alternativa de teclado é recurso novo (cursor de
   teclado, atalhos de movimento), não correção — decidir se entra
   e com que desenho.
2. **Arrastar com alternativa de clique simples** (WCAG 2.5.7):
   reordenar páginas/camadas já tem menu de contexto com Mover,
   mas arrastar a alça da Timeline e os divisores não têm
   equivalente por botões. Botões +/- de altura resolveriam.
3. **Estrutura de títulos/landmarks**: só há um `<header>` e
   nenhum `<main>`/`<h1>`; as views são `div`s. Virar landmark de
   verdade mexe na estrutura do HTML inteiro — melhor como lote
   próprio, com teste visual.
4. **Zoom de texto a 200%** (1.4.4): a escala em px e as ribbons
   densas provavelmente cortam em zoom alto; conferir no Windows
   com zoom do navegador antes de redesenhar.
5. **Alertas nativos** (`alert()`/`confirm()` espalhados): funcionam
   com teclado, mas quebram o visual e o foco; trocar por diálogo
   do Studio é mudança de fluxo.
