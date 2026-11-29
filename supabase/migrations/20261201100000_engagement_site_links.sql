-- Personal engagement links on the engagement site (sweekruti-siddhanth-engagement.vercel.app/f/<code>),
-- and the engagement site's replies (engagement_rsvps, from its general link) tracked in the app.
--
-- Data impact (additive):
-- * engagement_rsvp_settings gains wedding_id: the wedding the engagement site's replies belong to. It is
--   set to the one wedding that has an engagement function (left empty if there isn't exactly one).
--   Only members of that wedding see those replies in the app; before this, any wedding's guest editor could.
-- * engagement_rsvps gains matched_household_id / matched_at: a general-link reply matched to a family is
--   saved as that family's engagement reply and then counted once, as the family's. Nothing is deleted.
-- * family_link_attempts (new, private): replies sent from a family's link in the last hour, so one link
--   can't flood replies (the engagement site calls the database directly, without the app's limiter).
-- * engagement_rsvp_list (the site's password-protected replies page) also lists family replies.
-- * Catering for the engagement counts general-link replies that aren't matched to a family.

alter table public.engagement_rsvp_settings add column if not exists wedding_id uuid references public.weddings(id) on delete set null;
update public.engagement_rsvp_settings s set wedding_id = (
  select f.wedding_id from public.functions f where private.function_occasion(f.function_type, f.name) = 'engagement' group by f.wedding_id limit 1)
where s.id = 1 and s.wedding_id is null
  and (select count(distinct f.wedding_id) from public.functions f where private.function_occasion(f.function_type, f.name) = 'engagement') = 1;

alter table public.engagement_rsvps
  add column if not exists matched_household_id uuid references public.guest_households(id) on delete set null,
  add column if not exists matched_at timestamptz;

/* Whether the engagement site's general-link replies belong to this wedding. */
create function private.owns_engagement_site(p_wedding_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.engagement_rsvp_settings s where s.id = 1 and s.wedding_id = p_wedding_id);
$$;
revoke all on function private.owns_engagement_site(uuid) from public, anon, authenticated;

-- The general link's replies, for anyone who can see the guest list (names and phones, like the list itself).
create or replace function public.get_old_engagement_replies(p_wedding_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_module_access(p_wedding_id, 'guests', 'read') then raise exception 'Guest read permission required.' using errcode = '42501'; end if;
  if not private.owns_engagement_site(p_wedding_id) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.full_name, 'phone', r.phone, 'attending', r.attending, 'guests', r.guest_count, 'dietary', r.dietary,
      'message', coalesce(r.message, ''), 'updated_at', r.updated_at, 'matched_household_id', r.matched_household_id, 'matched_family', h.name) order by r.updated_at)
    from public.engagement_rsvps r left join public.guest_households h on h.id = r.matched_household_id and h.wedding_id = p_wedding_id), '[]'::jsonb);
end $$;

/*
 * Matches a general-link reply to a family: it's saved as the family's engagement reply (all veg or all
 * non-veg, as the site asked) and counted once from then on. p_household_id null undoes the match (the
 * family's reply stays).
 */
