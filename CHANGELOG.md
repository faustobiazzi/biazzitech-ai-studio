# Registro de alterações — BiazziTech AI Studio

## v1.10.0 — 2026-12-04

### Segurança

- **Rotas de fontes e pincéis agora exigem permissão de imagens** (`ed017830`):
  importar/apagar fonte e salvar/apagar ponta de pincel pedem login com a
  permissão `imagens`; antes, qualquer um com acesso à rede podia mexer.
- **Validação do Host contra DNS rebinding** (`0d039887`): o servidor só aceita
  como local o Host que é de fato deste PC ou da rede local; um site malicioso
  cujo domínio resolva para `127.0.0.1` não passa mais.
- **CSP e `X-Frame-Options`** (`8fc9c2da`): o painel não pode mais ser embutido
  em iframe de outro site nem carregar plugins/objetos externos.
- **Atualização automática endurecida** (`7d06246f`): o repositório remoto tem
  que ser exatamente o oficial, o download tem teto de tamanho e o `SHA-256`
  continua obrigatório, com cópia de segurança e volta de versão.
- **Teto de descompressão no importador `.blend`** (`69c1b440`): arquivos
  `.blend` comprimidos com tamanho descomprimido absurdo (bomba de zip) são
  recusados antes de estourar a memória.
- **Segredo do lançador** (`788b1072`, `5eb382d4`, `3499c373`): o lançador
  (`biazzitech_studio.py`) manda um segredo gerado na subida do servidor ao
  registrar o atalho; `/api/launch/register` exige esse segredo — o valor fixo
  antigo, que qualquer site podia mandar, não vale mais.
- **Sessões expiradas são podadas** (`6cb052e9`): o dicionário de sessões não
  cresce mais para sempre.
- **Provedor personalizado não aceita base link-local** (`ec62aef3`): URL de
  provedor de imagem/texto em `169.254.x.x` é bloqueada (não dá para usar o
  painel para sondar a rede local).
- **MCP: `output_path` das imagens agora é validado** (`8bea7019`): sem destino, a imagem vai para a galeria
  (`<pasta de dados>\imagens`); nome simples idem. Caminho absoluto só dentro
  da pasta de dados, da pasta de um projeto/universo (inclusive pastas
  vinculadas externas) ou de pastas liberadas em `BIAZZITECH_MCP_OUTPUT_DIRS`.
  `..`, caminho fora das pastas, `.env`/credenciais e extensão que não seja de
  imagem são rejeitados com mensagem explicando onde salvar. A linha de comando
  local (`free_image_gen.py` / `pixai_gen.py` com `--output`) não muda: quem
  digita no próprio PC continua podendo salvar onde quiser.
- **Rate limiting nas rotas de API** (`238d0ae1`): `/api/*` e `/v1/*` passam a ter teto por minuto — 1200 por IP
  neste PC, 120 por IP na rede e 600 por usuário logado. Quem passa do limite
  recebe `429` + `Retry-After`. O login fica fora (já tem o anti-brute-force
  próprio) e `/healthz` e os arquivos estáticos também não entram no limite.

### Projetos: importar e exportar

- **Exportar/importar projetos** (`7dfee5ae`, `7ed00ef`, `f1cbcb7a`): um projeto
  (universo/lore + obras + arquivos vinculados + conversas) vira um pacote
  `.btproj.zip` versionado com manifesto; a importação pergunta onde cada
  arquivo vai parar e grava `project_import.json` com o destino.
- **Importação em rede tem limite de 60 MB** (mantido de propósito: o servidor
  lê o corpo inteiro na memória); acima disso, o painel orienta a contatar o
  administrador. Upload em partes vai até 512 MB e, no localhost, a importação
  lê o `.btproj.zip` direto do disco, sem upload.
