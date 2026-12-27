-- Keep the Auth trigger and the registration Edge Function aligned on display names.
CREATE OR REPLACE FUNCTION public.handle_new_kuro_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  requested_username text;
  requested_display_name text;
BEGIN
  requested_username := COALESCE(
    NEW.raw_user_meta_data ->> 'username',
    NEW.raw_user_meta_data ->> 'handle'
  );

  IF requested_username IS NULL
     OR requested_username !~ '^[A-Za-z0-9_]{3,24}$' THEN
    requested_username :=
      'kuro_' || SUBSTR(REPLACE(NEW.id::text, '-', ''), 1, 12);
  END IF;

  requested_display_name := NULLIF(BTRIM(NEW.raw_user_meta_data ->> 'name'), '');
  IF requested_display_name IS NULL THEN
    requested_display_name := requested_username;
  END IF;

  INSERT INTO public.profiles (id, username, display_name, bio)
  VALUES (NEW.id, requested_username, LEFT(requested_display_name, 40), '')
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$function$;



-- Keep the public display name independent from the login username.
CREATE OR REPLACE FUNCTION public.sync_profile_username_alias()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  RETURN NEW;
END;
$function$;

-- Recover only names already supplied in Auth metadata; leave other profiles intact.
UPDATE public.profiles AS p
SET display_name = LEFT(BTRIM(u.raw_user_meta_data ->> 'name'), 40),
    updated_at = now()
FROM auth.users AS u
WHERE u.id = p.id
  AND NULLIF(BTRIM(u.raw_user_meta_data ->> 'name'), '') IS NOT NULL
  AND p.display_name = p.username
  AND char_length(BTRIM(u.raw_user_meta_data ->> 'name')) BETWEEN 1 AND 40;
