-- Import families from a spreadsheet (Guests → Import from a sheet).
--
-- Adds:
-- * public.family_imports: a log of each import (who, when, the file's name and SHA-256 fingerprint,
--   how many families were added). The file itself is never stored. Readable by the wedding's
--   guest-list readers; written only by import_families.
-- * public.import_families: adds many families in one transaction, each with its own side, events,
--   guest limit, address, notes and link code. Same checks as create_family_invites_bulk.
--
-- Data impact: additive only. No existing row is changed or deleted.

create table public.family_imports (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings(id) on delete cascade,
  imported_by_user_id uuid not null,
  source_name text not null default '' check (char_length(source_name) <= 255),
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  families_added integer not null check (families_added between 1 and 300),
  created_at timestamptz not null default now(),
  foreign key (wedding_id,imported_by_user_id) references public.wedding_members(wedding_id,user_id) on delete restrict
);
create index family_imports_fingerprint_idx on public.family_imports(wedding_id,fingerprint);

alter table public.family_imports enable row level security;
revoke all on table public.family_imports from anon,authenticated;
grant select on table public.family_imports to authenticated;
create policy family_imports_select on public.family_imports for select to authenticated
  using ((select private.has_module_access(wedding_id,'guests','read')));

/*
 * p_families: [{ "name": text, "phone": text, "max_guests": 1..20 | null, "code": text,
 *   "side": "couple_one"|"couple_two"|"shared"|"unknown", "function_ids": [uuid, ...],
 *   "address": text, "notes": text }]
 * Returns, without writing anything:
 *   { status: "repeat_file", imported_at } when this file was imported before (unless p_allow_repeat);
 *   { status: "invalid", errors: [{ index, code: "exists"|"repeat" }] } when a name is already used.
 * Else { status: "saved", families: [{ index, household_id, code }] }.
 */
create function public.import_families(p_wedding_id uuid,p_families jsonb,p_fingerprint text,p_source_name text,p_allow_repeat boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid:=private.require_guest_edit(p_wedding_id); v_item jsonb; v_index integer:=0; v_errors jsonb:='[]'::jsonb; v_seen text[]:='{}';
  v_key text; v_name text; v_phone text; v_max integer; v_side text; v_functions uuid[]; v_household uuid; v_out jsonb:='[]'::jsonb; v_previous timestamptz;
begin
  if p_families is null or jsonb_typeof(p_families)<>'array' or jsonb_array_length(p_families) not between 1 and 300 then raise exception 'Import between 1 and 300 families at a time.' using errcode='22023'; end if;
  if p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$' or char_length(coalesce(p_source_name,''))>255 then raise exception 'Invalid import.' using errcode='22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('guest-families:'||p_wedding_id::text,0));

  select max(created_at) into v_previous from public.family_imports where wedding_id=p_wedding_id and fingerprint=p_fingerprint;
  if v_previous is not null and not coalesce(p_allow_repeat,false) then return jsonb_build_object('status','repeat_file','imported_at',v_previous); end if;

  for v_item in select value from jsonb_array_elements(p_families) loop
    if jsonb_typeof(v_item)<>'object' or jsonb_typeof(v_item->'name')<>'string' or jsonb_typeof(v_item->'phone')<>'string' or jsonb_typeof(v_item->'code')<>'string'
      or jsonb_typeof(v_item->'max_guests') not in ('number','null') or jsonb_typeof(v_item->'side')<>'string' or jsonb_typeof(v_item->'function_ids')<>'array'
      or jsonb_typeof(v_item->'address')<>'string' or jsonb_typeof(v_item->'notes')<>'string' then raise exception 'Invalid family row.' using errcode='22023'; end if;
    v_name:=pg_catalog.regexp_replace(pg_catalog.btrim(v_item->>'name'),'\s+',' ','g');
    if char_length(v_name) not between 1 and 120 or char_length(v_item->>'phone')>20 or (v_item->>'code') !~ '^[A-Za-z0-9]{12,32}$'
      or char_length(v_item->>'address')>1200 or char_length(v_item->>'notes')>4000 or (v_item->>'side') not in ('couple_one','couple_two','shared','unknown') then raise exception 'Invalid family row.' using errcode='22023'; end if;
    if jsonb_typeof(v_item->'max_guests')='number' and ((v_item->>'max_guests')::numeric not between 1 and 20 or (v_item->>'max_guests')::numeric<>trunc((v_item->>'max_guests')::numeric)) then raise exception 'Invalid family row.' using errcode='22023'; end if;
    if exists(select 1 from jsonb_array_elements(v_item->'function_ids') x where jsonb_typeof(x)<>'string' or (x#>>'{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then raise exception 'Invalid family row.' using errcode='22023'; end if;
    perform private.check_family_functions(p_wedding_id,array(select (x#>>'{}')::uuid from jsonb_array_elements(v_item->'function_ids') x));
    v_key:=private.family_name_key(v_name);
    if v_key=any(v_seen) then v_errors:=v_errors||jsonb_build_object('index',v_index,'code','repeat');
    elsif exists(select 1 from public.guest_households h where h.wedding_id=p_wedding_id and private.family_name_key(h.name)=v_key) then v_errors:=v_errors||jsonb_build_object('index',v_index,'code','exists');
    end if;
    v_seen:=v_seen||v_key; v_index:=v_index+1;
  end loop;
  if (select count(distinct value->>'code') from jsonb_array_elements(p_families))<>jsonb_array_length(p_families) then raise exception 'Invalid family row.' using errcode='22023'; end if;
  if jsonb_array_length(v_errors)>0 then return jsonb_build_object('status','invalid','errors',v_errors); end if;

  v_index:=0;
  for v_item in select value from jsonb_array_elements(p_families) loop
    v_name:=pg_catalog.regexp_replace(pg_catalog.btrim(v_item->>'name'),'\s+',' ','g');
    v_phone:=pg_catalog.btrim(v_item->>'phone');
    v_max:=case when jsonb_typeof(v_item->'max_guests')='number' then (v_item->>'max_guests')::integer end;
    v_side:=v_item->>'side';
    v_functions:=array(select (x#>>'{}')::uuid from jsonb_array_elements(v_item->'function_ids') x);
    insert into public.guest_households(wedding_id,name,contact_name,contact_phone,family_side,address,notes,invite_code,invite_max_guests,created_by_user_id)
    values(p_wedding_id,v_name,v_name,v_phone,v_side,pg_catalog.btrim(v_item->>'address'),pg_catalog.btrim(v_item->>'notes'),v_item->>'code',v_max,v_user) returning id into v_household;
    insert into public.guests(wedding_id,household_id,full_name,phone,family_side,created_by_user_id)
    values(p_wedding_id,v_household,v_name,v_phone,v_side,v_user);
    insert into public.family_function_invites(wedding_id,household_id,function_id,invited_by_user_id)
    select p_wedding_id,v_household,x,v_user from unnest(v_functions) x;
    v_out:=v_out||jsonb_build_object('index',v_index,'household_id',v_household,'code',v_item->>'code');
    v_index:=v_index+1;
  end loop;
  insert into public.family_imports(wedding_id,imported_by_user_id,source_name,fingerprint,families_added)
  values(p_wedding_id,v_user,coalesce(p_source_name,''),p_fingerprint,v_index);
  return jsonb_build_object('status','saved','families',v_out);
end $$;

revoke all on function public.import_families(uuid,jsonb,text,text,boolean) from public,anon;
grant execute on function public.import_families(uuid,jsonb,text,text,boolean) to authenticated;
