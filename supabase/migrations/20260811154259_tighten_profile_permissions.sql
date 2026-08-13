/*
# Protect account-controlled profile fields

1. Security
- Remove browser updates to profiles so plan and role cannot be altered by a learner.
- Profile preferences remain readable and can be extended through trusted server-side flows later.

2. Important Notes
- This is intentionally non-destructive and only changes access rules.
*/

DROP POLICY IF EXISTS "profiles_update_own_preferences" ON public.profiles;
