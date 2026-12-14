-- ============================================================================
-- PLANTIFY Positive Gamification Schema (Optional Cloud Sync Table)
-- ============================================================================
-- Most progress (XP, levels, streaks, species stamps, badges, plant happiness,
-- weekly recap) is computed client-side from existing care logs, plants, and
-- scans. This optional table persists lightweight cosmetic unlocks, equipped
-- cosmetics, vacation-mode protection, and rewarded completion receipts per
-- user with strict owner-only Row Level Security (auth.uid()).
-- No service role key is required or used.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.game_progress (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  xp_total INTEGER NOT NULL DEFAULT 0 CHECK (xp_total >= 0),
  coins_balance INTEGER NOT NULL DEFAULT 0 CHECK (coins_balance >= 0),
  vacation_mode BOOLEAN NOT NULL DEFAULT FALSE,
  vacation_dates JSONB NOT NULL DEFAULT '[]'::jsonb,
  goal_met_dates JSONB NOT NULL DEFAULT '[]'::jsonb,
  species_stamps JSONB NOT NULL DEFAULT '[]'::jsonb,
  unlocked_cosmetics JSONB NOT NULL DEFAULT '["classic_sage","classic_perforated","botanical"]'::jsonb,
  equipped_theme TEXT NOT NULL DEFAULT 'classic_sage',
  equipped_frame TEXT NOT NULL DEFAULT 'classic_perforated',
  equipped_sound_pack TEXT NOT NULL DEFAULT 'botanical',
  caretaker_updates_sent INTEGER NOT NULL DEFAULT 0 CHECK (caretaker_updates_sent >= 0),
  reward_events JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.game_progress ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "game_progress_select_own" ON public.game_progress;
CREATE POLICY "game_progress_select_own"
  ON public.game_progress
  FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "game_progress_insert_own" ON public.game_progress;
CREATE POLICY "game_progress_insert_own"
  ON public.game_progress
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "game_progress_update_own" ON public.game_progress;
CREATE POLICY "game_progress_update_own"
  ON public.game_progress
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "game_progress_delete_own" ON public.game_progress;
CREATE POLICY "game_progress_delete_own"
  ON public.game_progress
  FOR DELETE
  USING (auth.uid() = user_id);