- **Tela de importação simplificada** (`9989d2c7`, `cf49e61d`): um seletor só,
  que detecta sozinho se está em localhost (cópia local) ou na rede (upload com
  o aviso de limite). `from_path` e o seletor de arquivo só funcionam no
  localhost estrito (`49352d2e`).
- **Destino automático na importação** (`9151a846`, `114af53f`, `f725bcaa`):
  ao ler o pacote, o destino já vem preenchido com a pasta do projeto
  correspondente (ou com a sugestão de pasta nova), e o botão **Buscar** abre
  o diálogo nativo do PC (via subprocesso, com aviso e tempo limite) e preenche
  o caminho — com mensagem clara se falhar.
- **Conflitos na importação**: arquivo com o mesmo nome mostra tamanho, data
  de criação e de modificação (o que vem no pacote vs. o que já existe), com
  opção de abrir para comparar e escolher **sobrescrever / pular / renomear** —
  importar passa a ser, na prática, atualizar o ambiente.

### Projetos: pasta + `project.json` (opção 3)

- **Cada universo agora é uma pasta de verdade** (`94430810`): `<pasta de
  dados>\projetos\<nome>\` com `project.json` versionado (mesmo formato do
  manifesto `.btproj`); os arquivos vinculados são copiados para dentro, com
  caminhos relativos. `.btproj.zip` / `.btdoc` continuam sendo essa pasta
  zipada; `.btdoc` segue só-documento.
- **Compatibilidade total**: o `lore_universes.json` continua sendo a fonte da
  verdade; universo antigo (só JSON) funciona sem nenhuma ação; `project.json`
  ausente ou corrompido cai de volta para o JSON. A migração é explícita
  (opt-in), com backup e **Desfazer**; nada é movido nem apagado do original.
- **Exportação leva o `project.json` junto** (`773e7d36`) e a importação não
  força a criação de pasta vazia em `<pasta de dados>\projetos\`.
- **Excluir um projeto pergunta antes** (`b452b098`): o diálogo lista os
  arquivos com a localização e a ação **Abrir local**, e deixa escolher entre
  **Manter os arquivos** (só desvincula) ou **Deletar** (apaga a pasta do
  projeto + só os externos marcados e confirmados). O tutorial de exemplo já
  nasce no formato novo.
- **Correção da duplicação no round-trip** (`368c245b`, `d5778dc`): exportar o
  projeto de exemplo ("Crônicas de Solaris") e importar de volta no mesmo
  ambiente marcava **todos** os arquivos como novos e criava pastas gêmeas.
  Causa: a mesma pasta era coletada duas vezes (universo + obra) e o plano
  procurava o arquivo num caminho que nunca existia no disco. Agora a coleta
  deduplica por caminho canônico, o plano acha o arquivo existente (pacotes
  antigos com prefixo de escopo também) e a reimportação não duplica eventos
  nem conversas. Quem já tem pastas gêmeas no PC precisa limpar à mão (ver
  `project_import.json` e conferir os originais na raiz do projeto).

### Outros

- **Meta Muse no `.env.example`** (`7431bdb4`): `META_API_KEY=` documentado
  (provedor pago, por conta do usuário final; validado só com mocks, sem
  chamada real).
- **Abrir o painel sem pausa** (`e656c96e`, do Fausto): o atalho/script de
  abertura do painel não para mais esperando tecla.
- **Configuração do servidor de prévia** (`f2b2fc5d`, v1.9.0): `.claude/launch.json`
  e índice dos manuais em `docs/.mdstudio`.

### Pendente (não entra neste release)

- Teste manual de ponta a ponta no navegador de verdade: feito pelo Fausto no
  Windows em 04/12/2026 — importação/exportação, destino automático, Buscar,
  migração e exclusão testados; a duplicação do round-trip foi corrigida e
  confirmada na mão.
- `test_build_deb`: **não é bug** — falha só em checkout parcial (faltava
  `ui/studio.js` na árvore do trabalhador); na árvore completa, passa.
