# Lista completa de vínculos no Excel

A planilha lê a visão **`vw_depara_completo`** do Supabase. Ela junta:

- a **base original** de vínculos (aba `todasBases`), sem os itens que a equipe excluiu ou substituiu no app;
- os **vínculos manuais** criados ou alterados no app.

| Coluna | O que é |
| --- | --- |
| `origem` | `Base original` ou `Manual` |
| `cod_cliente` | vazio = vale para todos os clientes |
| `cod_sap` | código SAP (só na base original) |
| `cod_item`, `desc_item` | item no GTplan |
| `cod_cbs`, `desc_cbs` | produto CBS no TOTVS (6 dígitos) |
| `multiplo` | múltiplo (caixaria) do código CBS, calculado como no app |
| `multiplo_origem` | de onde veio o múltiplo (definido pelo usuário, planilha, descrição, vínculo manual) |
| `criado_em` | data do vínculo manual |

Quando a coluna `multiplo` vem vazia, o app usa o valor do TOTVS na hora do cruzamento.

---

## Parte 1 · Preparar o banco (uma vez só, quem administra o Supabase)

1. Abra o arquivo `supabase/vinculos_excel.sql` e troque `TROQUE-ESTA-SENHA` por uma senha forte.
   Guarde essa senha: ela é do usuário **excel_leitura**, que só consegue **ler** os vínculos.
2. No Supabase, entre no projeto e abra **SQL Editor → New query**.
3. Cole todo o conteúdo do arquivo e clique em **Run**. Deve aparecer "Success".

## Parte 2 · Enviar a base original (automático)

1. Abra a versão nova do app e entre na nuvem (**Configurações → Nuvem (equipe)**).
2. Na primeira vez, o app envia a base original sozinho.
3. Para conferir, veja a linha **"Base original na nuvem: N itens"** na mesma tela.
   Se não aparecer, clique em **Enviar base original para a nuvem**.

Depois disso, a base só é trocada quando alguém importar um `importador_gtplan.xlsm` novo
(em **Atualizar bases e backup**). Os vínculos manuais aparecem na planilha assim que são salvos.

## Parte 3 · Ligar a planilha sem instalar nada (recomendado)

Este caminho usa a API do Supabase. O Excel já sabe falar com ela, então não precisa de Npgsql nem de outro driver.

**No Supabase (uma vez só):**

1. Abra **SQL Editor → New query**, cole o conteúdo de `supabase/excel_sem_driver.sql` e clique em **Run**.
2. Embaixo aparece uma linha **"chave do Excel (copie)"**. Copie esse código.
   Ele só serve para **ler** a lista de vínculos. Trate como senha: quem tiver a chave consegue ver a lista.

**No Excel:**

1. **Dados → Obter Dados → De Outras Fontes → Consulta em Branco**.
2. No Power Query, clique em **Editor Avançado** (aba Página Inicial).
3. Apague o que estiver lá e cole todo o conteúdo de `docs/excel-vinculos.pq`.
4. Troque `COLE-A-CHAVE-AQUI` pela chave copiada (mantenha as aspas) e clique em **Concluído**.
5. Se o Excel pedir credenciais, escolha **Anônimo** e clique em **Conectar**.
   Se perguntar sobre **níveis de privacidade**, escolha **Organizacional** e salve.
6. Renomeie a consulta para `Vinculos` (à direita) e clique em **Fechar e Carregar**.

Para atualizar, use **Dados → Atualizar Tudo** (ou as opções de atualização automática da Parte 5).

> A chave fica dentro do arquivo `.xlsx`. Se a planilha for parar com alguém de fora, troque a chave
> (o comando está no fim do `excel_sem_driver.sql`) e cole a nova na consulta.

### Se der erro neste caminho

| Mensagem | O que fazer |
| --- | --- |
| `Chave do Excel inválida` | Confira se colou a chave inteira, sem espaços, entre as aspas. |
| `Could not find the function public.depara_excel` | O `excel_sem_driver.sql` ainda não foi rodado (ou foi rodado antes do `vinculos_excel.sql`). |
| Tabela vazia ou só com `Manual` | A base original ainda não foi enviada: veja a Parte 2. |

---

As Partes 4 e 5 abaixo são o caminho alternativo, pelo conector PostgreSQL. Ele precisa do Npgsql instalado.

## Parte 4 · Pegar os dados de conexão (só no caminho com driver)

1. No Supabase, clique no botão **Connect**, no topo da página do projeto.
2. Na janela "Connect to your project", escolha o cartão **Direct** (Connection string).
3. Troque o tipo de conexão (campo **Method** / **Connection method**, que vem como *Direct connection*)
   para **Session pooler**. Se pedir um formato, escolha **View parameters** (ou *Parameters*) para ver os campos separados.
4. Anote:
   - **Host**: termina em `pooler.supabase.com` (ex.: `aws-0-sa-east-1.pooler.supabase.com`)
   - **Porta**: `5432`
   - **Banco**: `postgres`
5. O usuário é: **`excel_leitura.olgmdwmjefadyfhcugzp`** (o nome, um ponto e o código do projeto).
   O Supabase mostra `postgres.olgmdwmjefadyfhcugzp`; troque só a parte antes do ponto.

> Use o *Session pooler*. O endereço `db.olgmdwmjefadyfhcugzp.supabase.co` (Direct connection)
> só funciona em redes com IPv6 e costuma falhar na rede da empresa.
> Se a tela mudar de novo, o que importa é achar um host que termine em `pooler.supabase.com`.

## Parte 5 · Ligar a planilha pelo conector PostgreSQL

1. No Excel, vá em **Dados → Obter Dados → Do Banco de Dados → Do Banco de Dados PostgreSQL**.
2. Preencha:
   - **Servidor**: `<host do pooler>:5432`
   - **Banco de dados**: `postgres`
   - Clique em **OK**.
3. Na tela de credenciais, escolha **Banco de dados** (à esquerda) e informe:
   - **Usuário**: `excel_leitura.olgmdwmjefadyfhcugzp`
   - **Senha**: a da Parte 1
   - Clique em **Conectar**. Se aparecer um aviso sobre criptografia, clique em **OK**.
4. No Navegador, abra **public** e marque **vw_depara_completo**.
5. Clique em **Carregar**. A tabela vai para uma aba nova.

### Atualizar

- Para atualizar na hora: **Dados → Atualizar Tudo**.
- Para atualizar sozinho: **Dados → Consultas e Conexões**, clique com o botão direito na consulta,
  depois em **Propriedades**, e marque **Atualizar dados ao abrir o arquivo**
  (ou **Atualizar a cada N minutos**).

A senha fica guardada no Excel de quem configurou, não dentro do arquivo `.xlsx`.
Quem receber a planilha precisa informar a senha uma vez no próprio computador.

### Se der erro

| Mensagem | O que fazer |
| --- | --- |
| Pede para instalar um provedor (Npgsql) | Instale o provedor indicado pelo Excel e reabra o Excel. |
| `password authentication failed` | Confira o usuário (com `.olgmdwmjefadyfhcugzp` no fim) e a senha. |
| Tempo esgotado / host não encontrado | Confira se usou o host do **Session pooler**, com a porta 5432. |
| Tabela vazia ou só com `Manual` | A base original ainda não foi enviada: veja a Parte 2. |
