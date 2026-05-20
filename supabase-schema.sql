-- Riftbound Card Tracker Supabase setup
-- Paste this into the Supabase SQL Editor and run it once.
-- This resets only the app's two tables so the local app and online DB match.

drop table if exists public.collection_entries;
drop table if exists public.cards;

create table public.cards (
  id text primary key,
  riftbound_id text not null,
  tcgplayer_id text,
  name text not null,
  color text,
  set_id text,
  set_label text,
  rarity text,
  collector_number integer,
  image_url text,
  type text,
  updated_on timestamptz
);

create table public.collection_entries (
  entry_key text primary key,
  card_id text not null references public.cards(id) on delete cascade,
  user_id uuid,
  finish text not null check (finish in ('nonfoil', 'foil')),
  quantity integer not null default 0 check (quantity >= 0),
  language text not null default 'English',
  tcg_median_usd numeric(12, 2),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index cards_set_id_idx on public.cards(set_id);
create index cards_name_idx on public.cards(name);
create index collection_entries_card_id_idx on public.collection_entries(card_id);
create index collection_entries_user_id_idx on public.collection_entries(user_id);
create unique index collection_entries_personal_variant_idx
  on public.collection_entries(card_id, finish)
  where user_id is null;
create unique index collection_entries_user_variant_idx
  on public.collection_entries(user_id, card_id, finish)
  where user_id is not null;

alter table public.cards enable row level security;
alter table public.collection_entries enable row level security;

create policy "public cards read"
  on public.cards for select
  to anon, authenticated
  using (true);

create policy "public cards write"
  on public.cards for insert
  to anon, authenticated
  with check (true);

create policy "public cards update"
  on public.cards for update
  to anon, authenticated
  using (true)
  with check (true);

create policy "public collection read"
  on public.collection_entries for select
  to anon, authenticated
  using (true);

create policy "public collection write"
  on public.collection_entries for insert
  to anon, authenticated
  with check (true);

create policy "public collection update"
  on public.collection_entries for update
  to anon, authenticated
  using (true)
  with check (true);

create policy "public collection delete"
  on public.collection_entries for delete
  to anon, authenticated
  using (true);

-- This is intentionally open for the first personal version so your publishable
-- key can upload and edit data from the browser. Before public launch, switch
-- collection_entries to authenticated RLS policies scoped to auth.uid().