create function public.match_old_engagement_reply(p_wedding_id uuid, p_rsvp_id uuid, p_household_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid := private.require_guest_edit(p_wedding_id); v_reply public.engagement_rsvps%rowtype; v_functions uuid[]; v_result jsonb;
begin
  if not private.owns_engagement_site(p_wedding_id) then raise exception 'That reply isn''t in this wedding.' using errcode = '22023'; end if;
  select * into v_reply from public.engagement_rsvps where id = p_rsvp_id for update;
  if not found then raise exception 'That reply no longer exists.' using errcode = '22023'; end if;
  if p_household_id is null then
    update public.engagement_rsvps set matched_household_id = null, matched_at = null where id = p_rsvp_id;
    return jsonb_build_object('status', 'saved');
  end if;
  perform 1 from public.guest_households where wedding_id = p_wedding_id and id = p_household_id for update;
  if not found then raise exception 'Household not found in this wedding.' using errcode = '23503'; end if;
  v_functions := private.family_engagement_functions(p_wedding_id, p_household_id);
  if cardinality(v_functions) = 0 then return jsonb_build_object('status', 'invalid', 'field', 'events'); end if;
  v_result := private.save_family_reply(p_wedding_id, p_household_id, 'engagement', null, v_reply.attending, least(v_reply.guest_count, 20),
    case when v_reply.attending then v_functions else '{}' end, 'none', '', case when v_reply.dietary = 'veg' then least(v_reply.guest_count, 20) else 0 end,
    left(coalesce(v_reply.message, ''), 1000), left(v_reply.full_name, 120), left(v_reply.phone, 20), 'planner', v_user);
  if v_result->>'status' = 'saved' then
    update public.engagement_rsvps set matched_household_id = p_household_id, matched_at = now() where id = p_rsvp_id;
  end if;
  return v_result;
end $$;
revoke all on function public.match_old_engagement_reply(uuid, uuid, uuid) from public, anon;
grant execute on function public.match_old_engagement_reply(uuid, uuid, uuid) to authenticated;

-- Replies sent from a family's link, kept a day, to limit each link to 30 an hour.
create table public.family_link_attempts (
  household_id uuid not null references public.guest_households(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index family_link_attempts_idx on public.family_link_attempts (household_id, created_at);
alter table public.family_link_attempts enable row level security;
revoke all on table public.family_link_attempts from anon, authenticated;

create or replace function public.submit_family_engagement_reply(p_code text,p_attending boolean,p_guest_count integer,p_veg_count integer,p_message text,p_name text,p_phone text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_household public.guest_households%rowtype; v_functions uuid[];
begin
  if p_code is null or p_code !~ '^[A-Za-z0-9]{12,32}$' then return jsonb_build_object('status','unavailable'); end if;
  select * into v_household from public.guest_households where invite_code=p_code and invite_removed_at is null for update;
  if not found then return jsonb_build_object('status','unavailable'); end if;
  delete from public.family_link_attempts where created_at < now() - interval '1 day';
  if (select count(*) from public.family_link_attempts where household_id = v_household.id and created_at > now() - interval '1 hour') >= 30 then
    return jsonb_build_object('status','busy');
  end if;
  insert into public.family_link_attempts (household_id) values (v_household.id);
  v_functions:=private.family_engagement_functions(v_household.wedding_id,v_household.id);
  if cardinality(v_functions)=0 then return jsonb_build_object('status','unavailable'); end if;
  if char_length(pg_catalog.btrim(coalesce(p_name,''))) not between 2 and 120 then return jsonb_build_object('status','invalid','field','fullName'); end if;
  if coalesce(p_phone,'') !~ '^\+?[0-9][0-9 ()-]{6,19}$' then return jsonb_build_object('status','invalid','field','phone'); end if;
  if p_attending and p_veg_count is null then return jsonb_build_object('status','invalid','field','vegCount'); end if;
  return private.save_family_reply(v_household.wedding_id,v_household.id,'engagement',v_household.invite_max_guests,p_attending,p_guest_count,
    case when p_attending then v_functions else '{}' end,'none','',coalesce(p_veg_count,0),p_message,p_name,p_phone,'invite_link',null);
end $$;

-- The site's replies page: the general link's replies (as before, with the family each was matched to)
-- and the families' own replies, with totals that count each reply once.
create or replace function public.engagement_rsvp_list(p_password text)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare v_hash text; v_wedding uuid;
begin
  select password_hash, wedding_id into v_hash, v_wedding from engagement_rsvp_settings where id = 1;
  if v_hash is null or p_password is null or crypt(p_password, v_hash) <> v_hash then
    perform pg_sleep(1);
    raise exception 'BAD_PASSWORD' using errcode = 'P0001';
  end if;
  return json_build_object(
    'respond_by', (select respond_by from engagement_rsvp_settings where id = 1),
    'totals', (select json_build_object(
        'replies',   count(*),
        'attending', count(*) filter (where attending),
        'declined',  count(*) filter (where not attending),
        'guests',    coalesce(sum(guests) filter (where attending), 0))
      from (
        select attending, guest_count guests from engagement_rsvps where matched_household_id is null
        union all
        select r.attending, r.guest_count from family_replies r join guest_households h on h.wedding_id = r.wedding_id and h.id = r.household_id
        where r.occasion = 'engagement' and r.wedding_id = v_wedding and h.invite_removed_at is null
      ) t),
    'replies', coalesce((select json_agg(json_build_object(
        'name', r.full_name, 'phone', r.phone, 'attending', r.attending, 'guests', r.guest_count,
        'dietary', r.dietary, 'dietary_notes', r.dietary_notes, 'message', r.message,
        'created_at', r.created_at, 'updated_at', r.updated_at, 'matched_family', h.name) order by r.updated_at desc)
      from engagement_rsvps r left join guest_households h on h.id = r.matched_household_id), '[]'::json),
    'family_replies', coalesce((select json_agg(json_build_object(
        'family', h.name, 'name', r.reply_name, 'phone', r.reply_phone, 'attending', r.attending, 'guests', r.guest_count,
        'veg', r.veg_count, 'nonveg', r.nonveg_count, 'message', r.message, 'source', r.source, 'updated_at', r.updated_at) order by r.updated_at desc)
      from family_replies r join guest_households h on h.wedding_id = r.wedding_id and h.id = r.household_id
      where r.occasion = 'engagement' and r.wedding_id = v_wedding and h.invite_removed_at is null), '[]'::json)
  );
end $$;

-- Catering for the engagement also counts general-link replies not matched to a family.
create or replace function public.get_catering_family_counts(p_wedding_id uuid,p_service_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_function uuid; v_occasion text; v_general boolean;
begin
  if not private.has_module_access(p_wedding_id,'logistics','read') then raise exception 'Logistics read permission required.'; end if;
  select s.function_id,private.function_occasion(f.function_type,f.name) into v_function,v_occasion from public.catering_meal_services s join public.functions f on f.wedding_id=s.wedding_id and f.id=s.function_id where s.wedding_id=p_wedding_id and s.id=p_service_id;
  if not found then raise exception 'Catering service not found.'; end if;
  v_general := v_occasion='engagement' and private.owns_engagement_site(p_wedding_id);
  return (
    with invited as (
      select h.id,h.name from public.family_function_invites i join public.guest_households h on h.wedding_id=i.wedding_id and h.id=i.household_id
      where i.wedding_id=p_wedding_id and i.function_id=v_function and h.invite_removed_at is null
    ), replies as (
      select v.name,r.attending and v_function=any(r.function_ids) as coming,r.guest_count,r.dietary,r.veg_count,r.nonveg_count
      from invited v join public.family_replies r on r.wedding_id=p_wedding_id and r.household_id=v.id and r.occasion=v_occasion
    ), general as (
      select g.full_name||' (general link)' as name,g.attending as coming,g.guest_count,'none'::text as dietary,
        case when g.attending and g.dietary='veg' then g.guest_count when g.attending then 0 end as veg_count,
        case when g.attending and g.dietary='non-veg' then g.guest_count when g.attending then 0 end as nonveg_count
      from public.engagement_rsvps g where v_general and g.matched_household_id is null
    ), everyone as (select * from replies union all select * from general)
    select jsonb_build_object(
      'invited_families',(select count(*) from invited)::integer,
      'replied_families',(select count(*) from replies)::integer,
      'general_replies',(select count(*) from general)::integer,
      'coming_people',coalesce((select sum(guest_count) from everyone where coming),0)::integer,
      'families',coalesce((select jsonb_agg(jsonb_build_object('name',name,'people',guest_count,'dietary',dietary,'veg',veg_count,'nonveg',nonveg_count) order by name) from everyone where coming),'[]'::jsonb)
    )
  );
end $$;

create or replace function public.get_catering_dietary_summary(p_wedding_id uuid,p_service_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_service public.catering_meal_services; v_result jsonb; v_general boolean;
begin
  if not private.has_module_access(p_wedding_id,'logistics','read') then raise exception 'Logistics read permission required.'; end if;
  select * into v_service from public.catering_meal_services where wedding_id=p_wedding_id and id=p_service_id;
  if not found then raise exception 'Catering service not found.'; end if;
  select private.function_occasion(f.function_type,f.name)='engagement' and private.owns_engagement_site(p_wedding_id) into v_general from public.functions f where f.wedding_id=p_wedding_id and f.id=v_service.function_id;
  -- Aggregates only: each food choice with the number of people coming. No names or notes.
  select jsonb_build_object(
    'preferences',coalesce((select jsonb_agg(jsonb_build_object('preference',dietary,'count',n) order by dietary) from (
      select c.dietary,sum(c.n)::integer n from (
        select case when r.veg_count is null then r.dietary else 'vegetarian' end dietary,case when r.veg_count is null then r.guest_count else r.veg_count end n
        from public.family_replies r join public.guest_households h on h.wedding_id=r.wedding_id and h.id=r.household_id
        where r.wedding_id=p_wedding_id and r.attending and v_service.function_id=any(r.function_ids) and h.invite_removed_at is null
        union all
        select 'non-vegetarian',r.nonveg_count from public.family_replies r join public.guest_households h on h.wedding_id=r.wedding_id and h.id=r.household_id
        where r.wedding_id=p_wedding_id and r.attending and v_service.function_id=any(r.function_ids) and h.invite_removed_at is null and r.nonveg_count is not null
        union all
        select case g.dietary when 'veg' then 'vegetarian' when 'non-veg' then 'non-vegetarian' else 'none' end,g.guest_count
        from public.engagement_rsvps g where coalesce(v_general,false) and g.attending and g.matched_household_id is null
      ) c where c.dietary<>'none' and c.n>0 group by c.dietary) s),'[]'::jsonb),
    'assistance_count',(select count(*)::integer from public.family_replies r join public.guest_households h on h.wedding_id=r.wedding_id and h.id=r.household_id
      where r.wedding_id=p_wedding_id and r.attending and v_service.function_id=any(r.function_ids) and h.invite_removed_at is null and btrim(r.dietary_notes)<>'')
  ) into v_result;
  return v_result;
end $$;

create or replace function public.capture_catering_count_snapshot(p_wedding_id uuid,p_service_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_user uuid:=(select auth.uid()); v_service public.catering_meal_services; v_id uuid;
  v_invited integer; v_confirmed integer; v_manual integer; v_expected integer; v_total integer; v_categories jsonb;
begin
  if v_user is null or not private.has_module_access(p_wedding_id,'logistics','edit') then raise exception 'Logistics edit permission required.'; end if;
  select * into v_service from public.catering_meal_services where wedding_id=p_wedding_id and id=p_service_id for update;
  if not found then raise exception 'Catering service not found.'; end if;
  -- Invited: families invited to this function. Confirmed: people coming, from family replies.
  select count(*)::integer into v_invited from public.family_function_invites i join public.guest_households h on h.wedding_id=i.wedding_id and h.id=i.household_id
    where i.wedding_id=p_wedding_id and i.function_id=v_service.function_id and h.invite_removed_at is null;
  select coalesce(sum(r.guest_count),0)::integer into v_confirmed from public.family_replies r join public.guest_households h on h.wedding_id=r.wedding_id and h.id=r.household_id
    where r.wedding_id=p_wedding_id and r.attending and v_service.function_id=any(r.function_ids) and h.invite_removed_at is null;
  -- The engagement also counts the engagement site's general-link replies not matched to a family.
  if exists (select 1 from public.functions f where f.wedding_id=p_wedding_id and f.id=v_service.function_id and private.function_occasion(f.function_type,f.name)='engagement') and private.owns_engagement_site(p_wedding_id) then
    v_confirmed:=v_confirmed+coalesce((select sum(g.guest_count) from public.engagement_rsvps g where g.attending and g.matched_household_id is null),0)::integer;
  end if;
  select sum(manual_expected_count)::integer into v_manual from public.catering_service_counts where wedding_id=p_wedding_id and meal_service_id=p_service_id;
  -- People coming count as adult meals; enter adult and child counts by hand to split them.
  select jsonb_build_object(
    'adult',jsonb_build_object('assigned',v_confirmed,'confirmed',v_confirmed,'manual_expected',max(c.manual_expected_count) filter(where c.category='adult'),'actual',max(c.actual_attendance) filter(where c.category='adult'),'rate',max(c.per_plate_rate) filter(where c.category='adult')),
    'child',jsonb_build_object('assigned',0,'confirmed',0,'manual_expected',max(c.manual_expected_count) filter(where c.category='child'),'actual',max(c.actual_attendance) filter(where c.category='child'),'rate',max(c.per_plate_rate) filter(where c.category='child')),
    'vendor',jsonb_build_object('manual_expected',max(c.manual_expected_count) filter(where c.category='vendor'),'actual',max(c.actual_attendance) filter(where c.category='vendor'),'rate',max(c.per_plate_rate) filter(where c.category='vendor')),
    'staff',jsonb_build_object('manual_expected',max(c.manual_expected_count) filter(where c.category='staff'),'actual',max(c.actual_attendance) filter(where c.category='staff'),'rate',max(c.per_plate_rate) filter(where c.category='staff'))
  ) into v_categories
  from public.catering_service_counts c where c.wedding_id=p_wedding_id and c.meal_service_id=p_service_id group by c.wedding_id;
  if exists(select 1 from public.catering_service_counts where wedding_id=p_wedding_id and meal_service_id=p_service_id and category in ('vendor','staff') and manual_expected_count is null) then raise exception 'Enter vendor and staff expected counts before capturing a final count; unknown is not zero.'; end if;
  v_expected:=coalesce((v_categories->'adult'->>'manual_expected')::integer,v_confirmed,0)
    +coalesce((v_categories->'child'->>'manual_expected')::integer,0)
    +coalesce((v_categories->'vendor'->>'manual_expected')::integer,0)
    +coalesce((v_categories->'staff'->>'manual_expected')::integer,0);
  v_total:=greatest(v_expected,coalesce(v_service.approved_guarantee,v_expected))+v_service.agreed_buffer;
  insert into public.catering_count_snapshots(wedding_id,meal_service_id,captured_by_user_id,final_count_deadline,invited_count,confirmed_count,manual_expected_count,approved_guarantee,agreed_buffer,final_catering_count,currency,category_totals,booking_id)
  values(p_wedding_id,p_service_id,v_user,v_service.final_count_deadline,v_invited,v_confirmed,v_manual,v_service.approved_guarantee,v_service.agreed_buffer,v_total,v_service.currency,coalesce(v_categories,'{}'::jsonb),v_service.booking_id) returning id into v_id;
  return v_id;
end $$;
