-- Seeds with real wallets, real teams, and points that move.
--
-- Thirteen wallets that hold a little xStocks *and* a little of Backpack
-- Securities' tokenized stocks, so the ladder, the manager profiles and "Adopt
-- their wallet" have retail portfolios to look at. Found on 2026-11-21 with
-- `npm run holders:find -- --db SUPABASE_DATABASE_URL` (src/scripts/find-retail-holders.ts),
-- which keeps ordinary wallets (on-curve, not a pool or program) holding both
-- issuers, two to twelve stocks each worth at least $3, $15-$400 in total, and
-- traded in the last 90 days. It drops near-copies of a basket, because an
-- airdrop campaign hands the same six stocks to a whole cluster of wallets, and
-- it only looks at holders of the names the app already curates.
--
-- None of these wallets has signed up to Formation. Their holdings are public on
-- chain, so a seed's profile shows a genuine portfolio. Three things changed
-- with this migration compared to 009 and 022:
--
--   1. Each of the thirteen new wallets gets a roster per sport, filled from what
--      it actually holds (lineupFromHoldings, the same rule the profile uses).
--      That makes the team on its profile a fielded team rather than one derived
--      on read, which is what scoring needs. The seven seeds that already
--      existed are left exactly as they were: no roster, so their points stay
--      the demo values they were seeded with and their team is still derived on
--      read. They are furniture, not competitors.
--   2. A seed with a roster scores: general-scoring.service.ts no longer filters
--      seeds out, so its points are real alpha against SPYx and the ladder moves
--      while it is watched. Its wallet is read on the same tick as everyone
--      else's, and picks it no longer holds simply stop earning.
--   3. Because it scores, its total resets with the season and its finished
--      seasons are recorded (season.service.ts). Seeds without a roster keep
--      their demo totals permanently, and badges and weekly stats still go to
--      the people who signed up either way.
--
-- Run in one transaction. Re-running is safe: keyed on wallet_address,
-- username, (user_id, sport_mode) and (roster_id, slot_index).

begin;

-- 1. The seven seeds that predate this migration, under the names their bios and
-- shared links already use. Skipped where the name has since been taken.
update users u
set username = v.username
from (values
  ('44P5Ct5JkPz76Rs2K6juC65zXMpFRDrHatxcASJ4Dyra', 'marcusalpha'),
  ('J2f6waBNipqqn2k6d9uw3bwpbapGr2pLKZd9mDczCgfz', 'tola_longs'),
  ('8bfcAwx9dZjLGkHcMtuZwaDthuWaQ7bPFMoZeniCSMLS', 'vega_nwosu'),
  ('2w9JH4YtCHqQj7dXVj2VZdjKAtuohzfqKZ6YCBG2Q8R1', 'kofi_beta'),
  ('AC5RDfQFmDS1deWZos921JfqscXdByf8BKHs5ACWjtW2', 'ada_rotates'),
  ('BmFdpraQhkiDQE6SnfG5omcA1VwzqfXrwtNYBwWTymy6', 'sam_bluechip'),
  ('6vQAdafYoNRpCdkX3BNBv3dwAXQUAFCWPBVsUu3mM7pF', 'nneka_index')
) as v(wallet, username)
where u.wallet_address = v.wallet
  and u.is_seed
  and not exists (
    select 1 from users other
    where other.id <> u.id and lower(other.username) = lower(v.username)
  );

-- 2. The new seeds.
insert into users (wallet_address, username, bio, is_seed) values
  ('6SHqkzJfZYiNqmz4xDiwndEAqbubuAVt44LwJ9GF3obS', 'index_first',
   'Core index, a few singles around it. The index does the work.', true),
  ('BAr5csYtpWoNpwhUjixX7ZPHXkUciFZzjBp9uNxZXJPh', 'health_and_reits',
   'Healthcare, property, and the index that holds them.', true),
  ('9PkQPLBgvGLdkKHjGeEFo4HLTBCsf6W32Z5vE5ekHx1G', 'gold_and_growth',
   'Gold for the bad days, growth for the rest.', true),
  ('LG5P7CL91JRT4azXs3E5x6RXANKPGjnWaQ4v5hJhnBy', 'big_tech_only',
   'Big tech, nothing else. Boring on purpose.', true),
  ('DQLokvkVCSmCA4EPvBtFgSHyy2abkRPwggdtZfEjC7Nm', 'defensive_dan',
   'Defensive names, one meme-sized bet, no stop losses.', true),
  ('m8Go4WzFCbgcHuvXdaRewutVeLk9G6LWxkPCurReeYf', 'semi_sam',
   'Semis and storage. Nothing else fits the thesis.', true),
  ('s36iZoKpZAQSuDmJdGpMmecy4caYvkLyW2acPFTaXmg', 'chips_burgers',
   'Chips, cars and burgers. Held through every drawdown so far.', true),
  ('8LdmB6vjJzy8R2ATMqcwmok7jvawYSxwMaMSZmhxnfK7', 'coffee_and_chips',
   'Chips, coffee and an index hedge.', true),
  ('AJGS27zJwWrrUzWvX16eQtHv4s2Ad4M4cQZUmRdr3kSA', 'fintech_finn',
   'Fintech, and the rails underneath it.', true),
  ('DGLQfqnYBQPMwkxAeLXqnkbZKzoCebZ6q7NKVLJT1R3M', 'momo_maria',
   'Momentum only. If it is not moving, it is not mine.', true),
  ('EAc26Jr5yVNFXYbzsAYJj59J4Z1k9jEnd4B2jC7ta6pB', 'gamer_value',
   'Games and chips. Nothing clever, nothing leveraged.', true),
  ('3QxZresXVu3sNYJwjBXm2k5uEXAzYx22joWk6eocMdKh', 'energy_hedge',
   'Long energy, long copper, long the index.', true),
  ('AK18Ru6UzvbhBWcfnhALuMM4hSXvyDCmvMkrZD3QQqrU', 'quiet_compounder',
   'AAPL, GOOGL, AMD and one lottery ticket.', true)
