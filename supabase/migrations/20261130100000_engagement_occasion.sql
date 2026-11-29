-- The engagement invitation moves into the app: each family gets its engagement card at
-- /i/<code>/engagement (the same code as its wedding link) and replies there.
--
-- Data impact (additive, nothing deleted that isn't re-saved first):
-- * family_replies and family_reply_history gain `occasion` ('wedding' or 'engagement', existing
--   rows become 'wedding') and veg / non-veg counts. A family now has one reply per occasion: the
--   primary key becomes (wedding_id, household_id, occasion).
-- * A function belongs to the engagement when its type or name mentions an engagement
--   (private.function_occasion); every other function belongs to the wedding.
-- * Existing wedding replies that listed an engagement function are split: an engagement reply is
--   saved with the same answers, and the engagement is taken off the wedding reply's events. A
--   wedding reply that listed only the engagement is then removed (its answers live on in the new
--   engagement reply and in the history).
-- * The wedding link (/i/<code>) shows and accepts only wedding events; new functions serve the
--   engagement card. Catering counts look at the reply for the meal's own occasion and use the
--   veg / non-veg counts when a reply has them.
-- The old engagement site's tables (engagement_rsvps …) are not touched.

create function private.function_occasion(p_type text, p_name text)
returns text language sql immutable set search_path = '' as $$
  select case when pg_catalog.lower(coalesce(p_type, '') || ' ' || coalesce(p_name, '')) ~ '(engage|nischay|nishchay|sakharpuda|ring ceremony)' then 'engagement' else 'wedding' end;
$$;
revoke all on function private.function_occasion(text, text) from public, anon;
grant execute on function private.function_occasion(text, text) to authenticated;

alter table public.family_replies
  add column occasion text not null default 'wedding' check (occasion in ('wedding', 'engagement')),
  add column veg_count integer check (veg_count between 0 and 20),
  add column nonveg_count integer check (nonveg_count between 0 and 20),
  add constraint family_replies_meal_counts check (
    (veg_count is null and nonveg_count is null)
    or (veg_count is not null and nonveg_count is not null and veg_count + nonveg_count = guest_count));
alter table public.family_replies drop constraint family_replies_pkey;
alter table public.family_replies add primary key (wedding_id, household_id, occasion);

alter table public.family_reply_history
  add column occasion text not null default 'wedding',
  add column veg_count integer,
  add column nonveg_count integer;

-- Split wedding replies that included an engagement function.
with engagement_functions as (
  select wedding_id, id from public.functions where private.function_occasion(function_type, name) = 'engagement'
), split as (
  select r.*, array(select x from unnest(r.function_ids) x where x in (select e.id from engagement_functions e where e.wedding_id = r.wedding_id)) as eng
  from public.family_replies r where r.occasion = 'wedding'
)
insert into public.family_replies (wedding_id, household_id, occasion, attending, guest_count, function_ids, dietary, dietary_notes, message, reply_name, reply_phone, source, recorded_by_user_id, created_at, updated_at)
select wedding_id, household_id, 'engagement', attending, guest_count, eng, dietary, dietary_notes, message, reply_name, reply_phone, source, recorded_by_user_id, created_at, updated_at
from split where cardinality(eng) > 0;

update public.family_replies r set function_ids = array(select x from unnest(r.function_ids) x where not exists (
    select 1 from public.functions f where f.wedding_id = r.wedding_id and f.id = x and private.function_occasion(f.function_type, f.name) = 'engagement'))
where r.occasion = 'wedding' and exists (select 1 from unnest(r.function_ids) x join public.functions f on f.id = x and f.wedding_id = r.wedding_id where private.function_occasion(f.function_type, f.name) = 'engagement');
delete from public.family_replies where occasion = 'wedding' and attending and cardinality(function_ids) = 0;

-- Shared checks and saving for one family's reply to one occasion.
drop function private.save_family_reply(uuid,uuid,integer,boolean,integer,uuid[],text,text,text,text,text,text,uuid);
create function private.save_family_reply(p_wedding_id uuid,p_household_id uuid,p_occasion text,p_max integer,p_attending boolean,p_guest_count integer,p_function_ids uuid[],p_dietary text,p_dietary_notes text,p_veg integer,p_message text,p_name text,p_phone text,p_source text,p_user uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_functions uuid[]:=coalesce(p_function_ids,'{}'); v_count integer:=coalesce(p_guest_count,0); v_now timestamptz:=pg_catalog.clock_timestamp(); v_veg integer; v_nonveg integer;
begin
  if p_occasion not in ('wedding','engagement') then raise exception 'Unknown occasion.' using errcode='22023'; end if;
  if p_attending is null then return jsonb_build_object('status','invalid','field','attending'); end if;
  if not p_attending then v_functions:='{}'; v_count:=0; end if;
  if p_attending and (v_count<1 or v_count>coalesce(p_max,20)) then return jsonb_build_object('status','invalid','field','guestCount'); end if;
  if p_attending and (cardinality(v_functions)<1 or cardinality(v_functions)<>(select count(distinct x) from unnest(v_functions) x)
    or exists(select 1 from unnest(v_functions) x where not exists(select 1 from public.family_function_invites i join public.functions f on f.wedding_id=i.wedding_id and f.id=i.function_id
      where i.wedding_id=p_wedding_id and i.household_id=p_household_id and i.function_id=x and f.archived_at is null and f.status<>'cancelled'
        and private.function_occasion(f.function_type,f.name)=p_occasion))) then
    return jsonb_build_object('status','invalid','field','events');
  end if;
  -- Veg / non-veg counts (the engagement card asks for them): veg between 0 and everyone coming.
  if p_veg is not null then
    if p_attending and (p_veg<0 or p_veg>v_count) then return jsonb_build_object('status','invalid','field','vegCount'); end if;
    v_veg:=case when p_attending then p_veg else 0 end; v_nonveg:=v_count-v_veg;
  end if;
  if coalesce(p_dietary,'none') not in ('none','vegetarian','non-vegetarian','jain','vegan','other') or char_length(coalesce(p_dietary_notes,''))>300 or char_length(coalesce(p_message,''))>1000
    or char_length(coalesce(p_name,''))>120 or char_length(coalesce(p_phone,''))>20 then return jsonb_build_object('status','invalid'); end if;
  insert into public.family_replies(wedding_id,household_id,occasion,attending,guest_count,function_ids,dietary,dietary_notes,veg_count,nonveg_count,message,reply_name,reply_phone,source,recorded_by_user_id,updated_at)
  values(p_wedding_id,p_household_id,p_occasion,p_attending,v_count,v_functions,case when p_attending then coalesce(p_dietary,'none') else 'none' end,case when p_attending then coalesce(p_dietary_notes,'') else '' end,
    v_veg,v_nonveg,coalesce(p_message,''),pg_catalog.btrim(coalesce(p_name,'')),pg_catalog.btrim(coalesce(p_phone,'')),p_source,p_user,v_now)
  on conflict (wedding_id,household_id,occasion) do update set attending=excluded.attending,guest_count=excluded.guest_count,function_ids=excluded.function_ids,dietary=excluded.dietary,dietary_notes=excluded.dietary_notes,
    veg_count=excluded.veg_count,nonveg_count=excluded.nonveg_count,message=excluded.message,reply_name=excluded.reply_name,reply_phone=excluded.reply_phone,source=excluded.source,recorded_by_user_id=excluded.recorded_by_user_id,updated_at=v_now;
  insert into public.family_reply_history(wedding_id,household_id,occasion,attending,guest_count,function_ids,dietary,dietary_notes,veg_count,nonveg_count,message,reply_name,reply_phone,source,recorded_by_user_id)
  select wedding_id,household_id,occasion,attending,guest_count,function_ids,dietary,dietary_notes,veg_count,nonveg_count,message,reply_name,reply_phone,source,recorded_by_user_id
  from public.family_replies where wedding_id=p_wedding_id and household_id=p_household_id and occasion=p_occasion;
  return jsonb_build_object('status','saved');
end $$;
revoke all on function private.save_family_reply(uuid,uuid,text,integer,boolean,integer,uuid[],text,text,integer,text,text,text,text,uuid) from public,anon,authenticated;

-- The wedding link's reply and the planner's "Record their reply" keep their signatures (wedding only).
create or replace function public.submit_family_reply(p_code text,p_attending boolean,p_guest_count integer,p_function_ids uuid[],p_dietary text,p_dietary_notes text,p_message text,p_name text,p_phone text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_household public.guest_households%rowtype;
begin
  if p_code is null or p_code !~ '^[A-Za-z0-9]{12,32}$' then return jsonb_build_object('status','unavailable'); end if;
  select * into v_household from public.guest_households where invite_code=p_code and invite_removed_at is null for update;
  if not found then return jsonb_build_object('status','unavailable'); end if;
  if char_length(pg_catalog.btrim(coalesce(p_name,''))) not between 2 and 120 then return jsonb_build_object('status','invalid','field','fullName'); end if;
  if coalesce(p_phone,'') !~ '^\+?[0-9][0-9 ()-]{6,19}$' then return jsonb_build_object('status','invalid','field','phone'); end if;
  return private.save_family_reply(v_household.wedding_id,v_household.id,'wedding',v_household.invite_max_guests,p_attending,p_guest_count,p_function_ids,p_dietary,p_dietary_notes,null,p_message,p_name,p_phone,'invite_link',null);
end $$;

create or replace function public.record_family_reply(p_wedding_id uuid,p_household_id uuid,p_attending boolean,p_guest_count integer,p_function_ids uuid[],p_dietary text,p_message text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid:=private.require_guest_edit(p_wedding_id);
begin
  perform 1 from public.guest_households where wedding_id=p_wedding_id and id=p_household_id for update;
  if not found then raise exception 'Household not found in this wedding.' using errcode='23503'; end if;
  return private.save_family_reply(p_wedding_id,p_household_id,'wedding',null,p_attending,p_guest_count,p_function_ids,p_dietary,'',null,p_message,'','','planner',v_user);
end $$;

-- The family's engagement functions: what the engagement card shows, and what an acceptance covers.
create function private.family_engagement_functions(p_wedding_id uuid,p_household_id uuid)
returns uuid[] language sql stable security definer set search_path='' as $$
  select coalesce(array_agg(f.id order by f.function_date nulls last,f.start_time nulls last,f.name),'{}') from public.family_function_invites i join public.functions f on f.wedding_id=i.wedding_id and f.id=i.function_id
  where i.wedding_id=p_wedding_id and i.household_id=p_household_id and f.archived_at is null and f.status<>'cancelled' and private.function_occasion(f.function_type,f.name)='engagement';
$$;
revoke all on function private.family_engagement_functions(uuid,uuid) from public,anon,authenticated;

/* The family's engagement reply from their card. Accepting covers every engagement function they're invited to. */
create function public.submit_family_engagement_reply(p_code text,p_attending boolean,p_guest_count integer,p_veg_count integer,p_message text,p_name text,p_phone text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_household public.guest_households%rowtype; v_functions uuid[];
begin
  if p_code is null or p_code !~ '^[A-Za-z0-9]{12,32}$' then return jsonb_build_object('status','unavailable'); end if;
  select * into v_household from public.guest_households where invite_code=p_code and invite_removed_at is null for update;
  if not found then return jsonb_build_object('status','unavailable'); end if;
  v_functions:=private.family_engagement_functions(v_household.wedding_id,v_household.id);
  if cardinality(v_functions)=0 then return jsonb_build_object('status','unavailable'); end if;
  if char_length(pg_catalog.btrim(coalesce(p_name,''))) not between 2 and 120 then return jsonb_build_object('status','invalid','field','fullName'); end if;
  if coalesce(p_phone,'') !~ '^\+?[0-9][0-9 ()-]{6,19}$' then return jsonb_build_object('status','invalid','field','phone'); end if;
  if p_attending and p_veg_count is null then return jsonb_build_object('status','invalid','field','vegCount'); end if;
  return private.save_family_reply(v_household.wedding_id,v_household.id,'engagement',v_household.invite_max_guests,p_attending,p_guest_count,
    case when p_attending then v_functions else '{}' end,'none','',coalesce(p_veg_count,0),p_message,p_name,p_phone,'invite_link',null);
end $$;

/* A planner records an engagement reply they got by phone or in person (or from the old engagement site). */
create function public.record_family_engagement_reply(p_wedding_id uuid,p_household_id uuid,p_attending boolean,p_guest_count integer,p_veg_count integer,p_message text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid:=private.require_guest_edit(p_wedding_id); v_functions uuid[];
begin
  perform 1 from public.guest_households where wedding_id=p_wedding_id and id=p_household_id for update;
  if not found then raise exception 'Household not found in this wedding.' using errcode='23503'; end if;
  v_functions:=private.family_engagement_functions(p_wedding_id,p_household_id);
  if cardinality(v_functions)=0 then return jsonb_build_object('status','invalid','field','events'); end if;
  return private.save_family_reply(p_wedding_id,p_household_id,'engagement',null,p_attending,p_guest_count,case when p_attending then v_functions else '{}' end,'none','',p_veg_count,p_message,'','','planner',v_user);
end $$;

-- What a family's links show. The wedding link: wedding functions and the wedding reply only.
create or replace function public.get_family_invitation(p_code text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_household public.guest_households%rowtype; v_wedding public.weddings%rowtype;
begin
  if p_code is null or p_code !~ '^[A-Za-z0-9]{12,32}$' then return null; end if;
  select * into v_household from public.guest_households where invite_code=p_code and invite_removed_at is null;
  if not found then return null; end if;
  select * into v_wedding from public.weddings where id=v_household.wedding_id;
  return jsonb_build_object(
    'family',v_household.name,
    'max_guests',v_household.invite_max_guests,
    'wedding',jsonb_build_object('date',v_wedding.wedding_date,'timezone',v_wedding.timezone),
    'functions',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'type',f.function_type,'description',f.description,'date',f.function_date,'start_time',f.start_time,'end_time',f.end_time,'venue',f.venue_name,'map_url',f.guest_map_url,'dress_code',f.dress_code) order by f.function_date nulls last,f.start_time nulls last,f.name)
      from public.family_function_invites i join public.functions f on f.wedding_id=i.wedding_id and f.id=i.function_id
      where i.wedding_id=v_household.wedding_id and i.household_id=v_household.id and f.archived_at is null and f.status<>'cancelled' and private.function_occasion(f.function_type,f.name)='wedding'),'[]'::jsonb),
    'reply',(select jsonb_build_object('attending',r.attending,'guest_count',r.guest_count,'function_ids',r.function_ids,'dietary',r.dietary,'dietary_notes',r.dietary_notes,'message',r.message,'name',r.reply_name,'phone',r.reply_phone,'updated_at',r.updated_at)
      from public.family_replies r where r.wedding_id=v_household.wedding_id and r.household_id=v_household.id and r.occasion='wedding'),
    'settings',(select s.published from public.invitation_settings s where s.wedding_id=v_household.wedding_id)
  );
end $$;

/* The engagement card for a family: null when the code is unknown or the family isn't invited to the engagement. */
create function public.get_family_engagement_invitation(p_code text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_household public.guest_households%rowtype; v_wedding public.weddings%rowtype; v_functions jsonb;
begin
  if p_code is null or p_code !~ '^[A-Za-z0-9]{12,32}$' then return null; end if;
  select * into v_household from public.guest_households where invite_code=p_code and invite_removed_at is null;
  if not found then return null; end if;
  select * into v_wedding from public.weddings where id=v_household.wedding_id;
  select jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'type',f.function_type,'description',f.description,'date',f.function_date,'start_time',f.start_time,'end_time',f.end_time,'venue',f.venue_name,'map_url',f.guest_map_url,'dress_code',f.dress_code) order by f.function_date nulls last,f.start_time nulls last,f.name)
    into v_functions
    from public.family_function_invites i join public.functions f on f.wedding_id=i.wedding_id and f.id=i.function_id
    where i.wedding_id=v_household.wedding_id and i.household_id=v_household.id and f.archived_at is null and f.status<>'cancelled' and private.function_occasion(f.function_type,f.name)='engagement';
  if v_functions is null then return null; end if;
  return jsonb_build_object(
    'family',v_household.name,
    'max_guests',v_household.invite_max_guests,
    'wedding',jsonb_build_object('date',v_wedding.wedding_date,'timezone',v_wedding.timezone),
    'functions',v_functions,
    'reply',(select jsonb_build_object('attending',r.attending,'guest_count',r.guest_count,'veg_count',r.veg_count,'nonveg_count',r.nonveg_count,'message',r.message,'updated_at',r.updated_at)
      from public.family_replies r where r.wedding_id=v_household.wedding_id and r.household_id=v_household.id and r.occasion='engagement')
  );
end $$;

revoke all on function public.submit_family_engagement_reply(text,boolean,integer,integer,text,text,text),public.get_family_engagement_invitation(text) from public,authenticated;
grant execute on function public.submit_family_engagement_reply(text,boolean,integer,integer,text,text,text),public.get_family_engagement_invitation(text) to anon;
revoke all on function public.record_family_engagement_reply(uuid,uuid,boolean,integer,integer,text) from public,anon;
grant execute on function public.record_family_engagement_reply(uuid,uuid,boolean,integer,integer,text) to authenticated;

-- Catering: each meal looks at the reply for its function's own occasion, and uses veg / non-veg counts when a reply has them.
create or replace function public.get_catering_family_counts(p_wedding_id uuid,p_service_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_function uuid; v_occasion text;
begin
  if not private.has_module_access(p_wedding_id,'logistics','read') then raise exception 'Logistics read permission required.'; end if;
  select s.function_id,private.function_occasion(f.function_type,f.name) into v_function,v_occasion from public.catering_meal_services s join public.functions f on f.wedding_id=s.wedding_id and f.id=s.function_id where s.wedding_id=p_wedding_id and s.id=p_service_id;
  if not found then raise exception 'Catering service not found.'; end if;
  return (
    with invited as (
      select h.id,h.name from public.family_function_invites i join public.guest_households h on h.wedding_id=i.wedding_id and h.id=i.household_id
      where i.wedding_id=p_wedding_id and i.function_id=v_function and h.invite_removed_at is null
    ), replies as (
      select v.id,v.name,r.attending and v_function=any(r.function_ids) as coming,r.guest_count,r.dietary,r.veg_count,r.nonveg_count
      from invited v join public.family_replies r on r.wedding_id=p_wedding_id and r.household_id=v.id and r.occasion=v_occasion
    )
    select jsonb_build_object(
      'invited_families',(select count(*) from invited)::integer,
      'replied_families',(select count(*) from replies)::integer,
      'coming_people',coalesce((select sum(guest_count) from replies where coming),0)::integer,
      'families',coalesce((select jsonb_agg(jsonb_build_object('name',name,'people',guest_count,'dietary',dietary,'veg',veg_count,'nonveg',nonveg_count) order by name) from replies where coming),'[]'::jsonb)
    )
  );
end $$;

create or replace function public.get_catering_dietary_summary(p_wedding_id uuid,p_service_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_service public.catering_meal_services; v_result jsonb;
begin
  if not private.has_module_access(p_wedding_id,'logistics','read') then raise exception 'Logistics read permission required.'; end if;
  select * into v_service from public.catering_meal_services where wedding_id=p_wedding_id and id=p_service_id;
  if not found then raise exception 'Catering service not found.'; end if;
  -- Aggregates only: each food choice with the number of people coming. No names or notes.
  -- A reply with veg / non-veg counts adds those; otherwise its one food choice covers everyone coming.
  select jsonb_build_object(
    'preferences',coalesce((select jsonb_agg(jsonb_build_object('preference',dietary,'count',n) order by dietary) from (
      select c.dietary,sum(c.n)::integer n from (
        select case when r.veg_count is null then r.dietary else 'vegetarian' end dietary,case when r.veg_count is null then r.guest_count else r.veg_count end n
        from public.family_replies r join public.guest_households h on h.wedding_id=r.wedding_id and h.id=r.household_id
        where r.wedding_id=p_wedding_id and r.attending and v_service.function_id=any(r.function_ids) and h.invite_removed_at is null
        union all
        select 'non-vegetarian',r.nonveg_count from public.family_replies r join public.guest_households h on h.wedding_id=r.wedding_id and h.id=r.household_id
        where r.wedding_id=p_wedding_id and r.attending and v_service.function_id=any(r.function_ids) and h.invite_removed_at is null and r.nonveg_count is not null
      ) c where c.dietary<>'none' and c.n>0 group by c.dietary) s),'[]'::jsonb),
    'assistance_count',(select count(*)::integer from public.family_replies r join public.guest_households h on h.wedding_id=r.wedding_id and h.id=r.household_id
      where r.wedding_id=p_wedding_id and r.attending and v_service.function_id=any(r.function_ids) and h.invite_removed_at is null and btrim(r.dietary_notes)<>'')
  ) into v_result;
  return v_result;
end $$;

-- The old engagement site's replies, for matching to families in the app (guest editors only).
-- Read-only: the old tables aren't changed; matched replies are saved as the family's engagement reply.
create function public.get_old_engagement_replies(p_wedding_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform private.require_guest_edit(p_wedding_id);
  if to_regclass('public.engagement_rsvps') is null then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'name',r.full_name,'phone',r.phone,'attending',r.attending,'guests',r.guest_count,'dietary',r.dietary,'message',coalesce(r.message,''),'updated_at',r.updated_at) order by r.updated_at)
    from public.engagement_rsvps r),'[]'::jsonb);
end $$;
revoke all on function public.get_old_engagement_replies(uuid) from public,anon;
grant execute on function public.get_old_engagement_replies(uuid) to authenticated;

-- The functions list the guest desk reads also says which occasion each function belongs to.
drop function public.get_guest_function_references(uuid);
create function public.get_guest_function_references(p_wedding_id uuid)
returns table (id uuid, name text, function_date date, start_time time, venue_name text, status text, archived_at timestamptz, occasion text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.has_module_access(p_wedding_id, 'guests', 'read') then raise exception 'Guest read permission required.' using errcode = '42501'; end if;
  return query select f.id, f.name, f.function_date, f.start_time, f.venue_name, f.status::text, f.archived_at, private.function_occasion(f.function_type, f.name)
    from public.functions f where f.wedding_id = p_wedding_id order by f.function_date nulls last, f.start_time nulls last, f.name;
end $$;
revoke all on function public.get_guest_function_references(uuid) from public, anon;
grant execute on function public.get_guest_function_references(uuid) to authenticated;
