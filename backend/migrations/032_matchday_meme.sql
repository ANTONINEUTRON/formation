-- Matchday (test only): established memecoins join the pool as group 'meme'.
alter table xstocks drop constraint if exists xstocks_matchday_group_check;
alter table xstocks
  add constraint xstocks_matchday_group_check
    check (matchday_group in ('crypto_major', 'solana_utility', 'xstock', 'rwa', 'meme'));