on conflict (wallet_address) do nothing;

-- 3. Their starting totals, below the ladder 009 seeded (61-287) so a new
-- Manager can pass them inside a session or two. From here the tick moves them
-- like anyone else's.
insert into classic_scores (user_id, sport_mode, total_points, streak)
select u.id, s.sport_mode, s.points, s.streak
from (values
  ('index_first',       'football',          164.8, 4),
  ('index_first',       'basketball',         92.5, 4),
  ('index_first',       'american_football',  66.3, 4),
  ('health_and_reits',  'football',           74.9, 2),
  ('health_and_reits',  'basketball',         55.6, 2),
  ('health_and_reits',  'american_football',  47.1, 2),
  ('gold_and_growth',   'football',          141.2, 1),
  ('gold_and_growth',   'basketball',        108.7, 1),
  ('gold_and_growth',   'american_football',  58.9, 1),
  ('big_tech_only',     'football',          132.5, 0),
  ('big_tech_only',     'basketball',         88.4, 0),
  ('big_tech_only',     'american_football',  55.0, 0),
  ('defensive_dan',     'football',           91.7, 5),
  ('defensive_dan',     'basketball',         48.3, 5),
  ('defensive_dan',     'american_football',  62.5, 5),
  ('semi_sam',          'football',          118.6, 3),
  ('semi_sam',          'basketball',         61.4, 3),
  ('semi_sam',          'american_football',  44.2, 3),
  ('chips_burgers',     'football',          109.1, 4),
  ('chips_burgers',     'basketball',         64.8, 4),
  ('chips_burgers',     'american_football',  69.9, 4),
  ('coffee_and_chips',  'football',           68.2, 3),
  ('coffee_and_chips',  'basketball',         79.8, 3),
  ('coffee_and_chips',  'american_football',  41.3, 3),
  ('fintech_finn',      'football',           83.6, 2),
  ('fintech_finn',      'basketball',         71.5, 2),
  ('fintech_finn',      'american_football',  52.7, 2),
  ('momo_maria',        'football',          128.4, 2),
  ('momo_maria',        'basketball',         74.2, 2),
  ('momo_maria',        'american_football',  51.6, 2),
  ('gamer_value',       'football',           97.3, 2),
  ('gamer_value',       'basketball',         82.1, 2),
  ('gamer_value',       'american_football',  73.4, 2),
  ('energy_hedge',      'football',           57.4, 1),
  ('energy_hedge',      'basketball',         66.9, 1),
  ('energy_hedge',      'american_football',  88.6, 1),
  ('quiet_compounder',  'football',           86.5, 1),
  ('quiet_compounder',  'basketball',        102.9, 1),
  ('quiet_compounder',  'american_football',  39.8, 1)
) as s(username, sport_mode, points, streak)
join users u on u.username = s.username
on conflict (user_id, sport_mode) do nothing;

-- 4-5. A roster per sport for each of the thirteen new seeds, filled from what
-- the wallet held on 2026-11-21: the formation that fields the most of it, the
-- armbands on the most valuable picks, and nothing invented. Slots a wallet
-- could not cover stay empty, exactly like a real team in progress. A pick sold
-- later keeps its slot and stops earning.
insert into rosters (user_id, sport_mode, formation, captain_slot, vice_captain_slot)
select u.id, v.sport_mode, v.formation, v.captain_slot, v.vice_captain_slot
from (values
  ('index_first', 'football', '3-5-2', 9, 4),
  ('index_first', 'basketball', null, 0, null),
  ('index_first', 'american_football', null, null, null),
  ('health_and_reits', 'football', '3-4-3', 4, 5),
  ('health_and_reits', 'basketball', null, 2, null),
  ('health_and_reits', 'american_football', null, null, null),
  ('gold_and_growth', 'football', '3-4-3', 4, 5),
  ('gold_and_growth', 'basketball', null, 2, null),
  ('gold_and_growth', 'american_football', null, null, null),
  ('big_tech_only', 'football', '3-4-3', 8, 9),
  ('big_tech_only', 'basketball', null, 0, null),
  ('big_tech_only', 'american_football', null, null, null),
  ('defensive_dan', 'football', '3-4-3', 4, 5),
  ('defensive_dan', 'basketball', null, 2, null),
  ('defensive_dan', 'american_football', null, null, null),
  ('semi_sam', 'football', '3-4-3', 0, 8),
  ('semi_sam', 'basketball', null, 4, null),
  ('semi_sam', 'american_football', null, null, null),
  ('chips_burgers', 'football', '3-4-3', 8, 4),
  ('chips_burgers', 'basketball', null, 0, null),
  ('chips_burgers', 'american_football', null, null, null),
  ('coffee_and_chips', 'football', '3-4-3', 4, 0),
  ('coffee_and_chips', 'basketball', null, 2, null),
  ('coffee_and_chips', 'american_football', null, null, null),
  ('fintech_finn', 'football', '3-4-3', 4, 0),
  ('fintech_finn', 'basketball', null, 2, null),
  ('fintech_finn', 'american_football', null, null, null),
  ('momo_maria', 'football', '3-4-3', 4, 8),
  ('momo_maria', 'basketball', null, 2, null),
  ('momo_maria', 'american_football', null, null, null),
  ('gamer_value', 'football', '3-4-3', 4, 5),
  ('gamer_value', 'basketball', null, 2, null),
  ('gamer_value', 'american_football', null, null, null),
  ('energy_hedge', 'football', '3-4-3', 8, 0),
  ('energy_hedge', 'basketball', null, 0, null),
  ('energy_hedge', 'american_football', null, null, null),
  ('quiet_compounder', 'football', '3-4-3', 4, 8),
  ('quiet_compounder', 'basketball', null, 2, null),
  ('quiet_compounder', 'american_football', null, null, null)
) as v(username, sport_mode, formation, captain_slot, vice_captain_slot)
join users u on u.username = v.username
on conflict (user_id, sport_mode) do nothing;

