-- International phone numbers. Indian numbers keep their existing 10-digit form (so earlier
-- replies still match); other countries are stored as +<country code><number>.
create or replace function public.normalize_engagement_phone(p_phone text)
returns text language plpgsql immutable as $$
declare
  raw text := btrim(coalesce(p_phone, ''));
  d   text := regexp_replace(raw, '[^0-9]', '', 'g');
begin
  if raw ~ '[^0-9+()\s.\-]' or raw ~ '.\+' then return null; end if;     -- letters, or a + anywhere but the start
  if left(raw, 1) = '+' then
    if d like '91%' and char_length(d) = 12 then return right(d, 10); end if;
    if char_length(d) between 8 and 15 and left(d, 1) <> '0' then return '+' || d; end if;
    return null;
  end if;
  if char_length(d) = 10 then return d; end if;
  if char_length(d) = 11 and left(d, 1) = '0' then return right(d, 10); end if;
  if char_length(d) = 12 and left(d, 2) = '91' then return right(d, 10); end if;
  if char_length(d) = 13 and left(d, 3) = '091' then return right(d, 10); end if;
  if char_length(d) between 11 and 15 and left(d, 2) = '00' then return '+' || substr(d, 3); end if;
  if char_length(d) between 11 and 15 and left(d, 1) <> '0' then return '+' || d; end if;
  return null;
end $$;

create or replace function public.submit_engagement_rsvp(
  p_full_name text, p_phone text, p_attending boolean, p_guest_count int,
  p_dietary text default 'none', p_dietary_notes text default null, p_message text default null
) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_phone text := normalize_engagement_phone(p_phone);
  v_name  text := btrim(coalesce(p_full_name, ''));
  v_by    date;
  v_new   boolean;
begin
  select respond_by into v_by from engagement_rsvp_settings where id = 1;
  if v_by is not null and (now() at time zone 'Asia/Kolkata')::date > v_by then
    raise exception 'RSVP_CLOSED' using errcode = 'P0001';
  end if;
  if v_phone is null then
    raise exception 'BAD_PHONE' using errcode = 'P0001';
  end if;
  if char_length(v_name) < 2 or char_length(v_name) > 80 then
    raise exception 'BAD_NAME' using errcode = 'P0001';
  end if;
  if p_attending is null then
    raise exception 'BAD_ATTENDING' using errcode = 'P0001';
  end if;
  if p_attending and (p_guest_count is null or p_guest_count < 1 or p_guest_count > 10) then
    raise exception 'BAD_GUESTS' using errcode = 'P0001';
  end if;
  if p_attending and coalesce(p_dietary, '') not in ('veg', 'non-veg') then
    raise exception 'BAD_DIET' using errcode = 'P0001';
  end if;

  insert into engagement_rsvps as r (phone, full_name, attending, guest_count, dietary, dietary_notes, message)
  values (
    v_phone, v_name, p_attending,
    case when p_attending then p_guest_count else 0 end,
    case when p_attending then p_dietary else 'none' end,
    null,
    nullif(btrim(left(coalesce(p_message, ''), 500)), '')
  )
  on conflict (phone) do update set
    full_name = excluded.full_name, attending = excluded.attending, guest_count = excluded.guest_count,
    dietary = excluded.dietary, dietary_notes = excluded.dietary_notes, message = excluded.message,
    updated_at = now()
  returning (xmax = 0) into v_new;

  return json_build_object('ok', true, 'updated', not v_new);
end $$;

-- Public, read-only: the RSVP deadline (null = no deadline) and the guest limit, for the form.
create or replace function public.engagement_rsvp_info()
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'respond_by', (select respond_by from engagement_rsvp_settings where id = 1),
    'closed', coalesce((select (now() at time zone 'Asia/Kolkata')::date > respond_by from engagement_rsvp_settings where id = 1), false),
    'max_guests', 10)
$$;

revoke all on function public.normalize_engagement_phone(text) from public, anon, authenticated;
revoke all on function public.engagement_rsvp_info() from public;
grant execute on function public.engagement_rsvp_info() to anon, authenticated;
grant execute on function public.submit_engagement_rsvp(text, text, boolean, int, text, text, text) to anon, authenticated;;
