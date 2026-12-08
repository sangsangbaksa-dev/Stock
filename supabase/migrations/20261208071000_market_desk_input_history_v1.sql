create table public.market_desk_input_history (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('human-guide', 'operator-note')),
  body text not null check (length(btrim(body)) > 0 and length(body) <= 16000),
  request_id uuid not null unique,
  created_at timestamptz not null default now()
);
alter table public.market_desk_input_history enable row level security;
revoke all on table public.market_desk_input_history from public, anon, authenticated, service_role;
grant select, insert, delete on table public.market_desk_input_history to service_role;
revoke all on sequence public.market_desk_input_history_id_seq from public, anon, authenticated, service_role;
grant usage on sequence public.market_desk_input_history_id_seq to service_role;
create index market_desk_input_history_kind_id_idx on public.market_desk_input_history (kind, id desc);
comment on table public.market_desk_input_history is 'Explicitly saved private Market Desk text; no account credentials, uploads, searches or private brokerage records.';
