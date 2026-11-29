alter table public.engagement_rsvps drop constraint if exists engagement_rsvps_dietary_check;
update public.engagement_rsvps set dietary = 'none' where dietary not in ('none', 'veg', 'non-veg');
alter table public.engagement_rsvps add constraint engagement_rsvps_dietary_check check (dietary in ('none', 'veg', 'non-veg'));

create or replace function public.submit_engagement_rsvp(
  p_full_name text, p_phone text, p_attending boolean, p_guest_count int,
  p_dietary text default 'none', p_dietary_notes text default null, p_message text default null
) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_name  text := btrim(coalesce(p_full_name, ''));
  v_by    date;
  v_new   boolean;
begin
  select respond_by into v_by from engagement_rsvp_settings where id = 1;
  if v_by is not null and (now() at time zone 'Asia/Kolkata')::date > v_by then
    raise exception 'RSVP_CLOSED' using errcode = 'P0001';
  end if;
  if char_length(v_phone) > 10 and (v_phone like '91%' or v_phone like '0%') then
    v_phone := right(v_phone, 10);
  end if;
  if char_length(v_phone) < 10 or char_length(v_phone) > 15 then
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
end $$;;
