-- ════════════════════════════════════════════════════════════════════════════
-- ANITA GODOWN — SUPABASE STORAGE BUCKET FOR ORIGINAL QUALITY PHOTOS
-- Fixes "canceling statement due to statement timeout" permanently!
-- Run once in Supabase SQL Editor. Idempotent (safe to run multiple times).
-- ════════════════════════════════════════════════════════════════════════════

-- 1) Create public storage bucket for full-resolution photos & signatures
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'vault-photos',
  'vault-photos',
  true,
  20971520, -- 20 MB per photo
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = true,
  file_size_limit = 20971520;

-- 2) Allow app (anon / authenticated) to upload, read, update, delete vault photos
drop policy if exists "vault_photos_read" on storage.objects;
create policy "vault_photos_read"
  on storage.objects for select
  using (bucket_id = 'vault-photos');

drop policy if exists "vault_photos_insert" on storage.objects;
create policy "vault_photos_insert"
  on storage.objects for insert
  with check (bucket_id = 'vault-photos');

drop policy if exists "vault_photos_update" on storage.objects;
create policy "vault_photos_update"
  on storage.objects for update
  using (bucket_id = 'vault-photos');

drop policy if exists "vault_photos_delete" on storage.objects;
create policy "vault_photos_delete"
  on storage.objects for delete
  using (bucket_id = 'vault-photos');
