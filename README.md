# GTplan Follow-up Studio

Aplicação web client-side (HTML, CSS e JavaScript puro) para triagem, cruzamento e resposta de follow-up no novo layout de **24 colunas** do portal GTplan (multi-cliente: Amil, Dasa, etc.), substituindo o fluxo legado em Excel/VBA (`importador_gtplan.xlsm` + macros).

## Funcionalidades

- **Ingestão Drag & Drop em memória:** lê o CSV novo do GTplan (24 colunas) e a planilha `bimestreamil.xlsx` diretamente no navegador (leitor XLSX seletivo zero-dependência para `Dados Simplificados`, `Bimestre`, `AjusteRemessa`, `SemContrato`, `LojasNoGtplan` e `leadtime`).
- **Cruzamento multi-cliente:**
  - De-Para de itens em cascata (`customDePara` por cliente → `todasBases` → fallback de CBS de 6 dígitos).
  - Busca de OC no TOTVS priorizando `Núm. OC` → `Cód. OC Externo` (ignorando `0`/vazio) → tokens numéricos em `Msg. Nota`.
  - Validação de caixaria (múltiplo), divergência de valor (tolerância configurável, 3% de fábrica), itens Spot (`SemContrato`), ajuste de remessa e cálculo de dias úteis com feriados e exceções configuráveis por cliente/estabelecimento.
- **Triagem visual e edição não-rígida:**
  - Cards de filtro (`Total`, `Prontas / Alteradas`, `Sem Motivo`, `Sem De-Para`, `Divergências`, `Motivos p/ Revisar`, `Sem Alteração`).
  - Campo **Observação** totalmente editável (texto livre + inserção rápida de `dd/mm:` + popover de Frases Padrão). Em linhas **sem motivo**, o campo sugere as frases enquanto se digita e a escolha já define o motivo.
  - Seletor pesquisável de **Motivo** filtrado dinamicamente pelo `Cód. Cliente` da linha, com sugestão semântica e matriz de revisão.
- **Tema claro ou escuro:** botão no cabeçalho; a escolha fica salva em cada navegador (cores em `styles/theme-dark.css`).
- **Exportação segura em lotes:** gera CSVs no layout exato de 24 colunas (`UTF-8 BOM`, `;`, `ID Ordem` com `'`, nome sem acentos/`ç`) fatiando automaticamente em arquivos de até **1.000 linhas**.

## Como executar

- **Modo offline (arquivo único):** abra `dist/gtplan-followup.html` diretamente no navegador.
- **Servidor local:** execute `start.bat` (ou `node server.mjs`) e acesse `http://127.0.0.1:4173/`.
- **Gerar bundle após alterações em `src/`:** `node build.mjs`
- **Rodar testes automatizados:** `node --test tests/engine.test.mjs tests/depara-cloud.test.mjs tests/logistica.test.mjs tests/vinculos-export.test.mjs tests/prazos-uf.test.mjs tests/regras.test.mjs tests/relevancia.test.mjs tests/feriados.test.mjs`

## Regras personalizadas

Em *Configurações → Regras personalizadas*: **se** um ou mais campos baterem (GTplan, TOTVS ou situação calculada), **então** usar
um motivo, uma observação e/ou um prazo. As regras entram depois do cálculo automático. Para cada coisa (motivo, observação, prazo)
vale a primeira regra da lista que bater. Antes de salvar, a tela mostra quantas linhas carregadas mudam, com exemplos. Linhas
editadas à mão não mudam. Motivo que o cliente não tem fica em branco, para a pessoa escolher.

## Dados que antes eram fixos

- **Parâmetros do cálculo:** tolerância de valor, dias de cada regra, palavras procuradas na observação e textos gerados.
- **Prazos e feriados:** exceções pelo nome do estabelecimento (ex.: Santa Helena +2 dias, Santa Joana texto curto).
- **Consultar e editar bases:** itens, motivos, hospitais, mapa de motivos e frases. As edições ficam separadas da base original:
  importar uma base nova não as apaga, e dá para voltar ao original.

Fica salvo só o que foi mudado em relação ao padrão, e vai para a nuvem da equipe junto com o resto.

## Ordem de relevância dos motivos

