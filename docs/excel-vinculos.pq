// Consulta do Power Query: lista completa de vínculos De-Para (sem driver).
// Excel → Dados → Obter Dados → De Outras Fontes → Consulta em Branco → Editor Avançado → colar tudo.
// Troque só COLE-A-CHAVE-AQUI pela chave que o script supabase/excel_sem_driver.sql mostrou.
let
    Url    = "https://olgmdwmjefadyfhcugzp.supabase.co",
    ApiKey = "sb_publishable_kg9MFVn7lO4xGBXPWKZWIA_4wWtlK1g",   // chave pública do app (não é segredo)
    Chave  = "COLE-A-CHAVE-AQUI",

    Resposta = Web.Contents(Url, [
        RelativePath = "rest/v1/rpc/depara_excel",
        Headers = [
            apikey = ApiKey,
            #"Content-Type" = "application/json",
            #"x-chave-excel" = Chave
        ],
        Content = Text.ToBinary("{}")
    ]),
    Linhas = Json.Document(Resposta),
    Colunas = {"origem", "cod_cliente", "cod_sap", "cod_item", "desc_item", "cod_cbs", "desc_cbs", "multiplo", "multiplo_origem", "criado_em"},
    Tabela = Table.FromRecords(Linhas, Colunas, MissingField.UseNull),
    Tipos = Table.TransformColumnTypes(Tabela, {
        {"origem", type text}, {"cod_cliente", type text}, {"cod_sap", type text},
        {"cod_item", type text}, {"desc_item", type text}, {"cod_cbs", type text},
        {"desc_cbs", type text}, {"multiplo", Int64.Type}, {"multiplo_origem", type text},
        {"criado_em", type datetimezone}
    })
in
    Tipos
