insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'screen-share', 'screen-share', true, 31457280,
  array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "screen-share read" on storage.objects;
create policy "screen-share read" on storage.objects
  for select using (bucket_id = 'screen-share');

drop policy if exists "screen-share insert" on storage.objects;
create policy "screen-share insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'screen-share'
    and (storage.foldername(name))[1] ~ '^[0-9]{3}$'
  );

drop policy if exists "screen-share delete" on storage.objects;
create policy "screen-share delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'screen-share' and owner = auth.uid());