insert into roster_slots (roster_id, slot_index, position_label, token_mint)
select r.id, v.slot_index, v.position_label, v.token_mint
from (values
  ('index_first', 'football', 0, 'GK', 'JNJg1znKdF712Phe7L7z52AATAvEjEytBdN2w8Lnh1Y'),
  ('index_first', 'football', 1, 'DEF', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('index_first', 'football', 4, 'MID', 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX'),
  ('index_first', 'football', 5, 'MID', 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp'),
  ('index_first', 'football', 6, 'MID', 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W'),
  ('index_first', 'football', 7, 'MID', 'MGMuubtUEirmkhfEQdmGUh4pr7HuUdMWcZXFtpPbVJD'),
  ('index_first', 'football', 8, 'MID', 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb'),
  ('index_first', 'football', 9, 'FWD', 'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo'),
  ('index_first', 'football', 10, 'FWD', 'NVDAVuiB7hwd3m5Wa1JuHNovPaPG6BH1QNztbKFxNjv'),
  ('index_first', 'basketball', 0, 'PG', 'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo'),
  ('index_first', 'basketball', 1, 'SG', 'NVDAVuiB7hwd3m5Wa1JuHNovPaPG6BH1QNztbKFxNjv'),
  ('index_first', 'basketball', 2, 'SF', 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX'),
  ('index_first', 'basketball', 3, 'PF', 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp'),
  ('index_first', 'basketball', 4, 'C', 'JNJg1znKdF712Phe7L7z52AATAvEjEytBdN2w8Lnh1Y'),
  ('index_first', 'american_football', 0, 'QB', 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX'),
  ('index_first', 'american_football', 1, 'RB', 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp'),
  ('index_first', 'american_football', 2, 'RB', 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W'),
  ('index_first', 'american_football', 3, 'WR', 'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo'),
  ('index_first', 'american_football', 4, 'WR', 'NVDAVuiB7hwd3m5Wa1JuHNovPaPG6BH1QNztbKFxNjv'),
  ('index_first', 'american_football', 6, 'TE', 'JNJg1znKdF712Phe7L7z52AATAvEjEytBdN2w8Lnh1Y'),
  ('index_first', 'american_football', 7, 'FLEX', 'MGMuubtUEirmkhfEQdmGUh4pr7HuUdMWcZXFtpPbVJD'),
  ('index_first', 'american_football', 8, 'K', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('health_and_reits', 'football', 0, 'GK', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('health_and_reits', 'football', 4, 'MID', 'LLYuwZ33keFihgwoxXsBawy31AiRFLFSva32TYq5TvD'),
  ('health_and_reits', 'football', 5, 'MID', 'Xs8S1uUs1zvS2p7iwtsG3b6fkhpvmwz4GYU3gWAmWHZ'),
  ('health_and_reits', 'football', 6, 'MID', 'XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN'),
  ('health_and_reits', 'football', 7, 'MID', 'GRNDYDpqwpCm6jVxpbh4xT5AM4r3p391qYsKTHqgaET2'),
  ('health_and_reits', 'football', 8, 'FWD', 'XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4'),
  ('health_and_reits', 'football', 9, 'FWD', 'Xsf9mBktVB9BSU5kf4nHxPq5hCBJ2j2ui3ecFGxPRGc'),
  ('health_and_reits', 'football', 10, 'FWD', 'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo'),
  ('health_and_reits', 'basketball', 0, 'PG', 'XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4'),
  ('health_and_reits', 'basketball', 1, 'SG', 'Xsf9mBktVB9BSU5kf4nHxPq5hCBJ2j2ui3ecFGxPRGc'),
  ('health_and_reits', 'basketball', 2, 'SF', 'LLYuwZ33keFihgwoxXsBawy31AiRFLFSva32TYq5TvD'),
  ('health_and_reits', 'basketball', 3, 'PF', 'Xs8S1uUs1zvS2p7iwtsG3b6fkhpvmwz4GYU3gWAmWHZ'),
  ('health_and_reits', 'basketball', 4, 'C', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('health_and_reits', 'american_football', 0, 'QB', 'LLYuwZ33keFihgwoxXsBawy31AiRFLFSva32TYq5TvD'),
  ('health_and_reits', 'american_football', 1, 'RB', 'Xs8S1uUs1zvS2p7iwtsG3b6fkhpvmwz4GYU3gWAmWHZ'),
  ('health_and_reits', 'american_football', 2, 'RB', 'XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN'),
  ('health_and_reits', 'american_football', 3, 'WR', 'XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4'),
  ('health_and_reits', 'american_football', 4, 'WR', 'Xsf9mBktVB9BSU5kf4nHxPq5hCBJ2j2ui3ecFGxPRGc'),
  ('health_and_reits', 'american_football', 5, 'WR', 'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo'),
  ('health_and_reits', 'american_football', 6, 'TE', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('health_and_reits', 'american_football', 7, 'FLEX', 'GRNDYDpqwpCm6jVxpbh4xT5AM4r3p391qYsKTHqgaET2'),
  ('gold_and_growth', 'football', 0, 'GK', 'JNJg1znKdF712Phe7L7z52AATAvEjEytBdN2w8Lnh1Y'),
  ('gold_and_growth', 'football', 4, 'MID', 'Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg'),
  ('gold_and_growth', 'football', 5, 'MID', 'DKNGQFNGQmoBdXSRGKJ8tTu7uPDasw5JDcfMmWniNfow'),
  ('gold_and_growth', 'football', 6, 'MID', 'BBosJLw8ZzoATiEyywiifx7AgmrD2Cm3XjFWbhbRhChy'),
  ('gold_and_growth', 'football', 7, 'MID', 'XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1'),
  ('gold_and_growth', 'football', 8, 'FWD', 'Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu'),
  ('gold_and_growth', 'football', 9, 'FWD', 'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo'),
  ('gold_and_growth', 'football', 10, 'FWD', 'Xsf9mBktVB9BSU5kf4nHxPq5hCBJ2j2ui3ecFGxPRGc'),
  ('gold_and_growth', 'basketball', 0, 'PG', 'Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu'),
  ('gold_and_growth', 'basketball', 1, 'SG', 'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo'),
  ('gold_and_growth', 'basketball', 2, 'SF', 'Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg'),
  ('gold_and_growth', 'basketball', 3, 'PF', 'DKNGQFNGQmoBdXSRGKJ8tTu7uPDasw5JDcfMmWniNfow'),
  ('gold_and_growth', 'basketball', 4, 'C', 'JNJg1znKdF712Phe7L7z52AATAvEjEytBdN2w8Lnh1Y'),
  ('gold_and_growth', 'american_football', 0, 'QB', 'Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg'),
  ('gold_and_growth', 'american_football', 1, 'RB', 'DKNGQFNGQmoBdXSRGKJ8tTu7uPDasw5JDcfMmWniNfow'),
  ('gold_and_growth', 'american_football', 2, 'RB', 'BBosJLw8ZzoATiEyywiifx7AgmrD2Cm3XjFWbhbRhChy'),
  ('gold_and_growth', 'american_football', 3, 'WR', 'Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu'),
  ('gold_and_growth', 'american_football', 4, 'WR', 'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo'),
  ('gold_and_growth', 'american_football', 5, 'WR', 'Xsf9mBktVB9BSU5kf4nHxPq5hCBJ2j2ui3ecFGxPRGc'),
  ('gold_and_growth', 'american_football', 6, 'TE', 'JNJg1znKdF712Phe7L7z52AATAvEjEytBdN2w8Lnh1Y'),
  ('gold_and_growth', 'american_football', 7, 'FLEX', 'XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1'),
  ('big_tech_only', 'football', 0, 'GK', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('big_tech_only', 'football', 4, 'MID', 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX'),
  ('big_tech_only', 'football', 5, 'MID', 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb'),
  ('big_tech_only', 'football', 6, 'MID', 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp'),
  ('big_tech_only', 'football', 7, 'MID', 'CZEB3WNZuF2Yz1z2H81RcCk8T7fsw82KB33zqamASVsg'),
  ('big_tech_only', 'football', 8, 'FWD', 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'),
  ('big_tech_only', 'football', 9, 'FWD', 'XsgSaSvNSqLTtFuyWPBhK9196Xb9Bbdyjj4fH3cPJGo'),
  ('big_tech_only', 'football', 10, 'FWD', 'NVDAVuiB7hwd3m5Wa1JuHNovPaPG6BH1QNztbKFxNjv'),
  ('big_tech_only', 'basketball', 0, 'PG', 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'),
  ('big_tech_only', 'basketball', 1, 'SG', 'XsgSaSvNSqLTtFuyWPBhK9196Xb9Bbdyjj4fH3cPJGo'),
  ('big_tech_only', 'basketball', 2, 'SF', 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX'),
  ('big_tech_only', 'basketball', 3, 'PF', 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb'),
  ('big_tech_only', 'basketball', 4, 'C', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('big_tech_only', 'american_football', 0, 'QB', 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX'),
  ('big_tech_only', 'american_football', 1, 'RB', 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb'),
  ('big_tech_only', 'american_football', 2, 'RB', 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp'),
  ('big_tech_only', 'american_football', 3, 'WR', 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'),
  ('big_tech_only', 'american_football', 4, 'WR', 'XsgSaSvNSqLTtFuyWPBhK9196Xb9Bbdyjj4fH3cPJGo'),
  ('big_tech_only', 'american_football', 5, 'WR', 'NVDAVuiB7hwd3m5Wa1JuHNovPaPG6BH1QNztbKFxNjv'),
  ('big_tech_only', 'american_football', 6, 'TE', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('big_tech_only', 'american_football', 7, 'FLEX', 'Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu'),
  ('defensive_dan', 'football', 0, 'GK', 'MUxEsUKSMACyw5fZf68wxf5FLnZVhtU9CwH8uNNGay1'),
  ('defensive_dan', 'football', 4, 'MID', 'Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re'),
  ('defensive_dan', 'football', 5, 'MID', 'CHWYHz2zfKajomqPV9it26n7vu7AgZZfqGHXCWtGWuJg'),
  ('defensive_dan', 'football', 6, 'MID', 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W'),
  ('defensive_dan', 'football', 7, 'MID', 'Xs6B6zawENwAbWVi7w92rjazLuAr5Az59qgWKcNb45x'),
  ('defensive_dan', 'football', 8, 'FWD', 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'),
  ('defensive_dan', 'football', 9, 'FWD', 'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo'),
  ('defensive_dan', 'football', 10, 'FWD', 'AMD8XwJXgQ9WV45Wyj9yFLejxzf2J6VM1PJY8bJEjeES'),
  ('defensive_dan', 'basketball', 0, 'PG', 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'),
  ('defensive_dan', 'basketball', 1, 'SG', 'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo'),
  ('defensive_dan', 'basketball', 2, 'SF', 'Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re'),
  ('defensive_dan', 'basketball', 3, 'PF', 'CHWYHz2zfKajomqPV9it26n7vu7AgZZfqGHXCWtGWuJg'),
  ('defensive_dan', 'basketball', 4, 'C', 'MUxEsUKSMACyw5fZf68wxf5FLnZVhtU9CwH8uNNGay1'),
  ('defensive_dan', 'american_football', 0, 'QB', 'Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re'),
  ('defensive_dan', 'american_football', 1, 'RB', 'CHWYHz2zfKajomqPV9it26n7vu7AgZZfqGHXCWtGWuJg'),
  ('defensive_dan', 'american_football', 2, 'RB', 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W'),
  ('defensive_dan', 'american_football', 3, 'WR', 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'),
  ('defensive_dan', 'american_football', 4, 'WR', 'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo'),
  ('defensive_dan', 'american_football', 5, 'WR', 'AMD8XwJXgQ9WV45Wyj9yFLejxzf2J6VM1PJY8bJEjeES'),
  ('defensive_dan', 'american_football', 6, 'TE', 'MUxEsUKSMACyw5fZf68wxf5FLnZVhtU9CwH8uNNGay1'),
  ('defensive_dan', 'american_football', 7, 'FLEX', 'Xs6B6zawENwAbWVi7w92rjazLuAr5Az59qgWKcNb45x'),
  ('semi_sam', 'football', 0, 'GK', 'SNDKbwMUQvZhnLnxLduradgLHG5KrPuKwpnrkkGRhfH'),
  ('semi_sam', 'football', 4, 'MID', 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX'),
  ('semi_sam', 'football', 5, 'MID', 'FWDtiB5fXHdVAewPqvHPL2dh4aBC1C6GacQbePoQXKjz'),
  ('semi_sam', 'football', 6, 'MID', 'DNUTsCvKbKwu2RM72cUuW3TD9YpzArzACcqYQssjPLSk'),
  ('semi_sam', 'football', 7, 'MID', 'LUV9GB51PNZNRyzzyYK3rtqFfvDvWtRiXZ34wVq2HrX'),
  ('semi_sam', 'football', 8, 'FWD', 'AMD8XwJXgQ9WV45Wyj9yFLejxzf2J6VM1PJY8bJEjeES'),
  ('semi_sam', 'football', 9, 'FWD', 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'),
  ('semi_sam', 'football', 10, 'FWD', 'BoTx8y9ynfdxf5ZjWtCoBVkff52qKA82ysaLU8ZM6d8T'),
  ('semi_sam', 'basketball', 0, 'PG', 'AMD8XwJXgQ9WV45Wyj9yFLejxzf2J6VM1PJY8bJEjeES'),
  ('semi_sam', 'basketball', 1, 'SG', 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'),
  ('semi_sam', 'basketball', 2, 'SF', 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX'),
  ('semi_sam', 'basketball', 3, 'PF', 'FWDtiB5fXHdVAewPqvHPL2dh4aBC1C6GacQbePoQXKjz'),
  ('semi_sam', 'basketball', 4, 'C', 'SNDKbwMUQvZhnLnxLduradgLHG5KrPuKwpnrkkGRhfH'),
  ('semi_sam', 'american_football', 0, 'QB', 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX'),
  ('semi_sam', 'american_football', 1, 'RB', 'FWDtiB5fXHdVAewPqvHPL2dh4aBC1C6GacQbePoQXKjz'),
  ('semi_sam', 'american_football', 2, 'RB', 'DNUTsCvKbKwu2RM72cUuW3TD9YpzArzACcqYQssjPLSk'),
  ('semi_sam', 'american_football', 3, 'WR', 'AMD8XwJXgQ9WV45Wyj9yFLejxzf2J6VM1PJY8bJEjeES'),
  ('semi_sam', 'american_football', 4, 'WR', 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'),
  ('semi_sam', 'american_football', 5, 'WR', 'BoTx8y9ynfdxf5ZjWtCoBVkff52qKA82ysaLU8ZM6d8T'),
  ('semi_sam', 'american_football', 6, 'TE', 'SNDKbwMUQvZhnLnxLduradgLHG5KrPuKwpnrkkGRhfH'),
  ('semi_sam', 'american_football', 7, 'FLEX', 'LUV9GB51PNZNRyzzyYK3rtqFfvDvWtRiXZ34wVq2HrX'),
  ('chips_burgers', 'football', 0, 'GK', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('chips_burgers', 'football', 4, 'MID', 'BLKKYfF41c6xRPrtX1rdYbxLE1xxEdZUnxQsB5hcZ8Nf'),
  ('chips_burgers', 'football', 5, 'MID', 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp'),
  ('chips_burgers', 'football', 6, 'MID', 'Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg'),
  ('chips_burgers', 'football', 7, 'MID', 'BABANGA4JE7Kkam4nTrALAwAVgsNJUuFJnnkF7S16BZp'),
  ('chips_burgers', 'football', 8, 'FWD', 'NVDAVuiB7hwd3m5Wa1JuHNovPaPG6BH1QNztbKFxNjv'),
  ('chips_burgers', 'football', 9, 'FWD', 'Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu'),
  ('chips_burgers', 'football', 10, 'FWD', 'Xsf9mBktVB9BSU5kf4nHxPq5hCBJ2j2ui3ecFGxPRGc'),
  ('chips_burgers', 'basketball', 0, 'PG', 'NVDAVuiB7hwd3m5Wa1JuHNovPaPG6BH1QNztbKFxNjv'),
  ('chips_burgers', 'basketball', 1, 'SG', 'Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu'),
  ('chips_burgers', 'basketball', 2, 'SF', 'BLKKYfF41c6xRPrtX1rdYbxLE1xxEdZUnxQsB5hcZ8Nf'),
  ('chips_burgers', 'basketball', 3, 'PF', 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp'),
  ('chips_burgers', 'basketball', 4, 'C', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('chips_burgers', 'american_football', 0, 'QB', 'BLKKYfF41c6xRPrtX1rdYbxLE1xxEdZUnxQsB5hcZ8Nf'),
  ('chips_burgers', 'american_football', 1, 'RB', 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp'),
  ('chips_burgers', 'american_football', 2, 'RB', 'Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg'),
  ('chips_burgers', 'american_football', 3, 'WR', 'NVDAVuiB7hwd3m5Wa1JuHNovPaPG6BH1QNztbKFxNjv'),
  ('chips_burgers', 'american_football', 4, 'WR', 'Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu'),
  ('chips_burgers', 'american_football', 5, 'WR', 'Xsf9mBktVB9BSU5kf4nHxPq5hCBJ2j2ui3ecFGxPRGc'),
  ('chips_burgers', 'american_football', 6, 'TE', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('chips_burgers', 'american_football', 7, 'FLEX', 'BABANGA4JE7Kkam4nTrALAwAVgsNJUuFJnnkF7S16BZp'),
  ('coffee_and_chips', 'football', 0, 'GK', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('coffee_and_chips', 'football', 4, 'MID', 'Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8'),
  ('coffee_and_chips', 'football', 5, 'MID', 'AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8'),
  ('coffee_and_chips', 'football', 6, 'MID', 'Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re'),
  ('coffee_and_chips', 'football', 7, 'MID', 'QQQvDYxG7g11Rr4rnaJqDddmP9ocH74YhE3mDaG37R9'),
  ('coffee_and_chips', 'football', 8, 'FWD', 'CzLTZppPdZtTjyq3WGpHLstoc3GLhu7zH5Zg6xUa6Gv5'),
  ('coffee_and_chips', 'football', 9, 'FWD', 'XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4'),
  ('coffee_and_chips', 'football', 10, 'FWD', 'NVDAVuiB7hwd3m5Wa1JuHNovPaPG6BH1QNztbKFxNjv'),
  ('coffee_and_chips', 'basketball', 0, 'PG', 'CzLTZppPdZtTjyq3WGpHLstoc3GLhu7zH5Zg6xUa6Gv5'),
  ('coffee_and_chips', 'basketball', 1, 'SG', 'XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4'),
  ('coffee_and_chips', 'basketball', 2, 'SF', 'Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8'),
  ('coffee_and_chips', 'basketball', 3, 'PF', 'AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8'),
  ('coffee_and_chips', 'basketball', 4, 'C', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('coffee_and_chips', 'american_football', 0, 'QB', 'Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8'),
  ('coffee_and_chips', 'american_football', 1, 'RB', 'AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8'),
  ('coffee_and_chips', 'american_football', 2, 'RB', 'Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re'),
  ('coffee_and_chips', 'american_football', 3, 'WR', 'CzLTZppPdZtTjyq3WGpHLstoc3GLhu7zH5Zg6xUa6Gv5'),
  ('coffee_and_chips', 'american_football', 4, 'WR', 'XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4'),
  ('coffee_and_chips', 'american_football', 5, 'WR', 'NVDAVuiB7hwd3m5Wa1JuHNovPaPG6BH1QNztbKFxNjv'),
  ('coffee_and_chips', 'american_football', 6, 'TE', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('coffee_and_chips', 'american_football', 7, 'FLEX', 'QQQvDYxG7g11Rr4rnaJqDddmP9ocH74YhE3mDaG37R9'),
  ('fintech_finn', 'football', 0, 'GK', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('fintech_finn', 'football', 4, 'MID', 'QQQvDYxG7g11Rr4rnaJqDddmP9ocH74YhE3mDaG37R9'),
  ('fintech_finn', 'football', 5, 'MID', 'XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1'),
  ('fintech_finn', 'football', 6, 'MID', 'AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8'),
  ('fintech_finn', 'football', 7, 'MID', 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb'),
  ('fintech_finn', 'football', 8, 'FWD', 'HooDYv5RewLRiMLnEVq3VJqdqxhuE6c5eYvqejMC3e9A'),
  ('fintech_finn', 'football', 9, 'FWD', 'XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4'),
  ('fintech_finn', 'football', 10, 'FWD', 'METAaH6MMZZgy2CTEJq3QdNi7AFVTV3NxHFBfFgLEDd'),
  ('fintech_finn', 'basketball', 0, 'PG', 'HooDYv5RewLRiMLnEVq3VJqdqxhuE6c5eYvqejMC3e9A'),
  ('fintech_finn', 'basketball', 1, 'SG', 'XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4'),
  ('fintech_finn', 'basketball', 2, 'SF', 'QQQvDYxG7g11Rr4rnaJqDddmP9ocH74YhE3mDaG37R9'),
  ('fintech_finn', 'basketball', 3, 'PF', 'XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1'),
  ('fintech_finn', 'basketball', 4, 'C', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('fintech_finn', 'american_football', 0, 'QB', 'QQQvDYxG7g11Rr4rnaJqDddmP9ocH74YhE3mDaG37R9'),
  ('fintech_finn', 'american_football', 1, 'RB', 'XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1'),
  ('fintech_finn', 'american_football', 2, 'RB', 'AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8'),
  ('fintech_finn', 'american_football', 3, 'WR', 'HooDYv5RewLRiMLnEVq3VJqdqxhuE6c5eYvqejMC3e9A'),
  ('fintech_finn', 'american_football', 4, 'WR', 'XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4'),
  ('fintech_finn', 'american_football', 5, 'WR', 'METAaH6MMZZgy2CTEJq3QdNi7AFVTV3NxHFBfFgLEDd'),
  ('fintech_finn', 'american_football', 6, 'TE', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('fintech_finn', 'american_football', 7, 'FLEX', 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb'),
  ('momo_maria', 'football', 0, 'GK', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('momo_maria', 'football', 4, 'MID', 'ANTBTZQ1EUuTxUs3tfeampxdqTWPHmwyJmcWj4xoAyNe'),
  ('momo_maria', 'football', 5, 'MID', 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX'),
  ('momo_maria', 'football', 6, 'MID', 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb'),
  ('momo_maria', 'football', 7, 'MID', 'RDDTGbhHwVXfyCvQMXzzowKjf5qrYBZAnehoXW83ooh'),
  ('momo_maria', 'football', 8, 'FWD', 'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo'),
  ('momo_maria', 'football', 9, 'FWD', 'NVDAVuiB7hwd3m5Wa1JuHNovPaPG6BH1QNztbKFxNjv'),
  ('momo_maria', 'football', 10, 'FWD', 'Xsf9mBktVB9BSU5kf4nHxPq5hCBJ2j2ui3ecFGxPRGc'),
  ('momo_maria', 'basketball', 0, 'PG', 'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo'),
  ('momo_maria', 'basketball', 1, 'SG', 'NVDAVuiB7hwd3m5Wa1JuHNovPaPG6BH1QNztbKFxNjv'),
  ('momo_maria', 'basketball', 2, 'SF', 'ANTBTZQ1EUuTxUs3tfeampxdqTWPHmwyJmcWj4xoAyNe'),
  ('momo_maria', 'basketball', 3, 'PF', 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX'),
  ('momo_maria', 'basketball', 4, 'C', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('momo_maria', 'american_football', 0, 'QB', 'ANTBTZQ1EUuTxUs3tfeampxdqTWPHmwyJmcWj4xoAyNe'),
  ('momo_maria', 'american_football', 1, 'RB', 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX'),
  ('momo_maria', 'american_football', 2, 'RB', 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb'),
  ('momo_maria', 'american_football', 3, 'WR', 'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo'),
  ('momo_maria', 'american_football', 4, 'WR', 'NVDAVuiB7hwd3m5Wa1JuHNovPaPG6BH1QNztbKFxNjv'),
  ('momo_maria', 'american_football', 5, 'WR', 'Xsf9mBktVB9BSU5kf4nHxPq5hCBJ2j2ui3ecFGxPRGc'),
  ('momo_maria', 'american_football', 6, 'TE', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('momo_maria', 'american_football', 7, 'FLEX', 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'),
  ('gamer_value', 'football', 0, 'GK', 'JNJg1znKdF712Phe7L7z52AATAvEjEytBdN2w8Lnh1Y'),
  ('gamer_value', 'football', 4, 'MID', 'Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8'),
  ('gamer_value', 'football', 5, 'MID', 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb'),
  ('gamer_value', 'football', 6, 'MID', 'DJTu7vi8norVzdVAffgvb39VP7wjKeTsgaMBJrzfxvoF'),
  ('gamer_value', 'football', 8, 'FWD', 'Xsf9mBktVB9BSU5kf4nHxPq5hCBJ2j2ui3ecFGxPRGc'),
  ('gamer_value', 'football', 9, 'FWD', 'XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ'),
  ('gamer_value', 'football', 10, 'FWD', 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'),
  ('gamer_value', 'basketball', 0, 'PG', 'Xsf9mBktVB9BSU5kf4nHxPq5hCBJ2j2ui3ecFGxPRGc'),
  ('gamer_value', 'basketball', 1, 'SG', 'XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ'),
  ('gamer_value', 'basketball', 2, 'SF', 'Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8'),
  ('gamer_value', 'basketball', 3, 'PF', 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb'),
  ('gamer_value', 'basketball', 4, 'C', 'JNJg1znKdF712Phe7L7z52AATAvEjEytBdN2w8Lnh1Y'),
  ('gamer_value', 'american_football', 0, 'QB', 'Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8'),
  ('gamer_value', 'american_football', 1, 'RB', 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb'),
  ('gamer_value', 'american_football', 2, 'RB', 'DJTu7vi8norVzdVAffgvb39VP7wjKeTsgaMBJrzfxvoF'),
  ('gamer_value', 'american_football', 3, 'WR', 'Xsf9mBktVB9BSU5kf4nHxPq5hCBJ2j2ui3ecFGxPRGc'),
  ('gamer_value', 'american_football', 4, 'WR', 'XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ'),
  ('gamer_value', 'american_football', 5, 'WR', 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'),
  ('gamer_value', 'american_football', 6, 'TE', 'JNJg1znKdF712Phe7L7z52AATAvEjEytBdN2w8Lnh1Y'),
  ('gamer_value', 'american_football', 7, 'FLEX', 'Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu'),
  ('energy_hedge', 'football', 0, 'GK', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('energy_hedge', 'football', 4, 'MID', 'Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8'),
  ('energy_hedge', 'football', 5, 'MID', 'SPYBo66VJPFjh1pXMb9Le53kDYWTK1zzYVDeVRWtsbi'),
  ('energy_hedge', 'football', 6, 'MID', 'GooGLMvZtJZXHdNZy95RUrAMCCKxV6ghK3qE5ddBgVm5'),
  ('energy_hedge', 'football', 8, 'FWD', 'XsgSaSvNSqLTtFuyWPBhK9196Xb9Bbdyjj4fH3cPJGo'),
  ('energy_hedge', 'football', 9, 'FWD', 'TSLAqBbv4CNCnzWFeB7LmydAyEiNMJtve7DYKLpdK4S'),
  ('energy_hedge', 'football', 10, 'FWD', 'HooDYv5RewLRiMLnEVq3VJqdqxhuE6c5eYvqejMC3e9A'),
  ('energy_hedge', 'basketball', 0, 'PG', 'XsgSaSvNSqLTtFuyWPBhK9196Xb9Bbdyjj4fH3cPJGo'),
  ('energy_hedge', 'basketball', 1, 'SG', 'TSLAqBbv4CNCnzWFeB7LmydAyEiNMJtve7DYKLpdK4S'),
  ('energy_hedge', 'basketball', 2, 'SF', 'Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8'),
  ('energy_hedge', 'basketball', 3, 'PF', 'SPYBo66VJPFjh1pXMb9Le53kDYWTK1zzYVDeVRWtsbi'),
  ('energy_hedge', 'basketball', 4, 'C', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('energy_hedge', 'american_football', 0, 'QB', 'Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8'),
  ('energy_hedge', 'american_football', 1, 'RB', 'SPYBo66VJPFjh1pXMb9Le53kDYWTK1zzYVDeVRWtsbi'),
  ('energy_hedge', 'american_football', 2, 'RB', 'GooGLMvZtJZXHdNZy95RUrAMCCKxV6ghK3qE5ddBgVm5'),
  ('energy_hedge', 'american_football', 3, 'WR', 'XsgSaSvNSqLTtFuyWPBhK9196Xb9Bbdyjj4fH3cPJGo'),
  ('energy_hedge', 'american_football', 4, 'WR', 'TSLAqBbv4CNCnzWFeB7LmydAyEiNMJtve7DYKLpdK4S'),
  ('energy_hedge', 'american_football', 5, 'WR', 'HooDYv5RewLRiMLnEVq3VJqdqxhuE6c5eYvqejMC3e9A'),
  ('energy_hedge', 'american_football', 6, 'TE', 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2'),
  ('energy_hedge', 'american_football', 7, 'FLEX', 'CzLTZppPdZtTjyq3WGpHLstoc3GLhu7zH5Zg6xUa6Gv5'),
  ('quiet_compounder', 'football', 0, 'GK', 'SKHYhSjuRWHgikq8eRKbtBbpABgJSkd7ytQV14i9EQ3'),
  ('quiet_compounder', 'football', 1, 'DEF', 'SNDKbwMUQvZhnLnxLduradgLHG5KrPuKwpnrkkGRhfH'),
  ('quiet_compounder', 'football', 4, 'MID', 'ANTBTZQ1EUuTxUs3tfeampxdqTWPHmwyJmcWj4xoAyNe'),
  ('quiet_compounder', 'football', 5, 'MID', 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp'),
  ('quiet_compounder', 'football', 6, 'MID', 'XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN'),
  ('quiet_compounder', 'football', 7, 'MID', 'DJTu7vi8norVzdVAffgvb39VP7wjKeTsgaMBJrzfxvoF'),
  ('quiet_compounder', 'football', 8, 'FWD', 'AMD8XwJXgQ9WV45Wyj9yFLejxzf2J6VM1PJY8bJEjeES'),
  ('quiet_compounder', 'football', 9, 'FWD', 'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo'),
  ('quiet_compounder', 'football', 10, 'FWD', 'BoTx8y9ynfdxf5ZjWtCoBVkff52qKA82ysaLU8ZM6d8T'),
  ('quiet_compounder', 'basketball', 0, 'PG', 'AMD8XwJXgQ9WV45Wyj9yFLejxzf2J6VM1PJY8bJEjeES'),
  ('quiet_compounder', 'basketball', 1, 'SG', 'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo'),
  ('quiet_compounder', 'basketball', 2, 'SF', 'ANTBTZQ1EUuTxUs3tfeampxdqTWPHmwyJmcWj4xoAyNe'),
  ('quiet_compounder', 'basketball', 3, 'PF', 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp'),
  ('quiet_compounder', 'basketball', 4, 'C', 'SKHYhSjuRWHgikq8eRKbtBbpABgJSkd7ytQV14i9EQ3'),
  ('quiet_compounder', 'american_football', 0, 'QB', 'ANTBTZQ1EUuTxUs3tfeampxdqTWPHmwyJmcWj4xoAyNe'),
  ('quiet_compounder', 'american_football', 1, 'RB', 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp'),
  ('quiet_compounder', 'american_football', 2, 'RB', 'XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN'),
  ('quiet_compounder', 'american_football', 3, 'WR', 'AMD8XwJXgQ9WV45Wyj9yFLejxzf2J6VM1PJY8bJEjeES'),
  ('quiet_compounder', 'american_football', 4, 'WR', 'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo'),
  ('quiet_compounder', 'american_football', 5, 'WR', 'BoTx8y9ynfdxf5ZjWtCoBVkff52qKA82ysaLU8ZM6d8T'),
  ('quiet_compounder', 'american_football', 6, 'TE', 'SKHYhSjuRWHgikq8eRKbtBbpABgJSkd7ytQV14i9EQ3'),
  ('quiet_compounder', 'american_football', 7, 'FLEX', 'DJTu7vi8norVzdVAffgvb39VP7wjKeTsgaMBJrzfxvoF'),
  ('quiet_compounder', 'american_football', 8, 'K', 'SNDKbwMUQvZhnLnxLduradgLHG5KrPuKwpnrkkGRhfH')
) as v(username, sport_mode, slot_index, position_label, token_mint)
join users u on u.username = v.username
join rosters r on r.user_id = u.id and r.sport_mode = v.sport_mode
-- A mint only reaches a roster once the catalogue lists it (roster_slots has a
-- foreign key to xstocks). On a database whose catalogue has not been filled
-- yet, the slot is simply skipped instead of failing the migration.
join xstocks x on x.mint = v.token_mint
on conflict (roster_id, slot_index) do nothing;

-- Every seed, with real wallets, three sports, a fielded team and a score.
select u.username,
       (select count(*) from classic_scores c where c.user_id = u.id) as sports,
       (select round(sum(c.total_points), 1) from classic_scores c where c.user_id = u.id) as points,
       (select count(*) from rosters r where r.user_id = u.id) as rosters,
       (select count(*) from roster_slots s join rosters r on r.id = s.roster_id
         where r.user_id = u.id) as slots
from users u
where u.is_seed
order by points desc nulls last;

commit;
