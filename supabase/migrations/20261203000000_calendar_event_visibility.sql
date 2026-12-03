ALTER TABLE calendar_events
  ADD COLUMN IF NOT EXISTS visibility VARCHAR(40) NOT NULL DEFAULT 'mindenki';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'calendar_events_visibility_check'
      AND conrelid = 'calendar_events'::regclass
  ) THEN
    ALTER TABLE calendar_events
      ADD CONSTRAINT calendar_events_visibility_check
      CHECK (visibility IN ('mindenki', 'tagok_es_tanitvanyok', 'csak_tagok'));
  END IF;
END $$;
