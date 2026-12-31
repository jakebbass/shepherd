-- The Refuge permission screen now names OpenRouter and the cloud hosts the AI services may run on
-- (src/lib/legal.ts, healthConsent). That is a material change, so everyone is asked again before
-- their next Refuge use.
--
-- Run this only after the app build with the new wording is on members' phones: the older build would
-- ask again with the old wording and record it as version 2.
update public.app_settings set health_consent_version = 2 where health_consent_version < 2;
