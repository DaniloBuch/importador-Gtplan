-- =====================================================================
-- GTplan Follow-up · lista completa de vínculos para o Excel / Power BI
--
-- Rode este arquivo no Supabase → SQL Editor → New query → Run.
-- Antes, TROQUE a senha na linha marcada com  <<< TROQUE.
-- Pode rodar de novo quantas vezes quiser (não apaga vínculos).
--
-- O que ele cria:
--   1. depara_base            cópia da base original (aba todasBases), enviada pelo app
--   2. substituir_depara_base função que o app usa para trocar a base numa transação só
--   3. vw_depara_completo     base original (sem os itens excluídos) + vínculos manuais,
--                             com o múltiplo calculado igual ao app
--   4. excel_leitura          usuário só de leitura para o Excel
-- =====================================================================

-- 1. Base original ----------------------------------------------------
create table if not exists public.depara_base (
  ord       integer primary key,               -- posição na planilha (desempate do múltiplo)
  cod_sap   text not null default '',
  cod_item  text not null default '',          -- Cód. Item no GTplan
  desc_item text not null default '',
  cod_cbs   text not null,                     -- Código do produto no TOTVS (6 dígitos)
  desc_cbs  text not null default '',
  mult      integer
);
create index if not exists depara_base_cbs_idx on public.depara_base (cod_cbs);

alter table public.depara_base enable row level security;
drop policy if exists "equipe le e grava base" on public.depara_base;
create policy "equipe le e grava base" on public.depara_base
  for all to authenticated using (true) with check (true);

-- 2. Troca da base (apaga + insere + registra a versão, tudo ou nada) ---
create or replace function public.substituir_depara_base(itens jsonb, info jsonb)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  n integer;
begin
  delete from public.depara_base where true;
  insert into public.depara_base (ord, cod_sap, cod_item, desc_item, cod_cbs, desc_cbs, mult)
  select coalesce((x->>'ord')::int, (e.pos - 1)::int),
         coalesce(x->>'cod_sap', ''),
         coalesce(x->>'cod_item', ''),
         coalesce(x->>'desc_item', ''),
         coalesce(x->>'cod_cbs', ''),
         coalesce(x->>'desc_cbs', ''),
         nullif((x->>'mult'), '')::int
  from jsonb_array_elements(itens) with ordinality as e(x, pos)
  where coalesce(x->>'cod_cbs', '') <> '';
  get diagnostics n = row_count;

  insert into public.app_settings (key, value)
  values ('depara_base_info', info)
  on conflict (key) do update set value = excluded.value;
  return n;
end $$;

revoke all on function public.substituir_depara_base(jsonb, jsonb) from public, anon;
grant execute on function public.substituir_depara_base(jsonb, jsonb) to authenticated;

