-- profiles.website は http/https のURLだけ許可する（javascript: などのスキームを保存させない）。
-- 既存データに不正な値があれば先に空にしてから制約を付ける。
UPDATE public.profiles
   SET website = ''
 WHERE website IS NOT NULL
   AND website <> ''
   AND website !~* '^https?://';

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_website_http_only;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_website_http_only
  CHECK (website IS NULL OR website = '' OR website ~* '^https?://');