Vale o primeiro que bater, na mesma ordem da coluna S do Excel: descontinuado → cancelado / fora do portfólio → não recebido →
saldo eliminado → embalagem → valor → recusa, entrega parcial ou entrega confirmada pela transportadora → **falta** →
**indisponível** → atraso da transportadora → entregue (pelo prazo) → fora do leadtime → na data → faturado → em faturamento.

- **Bloq. Estoque 02 ou 03** no TOTVS é sempre falta, mesmo que o `Saldo Disp.` mostre quantidade (no bloqueio manual ele repete
  a quantidade do pedido). A lista de bloqueios é editável em *Parâmetros do cálculo*.
- Item que **não foi achado no TOTVS** e já estava "em falta" no portal continua em falta; não vira "entrega prevista".

As regras personalizadas entram depois e podem mudar o motivo de qualquer linha.

## Item em falta: data e observação

- **Nova Prev. Entrega:** quando a coluna `Ruptura` do TOTVS tem data futura, o prazo (faturar + entrega) conta a partir dela.
  Sem previsão, continua contando de hoje.
- **Observação:** é refeita todo dia com a `Ruptura` atual. Se nada mudou, fica o texto com a data em que foi informado.
  Texto de falta escrito à mão não é trocado.
- **Ruptura vencida** vale como "sem previsao". Sem ano na planilha, "05/01" em dezembro é do ano seguinte e "30/dez" em janeiro
  é do ano que passou.

## Item fora do portfólio (999999)

Item vinculado a `999999` aparece como **Fora do portfólio** e responde "Item nao faz parte do portfolio". Não é definitivo: se o
TOTVS faturar o item com outro código, ou se alguém vincular um CBS de verdade depois, esse código passa a valer.

## Prazo de entrega (dias úteis)

Vale o primeiro que existir: aba **Hospitais** (cliente/loja ou estabelecimento) → **tabela por estado** → aba `leadtime` do
`bimestreamil.xlsx` (só para estado fora da tabela) → 1 dia útil. As exceções de *Prazos e feriados* são aplicadas depois.

Na tabela por estado o prazo é de **capital** quando a coluna `Cidade` da aba Bimestre é a capital do estado, ou quando a
transportadora está na lista das que contam como capital (ex.: MEDICALOG). O resto é **interior**, inclusive sem cidade informada.
A tabela é editada ou importada em *Configurações → Prazos e feriados* e vai para a nuvem da equipe. Pedido **sem NF** soma antes o
prazo interno para faturar (1 dia útil, editável na mesma tela), para todos os clientes. Passe o mouse na
**Nova Prev. Entrega** para ver o prazo usado e de onde ele veio.

## Feriados

Em *Configurações → Prazos e feriados*, cada feriado tem uma abrangência:

| Abrangência | Vale para |
| --- | --- |
| Nacional | todos os pedidos |
| Estadual | entregas no estado |
| Municipal | entregas na cidade (coluna `Cidade` da aba Bimestre); sem cidade informada, não é considerado |

- Datas cadastradas antes desta separação ficam como nacionais. A tela marca as que não são feriado nacional de lei; use **Mudar**
  para passar a estadual ou municipal.
- Os dias **para faturar** seguem os feriados do local de onde a CBS fatura (na mesma tela). Sem local, contam só os nacionais.
- **Colar uma lista de feriados** inclui vários de uma vez, copiados do Excel (Data, Esfera, UF, Cidade, Nome). A tela mostra antes
  quantos entram; repetidos e regionais em data de feriado nacional ficam de fora.
- Na planilha de prazos, as colunas `Nome`, `UF` e `Cidade` à direita de `Feriados` são opcionais: sem UF é nacional.
- Passe o mouse na **Nova Prev. Entrega** para ver os feriados estaduais e municipais que pesaram na data.

## Rastreio da transportadora (aba Bimestre)

