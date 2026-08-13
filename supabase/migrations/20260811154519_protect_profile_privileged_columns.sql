/*
# Protect profile privilege columns

1. Security
- Prevent signed-in browsers from inserting or changing `plan` and `role` values on profiles.
- Keep display name and language available for the initial account setup.
- The founder role and paid plan can only be assigned by trusted server-side administration.

2. Important Notes
- Existing profile rows and user data are preserved.
- The client still creates its own profile, but privileged fields use database defaults.
*/

REVOKE INSERT ON public.profiles FROM authenticated;
GRANT INSERT (id, display_name, preferred_language) ON public.profiles TO authenticated;
