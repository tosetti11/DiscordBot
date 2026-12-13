-- Allow very long-odds parlays: odds_decimal was DECIMAL(6,3) (max 999.999, about +99,899).
ALTER TABLE bets ALTER COLUMN odds_decimal TYPE DECIMAL(14,3);
ALTER TABLE parlay_legs ALTER COLUMN odds_decimal TYPE DECIMAL(14,3);