Quando o `bimestreamil.xlsx` tem a aba **Bimestre** (cabeçalho na linha 2), o app lê a **Situação** do pedido no TOTVS
e o rastreio da transportadora (**Status Transportadora**, **Previsão Entrega**, **Entregue Em** e os links de
**Rastreio**/**Comprovante**). O rastreio só é usado quando é da mesma NF que vai na resposta. Sem a aba, nada muda.

| Situação | Resposta |
| --- | --- |
| Transportadora confirmou a entrega | `Entregue em dd/mm, sob NF X` e Nova Prev. = data real (com ressalva: `Entregue com ressalva em dd/mm…`) |
| Em trânsito, previsão ainda não venceu | `Entrega prevista para dd/mm` com a previsão da transportadora |
| Em trânsito, previsão vencida há até 7 dias | `Em transito com atraso na transportadora, entrega prevista para <próximo dia útil>` |
| Previsão vencida há mais de 7 dias sem baixa | regra antiga por prazo + aviso **Conferir entrega** (o status costuma estar parado) |
| Recusa / devolução | `Entrega recusada no recebimento em dd/mm, NF X` / `NF X em devolucao pela transportadora` |
| Situação "Faturado parcial; …" | `Entrega parcial em dd/mm, sob NF X. Saldo restante em falta…` (previsão do saldo pela coluna Ruptura) |
| Situação "Resíduo eliminado" | `Item nao sera atendido (saldo eliminado), favor cancelar a OC` |
| Sem NF, consulta falhou ou NF não localizada | regra antiga por prazo (SLA + 3 dias) |

Esses casos aparecem no cartão **Ocorrências** e como etiquetas na coluna Status. A coluna do item mostra a situação
do pedido ou o rastreio, com os links para conferir. As intenções novas (entrega parcial, recusa/devolução e atraso
na transportadora) já reconhecem os motivos "11. Entrega parcial", "12. Recusa no recebimento" e
"2. Atraso na entrega" (ou "Problemas com transportadora"); confira em **Revisar motivos**.

## Vincular mais de um código CBS a um item

Quando uma linha fica **Sem Motivo** porque o TOTVS faturou a OC com outro código (produto substituto),
a coluna **CBS** mostra um botão `+ CBS` (verde com o código sugerido quando há um provável).
O popover lista o que o TOTVS tem naquela mesma OC e ainda não cruzou com nenhuma linha do CSV,
do mais parecido para o menos parecido. Um clique em **Vincular** salva o vínculo (por padrão para todos os clientes;
marque *Só para o cliente* para restringir) e recalcula o lote. Vínculos cadastrados no app têm prioridade sobre a planilha. Também é possível digitar vários códigos separados por vírgula, aqui ou em
*Configurações → Vínculos de itens e frases*.

## Onde os dados ficam salvos

- **Sem nuvem (padrão):** vínculos, motivos revisados, frases, feriados e prazos ficam no IndexedDB do navegador.
  Somem se os dados do navegador forem limpos; use *Atualizar bases e backup → Baixar backup*.
- **Com nuvem (Supabase):** rode `supabase/schema.sql` no SQL Editor do projeto, desligue o cadastro aberto,
  crie os usuários da equipe e entre em *Configurações → Nuvem (equipe)* com a URL e a anon key.
  O projeto da CBS já vem configurado em `DEFAULT_CLOUD` (só é preciso o login). Para trocar de projeto, edite
  `src/storage/cloudRepository.js` e rode `node build.mjs`. A anon key é pública por design;
  quem protege os dados é o Row Level Security (só usuários logados).
  Os arquivos CSV e a planilha TOTVS nunca saem do navegador.

## Vínculos no Excel

Para baixar um `.xlsx` avulso, use **Exportar somente os vínculos** em *Configurações → Vínculos de itens e frases*
(ou em *Atualizar bases e backup*): só os manuais ou a lista completa. Para uma planilha que se atualiza sozinha:

Rode `supabase/vinculos_excel.sql` no SQL Editor (troque a senha antes). O app passa a espelhar a base original
de vínculos na tabela `depara_base`, e a visão `vw_depara_completo` entrega a lista completa
(base sem os itens excluídos + vínculos manuais, com o múltiplo calculado como no app).
Passo a passo para ligar a planilha: [docs/EXCEL.md](docs/EXCEL.md).

## Publicar no GitHub Pages

O app é um arquivo estático, então funciona no GitHub Pages. Em *Settings → Pages* escolha **GitHub Actions**
e rode manualmente o workflow **Publicar no GitHub Pages** (`.github/workflows/pages.yml`).
Atenção: o site publicado é público e leva junto as bases embutidas (`src/data/seedData.*`).
