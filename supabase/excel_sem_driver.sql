-- =====================================================================
-- GTplan Follow-up · vínculos no Excel SEM instalar driver (Npgsql)
--
-- Rode DEPOIS de supabase/vinculos_excel.sql, no SQL Editor do Supabase.
-- Pode rodar de novo quando quiser: a chave não muda.
--
-- Cria a função depara_excel(), que o Excel chama pela API do Supabase
-- ("Da Web" / Power Query). Ela só devolve a lista de vínculos, só para quem
-- mandar a chave certa no cabeçalho x-chave-excel. Não grava nada.
-- =====================================================================

-- Chave de acesso do Excel (uma linha só; ninguém lê pela API)
create table if not exists public.excel_acesso (
  id    integer primary key default 1 check (id = 1),
  chave text not null default replace(gen_random_uuid()::text, '-', '')
);
insert into public.excel_acesso default values on conflict (id) do nothing;
alter table public.excel_acesso enable row level security;   -- sem políticas = fechado para a API
revoke all on public.excel_acesso from anon, authenticated;

-- Devolve a lista completa como um JSON só (assim não esbarra no limite de 1.000 linhas da API)
create or replace function public.depara_excel()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  enviada text := coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-chave-excel', '');
begin
  if enviada = '' or enviada is distinct from (select chave from public.excel_acesso where id = 1) then
    raise exception 'Chave do Excel inválida' using errcode = '28000';
  end if;
  return coalesce(
    (select jsonb_agg(to_jsonb(v) order by v.origem, v.cod_item, v.cod_cbs) from public.vw_depara_completo v),
    '[]'::jsonb
  );
end $$;

revoke all on function public.depara_excel() from public;
grant execute on function public.depara_excel() to anon, authenticated;

-- Mostra a chave para colar na consulta do Excel:
select chave as "chave do Excel (copie)" from public.excel_acesso;

-- Para trocar a chave (ex.: alguém saiu da equipe), rode:
--   update public.excel_acesso set chave = replace(gen_random_uuid()::text, '-', '');
-- e atualize a chave na consulta do Excel.
