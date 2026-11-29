alter table public.engagement_rsvp_settings alter column respond_by drop not null;
update public.engagement_rsvp_settings set respond_by = null where id = 1;;
