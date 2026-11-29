create table if not exists public.engagement_rsvps_backup_20261127 as select * from public.engagement_rsvps;
alter table public.engagement_rsvps_backup_20261127 enable row level security;
revoke all on public.engagement_rsvps_backup_20261127 from anon, authenticated;;