-- 3. Visão com a lista completa -----------------------------------------
-- Regras iguais às do app (src/core/ruleEngine.js):
--   * itens da base que alguém excluiu/substituiu (app_settings.deParaHidden) não aparecem
--   * múltiplo é do código CBS: definido pelo usuário > planilha (mais frequente)
--     > "(N)" na descrição do CBS > vínculos manuais (mais frequente)
--   * cod_cliente vazio = vínculo vale para todos os clientes
create or replace view public.vw_depara_completo
with (security_invoker = true) as
with
ocultos as (
  select jsonb_array_elements_text(case when jsonb_typeof(value) = 'array' then value else '[]'::jsonb end) as chave
  from public.app_settings
  where key = 'deParaHidden'
),
base as (
  select b.ord, b.cod_sap, trim(b.cod_item) as cod_item, b.desc_item,
         case when b.cod_cbs ~ '^\d+$' then lpad(b.cod_cbs, 6, '0') else trim(b.cod_cbs) end as cbs,
         b.desc_cbs, b.mult
  from public.depara_base b
  where not exists (
    select 1 from ocultos o
    where o.chave = trim(b.cod_item) || '|' ||
          case when b.cod_cbs ~ '^\d+$' then lpad(b.cod_cbs, 6, '0') else trim(b.cod_cbs) end
  )
),
manual as (
  select v.id, v.cod_cliente, trim(v.cod_item) as cod_item, v.desc_item,
         case when trim(v.cod_cbs) ~ '^\d+$' then lpad(trim(v.cod_cbs), 6, '0') else trim(v.cod_cbs) end as cbs,
         v.mult, v.created_at
  from public.depara_vinculos v
  where trim(v.cod_cbs) <> ''
),
definido as (
  select cbs, mult
  from (select case when e.key ~ '^\d+$' then lpad(e.key, 6, '0') else e.key end as cbs,
               case when (e.value #>> '{}') ~ '^\d+(\.\d+)?$'
                    then round((e.value #>> '{}')::numeric)::int end as mult
        from public.app_settings s,
             jsonb_each(case when jsonb_typeof(s.value) = 'object' then s.value else '{}'::jsonb end) e
        where s.key = 'cbsMult') t
  where mult >= 1
),
base_mult as (
  select distinct on (cbs) cbs, mult
  from (select cbs, mult, count(*) as n, min(ord) as primeiro
        from base where mult >= 1 group by cbs, mult) t
  order by cbs, n desc, primeiro
),
descricao as (
  select distinct on (cbs) cbs, desc_cbs
  from base where desc_cbs <> ''
  order by cbs, ord
),
desc_mult as (
  select cbs, ((regexp_match(desc_cbs, '.*\(\s*(\d{1,5})\s*\)'))[1])::int as mult
  from descricao
),
manual_mult as (
  select distinct on (cbs) cbs, mult
  from (select cbs, mult, count(*) as n, min(created_at) as primeiro
        from manual where mult >= 1 group by cbs, mult) t
  order by cbs, n desc, primeiro
),
cbs_todos as (
  select cbs from base union select cbs from manual
),
multiplo as (
  select c.cbs,
         coalesce(d.mult, bm.mult, case when dm.mult >= 1 then dm.mult end, mm.mult) as mult,
         case
           when d.mult is not null then 'Definido pelo usuário'
           when bm.mult is not null then 'Planilha'
           when dm.mult >= 1 then 'Descrição do CBS'
           when mm.mult is not null then 'Vínculo manual'
           else 'TOTVS (na hora do cruzamento)'
         end as origem
  from cbs_todos c
  left join definido d on d.cbs = c.cbs
  left join base_mult bm on bm.cbs = c.cbs
  left join desc_mult dm on dm.cbs = c.cbs
  left join manual_mult mm on mm.cbs = c.cbs
)
select 'Base original'::text      as origem,
       ''::text                   as cod_cliente,
       b.cod_sap,
       b.cod_item,
       b.desc_item,
       b.cbs                      as cod_cbs,
       coalesce(nullif(b.desc_cbs, ''), ds.desc_cbs, '') as desc_cbs,
       m.mult                     as multiplo,
       m.origem                   as multiplo_origem,
       null::timestamptz          as criado_em
from base b
left join descricao ds on ds.cbs = b.cbs
left join multiplo m on m.cbs = b.cbs
union all
select 'Manual'::text,
       v.cod_cliente,
       ''::text,
       v.cod_item,
       v.desc_item,
       v.cbs,
       coalesce(ds.desc_cbs, ''),
       m.mult,
       m.origem,
       v.created_at
from manual v
left join descricao ds on ds.cbs = v.cbs
left join multiplo m on m.cbs = v.cbs;

grant select on public.vw_depara_completo to authenticated;

-- 4. Usuário só de leitura para o Excel ----------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'excel_leitura') then
    create role excel_leitura with login;
  end if;
end $$;
alter role excel_leitura with login password 'TROQUE-ESTA-SENHA';   -- <<< TROQUE

grant usage on schema public to excel_leitura;
grant select on public.depara_base, public.depara_vinculos, public.app_settings,
                public.vw_depara_completo to excel_leitura;

drop policy if exists "excel le base" on public.depara_base;
create policy "excel le base" on public.depara_base
  for select to excel_leitura using (true);

drop policy if exists "excel le depara" on public.depara_vinculos;
create policy "excel le depara" on public.depara_vinculos
  for select to excel_leitura using (true);

-- Das configurações, o Excel só enxerga o que a lista de vínculos precisa
drop policy if exists "excel le settings do depara" on public.app_settings;
create policy "excel le settings do depara" on public.app_settings
  for select to excel_leitura
  using (key in ('deParaHidden', 'cbsMult', 'depara_base_info'));

-- Conferência rápida (depois que o app enviar a base):
--   select origem, count(*) from public.vw_depara_completo group by origem;
