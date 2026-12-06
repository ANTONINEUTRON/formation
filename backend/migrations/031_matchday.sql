-- Matchday leagues (Long Tail hackathon, built from 2026-12-01).
--
-- Friends' leagues where Managers' existing teams play head to head in their
-- sport, one match per US trading session, scored against "the market": a
-- tier-weighted index of the eligible pool, priced by CoinGecko.
--
-- Everything new is prefixed md_. The only change to existing tables is that
-- the catalogue can now list crypto, Solana utility tokens and tokenized
-- T-bills next to the stocks, priced and tiered from CoinGecko data.

-- ── Catalogue ───────────────────────────────────────────────────────────────

-- 'native' tokens are issued by their own project (JUP, wrapped BTC, ...).
alter table xstocks drop constraint if exists xstocks_issuer_check;
alter table xstocks
  add constraint xstocks_issuer_check check (issuer in ('xstocks', 'backpack', 'native', 'rwa'));

-- 'coingecko' tiers are set daily by Matchday; the season tier run leaves them alone.
alter table xstocks drop constraint if exists xstocks_tier_source_check;
alter table xstocks
  add constraint xstocks_tier_source_check check (tier_source in ('formula', 'manual', 'coingecko'));

alter table xstocks
  add column coingecko_id text,
  -- crypto_major | solana_utility | xstock | rwa. Null: not in the Matchday pool.
  add column matchday_group text
    check (matchday_group in ('crypto_major', 'solana_utility', 'xstock', 'rwa')),
  -- Largest Solana pool, for minute candles when replaying past sessions.
  add column top_pool text;

-- ── Daily asset data ────────────────────────────────────────────────────────

create table md_asset_daily (
  mint text not null references xstocks (mint) on delete cascade,
  -- ET date of the refresh.
  day date not null,
  price_usd double precision,
  market_cap_usd double precision,
  volume_24h_usd double precision,
  liquidity_usd double precision,
  sigma30 double precision,
  history_days int not null default 0,
  tier text not null check (tier in ('blue_chip', 'balanced', 'momentum')),
  eligible boolean not null,
  fail_reasons text[] not null default '{}',
  pac int, sho int, def int, form int, form_str text, ovr int,
  -- True when CoinGecko had no fresh data and the previous day's was carried.
  stale boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (mint, day)
);

-- One batched CoinGecko call a minute during sessions, plus backfilled candles.
create table md_price_ticks (
  mint text not null,
  at timestamptz not null,
  price_usd double precision not null,
  source text not null default 'live' check (source in ('live', 'ohlcv')),
  primary key (mint, at)
);
create index md_price_ticks_at on md_price_ticks (at);

-- Every CoinGecko call, for the README's endpoint table and the admin view.
create table md_api_usage (
  id bigserial primary key,
  endpoint text not null,
  status int not null,
  ms int not null,
  cached boolean not null,
  at timestamptz not null default now()
);
create index md_api_usage_at on md_api_usage (at);

-- ── Leagues ─────────────────────────────────────────────────────────────────

create table md_leagues (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  sport_mode text not null check (sport_mode in ('football', 'basketball', 'american_football')),
  color text not null default '#b8ff3c',
  admin_id uuid not null references users (id) on delete cascade,
  join_code text not null unique,
  max_members int not null check (max_members between 2 and 10),
  -- How many matchdays the league plays; null runs full round robins forever.
  matchdays int check (matchdays is null or matchdays > 0),
  -- A demo league plays replays with sample teams and skips holdings checks.
  is_demo boolean not null default false,
  status text not null default 'open' check (status in ('open', 'running', 'finished')),
  created_at timestamptz not null default now()
);

-- A member is a Manager, or any wallet fielded from what it holds ("shadow").
create table md_league_members (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references md_leagues (id) on delete cascade,
  user_id uuid references users (id) on delete cascade,
  wallet text not null,
  display_name text not null,
  color text not null default '#f4ffe0',
  joined_at timestamptz not null default now(),
  unique (league_id, wallet)
);

create table md_matchdays (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references md_leagues (id) on delete cascade,
  number int not null,
  -- ET date of the session played (for a replay, the session replayed).
  session_date date not null,
  kickoff timestamptz not null,
  fulltime timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'live', 'final')),
  is_replay boolean not null default false,
  -- The market's pool, frozen at kickoff: [{id, tier, p0}].
  pool jsonb,
  unique (league_id, number)
);

create table md_fixtures (
  id uuid primary key default gen_random_uuid(),
  matchday_id uuid not null references md_matchdays (id) on delete cascade,
  home_id uuid not null references md_league_members (id) on delete cascade,
  -- Null is a bye.
  away_id uuid references md_league_members (id) on delete cascade,
  status text not null default 'scheduled' check (status in ('scheduled', 'live', 'final')),
  -- Engine setup and running state (engine/match.ts), persisted between ticks.
  setup jsonb,
  state jsonb
);
create index md_fixtures_matchday on md_fixtures (matchday_id);

-- Downsampled E and score, for the live chart and the clips.
create table md_match_state (
  fixture_id uuid not null references md_fixtures (id) on delete cascade,
  at timestamptz not null,
  e_home double precision not null,
  e_away double precision not null,
  market double precision not null,
  score_home int not null,
  score_away int not null,
  primary key (fixture_id, at)
);

create table md_match_events (
  id bigserial primary key,
  fixture_id uuid not null references md_fixtures (id) on delete cascade,
  side text not null check (side in ('home', 'away')),
  kind text not null,
  label text not null,
  points int not null,
  mint text not null,
  symbol text not null,
  clock text not null,
  e double precision not null,
  stoppage boolean not null default false,
  at timestamptz not null
);
create index md_match_events_fixture on md_match_events (fixture_id);

create table md_results (
  fixture_id uuid primary key references md_fixtures (id) on delete cascade,
  score_home int not null,
  score_away int not null,
  e_home double precision not null,
  e_away double precision not null,
  market double precision not null,
  winner text not null check (winner in ('home', 'away', 'draw')),
  points_home int not null,
  points_away int not null,
  motm_mint text,
  motm_symbol text,
  motm_e double precision,
  stars_home int not null,
  stars_away int not null,
  -- Lineup not held at full time: the match counts, but scores no league points.
  forfeit_home boolean not null default false,
  forfeit_away boolean not null default false,
  onchain_sig text,
  created_at timestamptz not null default now()
);

create table md_predictions (
  user_id uuid not null references users (id) on delete cascade,
  fixture_id uuid not null references md_fixtures (id) on delete cascade,
  kind text not null default 'winner' check (kind in ('winner')),
  pick text not null check (pick in ('home', 'away', 'draw')),
  points int,
  created_at timestamptz not null default now(),
  primary key (user_id, fixture_id, kind)
);

create table md_clips (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('match', 'reel')),
  fixture_id uuid references md_fixtures (id) on delete cascade,
  matchday_id uuid references md_matchdays (id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'rendering', 'ready', 'failed')),
  timeline jsonb not null,
  mp4_url text,
  poster_url text,
  caption text,
  error text,
  created_at timestamptz not null default now(),
  check ((kind = 'match') = (fixture_id is not null))
);
