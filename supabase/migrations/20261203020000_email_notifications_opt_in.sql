ALTER TABLE registered_users
  ADD COLUMN IF NOT EXISTS email_notifications_enabled BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
DECLARE
  preference_default TEXT;
BEGIN
  SELECT column_default
    INTO preference_default
    FROM information_schema.columns
   WHERE table_schema = current_schema()
     AND table_name = 'registered_users'
     AND column_name = 'email_notifications_enabled';

  IF preference_default IS NOT NULL AND lower(preference_default) LIKE 'true%' THEN
    UPDATE registered_users
       SET email_notifications_enabled = FALSE;
  END IF;
END $$;

ALTER TABLE registered_users
  ALTER COLUMN email_notifications_enabled SET DEFAULT FALSE;
