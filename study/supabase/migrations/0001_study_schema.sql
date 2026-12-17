-- Existing databases must retain their original migration history.

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

CREATE SCHEMA IF NOT EXISTS public;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

COMMENT ON SCHEMA public IS 'standard public schema';

CREATE FUNCTION public.acknowledge_first_clip_feedback(p_assignment_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'not authenticated'; end if;
  update public.first_clip_feedback_reveals
  set continued_at = coalesce(continued_at, now())
  from public.assignments, public.users
  where first_clip_feedback_reveals.assignment_id = p_assignment_id
    and assignments.id = p_assignment_id
    and assignments.user_id = v_user
    and assignments.status = 'judged'
    and users.id = assignments.user_id
    and users.study_cohort = 'trained'
    and assignments.position between 1 and users.feedback_count
    and exists (
      select 1 from public.judgments
      where judgments.assignment_id = assignments.id
        and judgments.user_id = v_user
    );
  if not found then raise exception 'first-clip feedback unavailable'; end if;
end;
$$;

CREATE FUNCTION public.activate_referral_profile_v1(p_campaign_slug text, p_participant_pseudonym text, p_code text, p_contact_email text) RETURNS TABLE(activation_outcome text, closes_at timestamp with time zone, settlement_ends_at timestamp with time zone, code text, completed_count bigint, referral_rank bigint, needed_to_lead bigint, needed_to_overtake bigint)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_campaign public.referral_campaigns%rowtype;
  v_inserted_id uuid;
  v_outcome text;
begin
  if p_participant_pseudonym !~ '^[0-9a-f]{64}$'
    or p_code !~ '^[a-z]+-[a-z]+-[a-z]+$'
    or p_contact_email is null
    or p_contact_email <> lower(btrim(p_contact_email))
    or length(p_contact_email) > 320 then
    activation_outcome := 'invalid_input';
    return next;
    return;
  end if;

  select campaigns.* into v_campaign
  from public.referral_campaigns campaigns
  where campaigns.slug = p_campaign_slug
  for share;

  if not found then
    activation_outcome := 'campaign_unavailable';
    return next;
    return;
  end if;

  perform 1
  from public.referral_profiles profiles
  where profiles.campaign_id = v_campaign.id
    and profiles.participant_pseudonym = p_participant_pseudonym;

  if found then
    v_outcome := 'existing';
  else
    if clock_timestamp() >= v_campaign.closes_at then
      activation_outcome := 'campaign_closed';
      return next;
      return;
    end if;

    insert into public.referral_profiles (
      campaign_id,
      participant_pseudonym,
      code,
      contact_email
    ) values (
      v_campaign.id,
      p_participant_pseudonym,
      p_code,
      p_contact_email
    )
    on conflict do nothing
    returning id into v_inserted_id;

    if v_inserted_id is not null then
      v_outcome := 'activated';
    else
      perform 1
      from public.referral_profiles profiles
      where profiles.campaign_id = v_campaign.id
        and profiles.participant_pseudonym = p_participant_pseudonym;

      if found then
        v_outcome := 'existing';
      else
        activation_outcome := 'code_collision';
        return next;
        return;
      end if;
    end if;
  end if;

  return query
  select
    v_outcome,
    status.closes_at,
    status.settlement_ends_at,
    status.code,
    status.completed_count,
    status.referral_rank,
    status.needed_to_lead,
    status.needed_to_overtake
  from public.referral_status_v1(
    p_campaign_slug,
    p_participant_pseudonym
  ) status;
end;
$_$;

CREATE FUNCTION public.append_study_interaction(p_event_id uuid, p_assignment_id uuid, p_judgment_id uuid, p_event_name text, p_page_instance_id uuid, p_client_sequence integer, p_occurred_at timestamp with time zone, p_client_elapsed_ms integer, p_video_time_ms integer DEFAULT NULL::integer, p_active_aoi_index integer DEFAULT NULL::integer, p_playback_mode text DEFAULT NULL::text, p_playback_rate numeric DEFAULT NULL::numeric, p_properties jsonb DEFAULT '{}'::jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
  v_assignment public.assignments%rowtype;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;

  select * into v_assignment
  from public.assignments
  where id = p_assignment_id and user_id = v_user;

  if not found then
    raise exception 'assignment not found';
  end if;

  insert into public.study_interactions (
    id,
    user_id,
    assignment_id,
    judgment_id,
    video_id,
    position,
    aided,
    condition,
    aoi_source,
    event_name,
    page_instance_id,
    client_sequence,
    occurred_at,
    client_elapsed_ms,
    video_time_ms,
    active_aoi_index,
    playback_mode,
    playback_rate,
    properties
  ) values (
    p_event_id,
    v_user,
    v_assignment.id,
    p_judgment_id,
    v_assignment.video_id,
    v_assignment.position,
    v_assignment.aided,
    v_assignment.condition,
    v_assignment.aoi_source,
    p_event_name,
    p_page_instance_id,
    p_client_sequence,
    p_occurred_at,
    p_client_elapsed_ms,
    p_video_time_ms,
    p_active_aoi_index,
    p_playback_mode,
    p_playback_rate,
    coalesce(p_properties, '{}'::jsonb)
  )
  on conflict (id) do nothing;
end;
$$;

CREATE FUNCTION public.append_study_interaction_v2(p_event_id uuid, p_serve_id uuid, p_judgment_id uuid, p_event_name text, p_page_instance_id uuid, p_client_sequence integer, p_occurred_at timestamp with time zone, p_client_elapsed_ms integer, p_video_time_ms integer, p_active_aoi_index integer, p_playback_mode text, p_playback_rate numeric, p_properties jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
  v_assignment public.assignments%rowtype;
  v_serve public.assignment_serves%rowtype;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;
  select serves.* into v_serve
  from public.assignment_serves serves
  join public.assignments on assignments.id = serves.assignment_id
  join public.users on users.id = assignments.user_id
  where serves.id = p_serve_id
    and assignments.user_id = v_user
    and users.protocol_key in ('focused_3mode_60_v1', 'focused_3mode_60_v2', 'focused_3mode_60_v3', 'focused_3mode_60_v4');
  if not found then
    raise exception 'mixed serve not found';
  end if;
  select * into v_assignment
  from public.assignments
  where id = v_serve.assignment_id;

  perform set_config('study.mixed_serve_id', p_serve_id::text, true);

  insert into public.study_interactions (
    id, user_id, assignment_id, judgment_id, video_id, position, aided,
    condition, aoi_source, event_name, page_instance_id, client_sequence,
    occurred_at, client_elapsed_ms, video_time_ms, active_aoi_index,
    playback_mode, playback_rate, properties, serve_id
  ) values (
    p_event_id, v_user, v_assignment.id, p_judgment_id, v_assignment.video_id,
    v_assignment.position, v_assignment.aided, v_assignment.condition,
    v_assignment.aoi_source, p_event_name, p_page_instance_id,
    p_client_sequence, p_occurred_at, p_client_elapsed_ms, p_video_time_ms,
    p_active_aoi_index, p_playback_mode, p_playback_rate,
    p_properties, p_serve_id
  ) on conflict (id) do nothing;
end;
$$;

CREATE FUNCTION public.bootstrap_focused_run(p_display_name text, p_order_seed bigint, p_device_class text, p_is_test boolean, p_assignments_setting_1 jsonb, p_assignments_setting_2 jsonb, p_aoi_source text DEFAULT 'annotations_v2'::text, p_study_cohort text DEFAULT 'untrained'::text, p_study_allocation_method text DEFAULT 'pre_flag'::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
  v_study_setting smallint;
  v_assignments jsonb;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;
  if p_aoi_source is null
     or p_aoi_source not in ('annotations_v2', 'annotations_v1', 'model_v1') then
    raise exception 'focused study accepts only annotation or model_v1 AOI sources';
  end if;
  if p_study_cohort is null
     or p_study_cohort not in ('untrained', 'trained') then
    raise exception 'invalid study cohort';
  end if;
  if p_study_allocation_method is null
     or p_study_allocation_method not in ('pre_flag', 'configured', 'fallback') then
    raise exception 'invalid study allocation method';
  end if;

  perform 1
  from public.users
  where id = v_user;

  if found then
    return jsonb_build_object('created', false);
  end if;

  select next_setting into v_study_setting
  from public.study_setting_allocator
  where aoi_source = p_aoi_source
    and is_test = p_is_test
  for update;

  if not found then
    raise exception 'focused study setting allocator is not configured for %',
      p_aoi_source;
  end if;

  perform 1
  from public.users
  where id = v_user;

  if found then
    return jsonb_build_object('created', false);
  end if;

  update public.study_setting_allocator
  set next_setting = 3 - v_study_setting
  where aoi_source = p_aoi_source
    and is_test = p_is_test;

  if v_study_setting = 1 then
    v_assignments := p_assignments_setting_1;
  else
    v_assignments := p_assignments_setting_2;
  end if;

  perform public.bootstrap_run(
    p_display_name => p_display_name,
    p_order_seed => p_order_seed,
    p_device_class => p_device_class,
    p_is_test => p_is_test,
    p_assignments => v_assignments,
    p_aoi_source => p_aoi_source,
    p_study_setting => v_study_setting
  );

  update public.users
  set
    study_cohort = p_study_cohort,
    study_allocation_method = p_study_allocation_method
  where id = v_user;

  if not found then
    raise exception 'focused study user was not created';
  end if;

  return jsonb_build_object('created', true);
end;
$$;

CREATE FUNCTION public.bootstrap_legacy_run_v2(p_display_name text, p_order_seed bigint, p_device_class text, p_is_test boolean, p_assignments_setting_1 jsonb, p_assignments_setting_2 jsonb, p_aoi_source text, p_study_cohort text, p_study_allocation_method text, p_allocation_flag_value text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
  v_result jsonb;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;
  if exists (select 1 from public.users where id = v_user) then
    return jsonb_build_object('created', false);
  end if;
  v_result := public.bootstrap_focused_run(
    p_display_name => p_display_name,
    p_order_seed => p_order_seed,
    p_device_class => p_device_class,
    p_is_test => p_is_test,
    p_assignments_setting_1 => p_assignments_setting_1,
    p_assignments_setting_2 => p_assignments_setting_2,
    p_aoi_source => p_aoi_source,
    p_study_cohort => p_study_cohort,
    p_study_allocation_method => p_study_allocation_method
  );

  if coalesce((v_result ->> 'created')::boolean, false) then
    update public.users
    set
      allocation_flag_key = 'study-aoi-source',
      allocation_flag_value = p_allocation_flag_value,
      feedback_count = case when study_cohort = 'trained' then 12 else 0 end
    where id = v_user;
  end if;
  return v_result;
end;
$$;

CREATE FUNCTION public.bootstrap_legacy_run_v3(p_display_name text, p_order_seed bigint, p_device_class text, p_is_test boolean, p_assignments_setting_1 jsonb, p_assignments_setting_2 jsonb, p_aoi_source text, p_study_cohort text, p_study_allocation_method text, p_allocation_flag_value text, p_hint_presentation text, p_hint_flag_value text, p_hint_allocation_method text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
  v_result jsonb;
begin
  perform public.validate_hint_presentation_allocation_v1(
    p_hint_presentation,
    p_hint_flag_value,
    p_hint_allocation_method
  );

  v_result := public.bootstrap_legacy_run_v2(
    p_display_name => p_display_name,
    p_order_seed => p_order_seed,
    p_device_class => p_device_class,
    p_is_test => p_is_test,
    p_assignments_setting_1 => p_assignments_setting_1,
    p_assignments_setting_2 => p_assignments_setting_2,
    p_aoi_source => p_aoi_source,
    p_study_cohort => p_study_cohort,
    p_study_allocation_method => p_study_allocation_method,
    p_allocation_flag_value => p_allocation_flag_value
  );

  if coalesce((v_result ->> 'created')::boolean, false) then
    update public.users
    set
      hint_presentation = p_hint_presentation,
      hint_flag_key = 'study-hint-presentation',
      hint_flag_value = p_hint_flag_value,
      hint_allocation_method = p_hint_allocation_method
    where id = v_user;
  end if;

  return v_result;
end;
$$;

CREATE FUNCTION public.bootstrap_mixed_run_v1(p_display_name text, p_device_class text, p_is_test boolean, p_protocol_key text DEFAULT 'focused_3mode_60_v1'::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
  v_protocol public.study_protocol_versions%rowtype;
  v_allocator public.study_protocol_allocators%rowtype;
  v_allocation bigint;
  v_setting smallint;
  v_schedule_id smallint;
  v_feedback_cohort constant text := 'trained';
  v_feedback_count constant smallint := 9;
  v_schedule_bank_sha256 text;
  v_protocol_manifest_sha256 text;
  v_model_source_key text;
  v_model_version text;
  v_model_manifest_sha256 text;
  v_requires_annotations boolean := true;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;
  if p_protocol_key not in (
    'focused_3mode_60_v1',
    'focused_3mode_60_v2',
    'focused_3mode_60_v3',
    'focused_3mode_60_v4'
  ) then
    raise exception 'unknown study protocol %', p_protocol_key;
  end if;
  if exists (select 1 from public.users where id = v_user) then
    return jsonb_build_object('created', false);
  end if;

  if p_protocol_key = 'focused_3mode_60_v1' then
    v_schedule_bank_sha256 :=
      'd895ce5c8f41116d59d1057c376ae1d3bc8402eb4b8c508834fe70fd8302a7ff';
    v_protocol_manifest_sha256 :=
      'b58a02119c488fb0b495bf7b01886399f62a5ff194754838e31a180bffab9be0';
    v_model_source_key := 'model_v1';
    v_model_version :=
      'model_v1-2026-07-18_20-17-54_stage2-nested-dev-growth-58bba0d12b50';
    v_model_manifest_sha256 :=
      '90109affdf82b7e9293ca42d6357e9fa676f36b9ba412ad3da40c1da02d0cb5c';
  elsif p_protocol_key = 'focused_3mode_60_v2' then
    v_schedule_bank_sha256 :=
      '519ac77299fccb7e7220909ce6808f16a7c6b8f43e093bf01115f76917bf9f3a';
    v_protocol_manifest_sha256 :=
      '86feae6515866c79ca812a4a5295f0e055e5128ded24890b32ddd3ee266bfdcb';
    v_model_source_key := 'model_v2';
    v_model_version :=
      'model_v2-faster-rcnn-f1-fitted-v2-with-real-65d78ec34f0b';
    v_model_manifest_sha256 :=
      '390dff93841b017091ae52499459739eaa704f7d4d95bbc74f344943c1ad92c1';
  elsif p_protocol_key = 'focused_3mode_60_v3' then
    v_schedule_bank_sha256 :=
      '1087c76bd1f1215a74c4ead209eae80a483206089e63dff6855256d2cdc59e05';
    v_protocol_manifest_sha256 :=
      '5366b6788a74df2a51ac2b2f6756166d10a6d0e1a937e45ebd6e0ad675e44ffb';
    v_model_source_key := 'model_v2';
    v_model_version :=
      'model_v2-faster-rcnn-f1-fitted-v2-with-real-65d78ec34f0b';
    v_model_manifest_sha256 :=
      '390dff93841b017091ae52499459739eaa704f7d4d95bbc74f344943c1ad92c1';
    v_requires_annotations := false;
  else
    v_schedule_bank_sha256 :=
      'de36e2d6f5d86e57f1ee442ab1fd94f7117ec5efd4e5b7274ffbc4661e067d77';
    v_protocol_manifest_sha256 :=
      '674c2203af037d1e7eb3e8b89f757f9c5ddeb16d9a1ed1c3edd573a8abb5da21';
    v_model_source_key := 'model_v3';
    v_model_version :=
      'model_v3-patch-decoder-2026-07-31-fac575678caf';
    v_model_manifest_sha256 :=
      'b3f32ae1ab6290abc210a1970304268a5b6e30c5dc61d4ca2a1769ddfd14fe4e';
    v_requires_annotations := false;
  end if;

  select protocols.* into v_protocol
  from public.study_protocol_versions protocols
  left join public.aoi_source_versions annotations_source
    on annotations_source.id = protocols.annotations_source_version_id
  join public.aoi_source_versions model_source
    on model_source.id = protocols.model_source_version_id
  where protocols.protocol_key = p_protocol_key
    and protocols.schedule_seed = 20260719
    and protocols.schedule_count = 20
    and protocols.schedule_bank_sha256 = v_schedule_bank_sha256
    and protocols.protocol_manifest_sha256 = v_protocol_manifest_sha256
    and (
      (
        v_requires_annotations
        and annotations_source.source_key = 'annotations_v2'
        and annotations_source.dataset_version = 'annotations-20260717-a6ceed442737'
        and annotations_source.manifest_sha256 =
          'ccddf19008fee8cb32e7ddc3a3ba5cefd3899921113e3a048b8beb34fe6fab2d'
      )
      or (
        not v_requires_annotations
        and protocols.annotations_source_version_id is null
      )
    )
    and model_source.source_key = v_model_source_key
    and model_source.dataset_version = v_model_version
    and model_source.manifest_sha256 = v_model_manifest_sha256
  order by protocols.epoch desc
  limit 1;

  if not found then
    raise exception '% source bundle is unavailable', p_protocol_key;
  end if;

  select * into v_allocator
  from public.study_protocol_allocators
  where protocol_version_id = v_protocol.id
    and is_test = p_is_test
  for update;
  if not found then
    raise exception '% allocator is unavailable', p_protocol_key;
  end if;

  if exists (select 1 from public.users where id = v_user) then
    return jsonb_build_object('created', false);
  end if;

  v_allocation := v_allocator.next_allocation;
  v_setting := (v_allocation % 2)::smallint + 1;
  v_schedule_id := ((v_allocation / 2) % 20)::smallint;

  update public.study_protocol_allocators
  set next_allocation = next_allocation + 1
  where protocol_version_id = v_protocol.id
    and is_test = p_is_test;

  insert into public.users (
    id,
    display_name,
    order_seed,
    device_class,
    is_test,
    aoi_source,
    study_setting,
    study_cohort,
    study_allocation_method,
    protocol_key,
    allocation_flag_key,
    allocation_flag_value,
    feedback_count,
    started_at
  ) values (
    v_user,
    p_display_name,
    v_protocol.schedule_seed,
    p_device_class,
    p_is_test,
    null,
    v_setting,
    v_feedback_cohort,
    'configured',
    p_protocol_key,
    'study-aoi-source',
    p_protocol_key,
    v_feedback_count,
    now()
  );

  insert into public.study_runs (
    user_id,
    protocol_version_id,
    setting,
    schedule_id,
    feedback_cohort,
    feedback_count
  ) values (
    v_user,
    v_protocol.id,
    v_setting,
    v_schedule_id,
    v_feedback_cohort,
    v_feedback_count
  );

  insert into public.assignments (
    user_id,
    family_id,
    video_id,
    position,
    aided,
    condition,
    aoi_source,
    study_protocol_entry_id
  )
  select
    v_user,
    entries.family_id,
    assets.video_id,
    entries.position,
    entries.presentation_mode <> 'unaided',
    entries.condition,
    null,
    entries.id
  from public.study_protocol_entries entries
  join public.video_asset_versions assets
    on assets.id = entries.video_asset_version_id
  where entries.protocol_version_id = v_protocol.id
    and entries.setting = v_setting
    and entries.schedule_id = v_schedule_id
  order by entries.position;

  return jsonb_build_object('created', true);
end;
$$;

CREATE FUNCTION public.bootstrap_mixed_run_v2(p_display_name text, p_device_class text, p_is_test boolean, p_hint_presentation text, p_hint_flag_value text, p_hint_allocation_method text, p_protocol_key text DEFAULT 'focused_3mode_60_v1'::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
  v_result jsonb;
begin
  perform public.validate_hint_presentation_allocation_v1(
    p_hint_presentation,
    p_hint_flag_value,
    p_hint_allocation_method
  );

  v_result := public.bootstrap_mixed_run_v1(
    p_display_name => p_display_name,
    p_device_class => p_device_class,
    p_is_test => p_is_test,
    p_protocol_key => p_protocol_key
  );

  if coalesce((v_result ->> 'created')::boolean, false) then
    update public.users
    set
      hint_presentation = p_hint_presentation,
      hint_flag_key = 'study-hint-presentation',
      hint_flag_value = p_hint_flag_value,
      hint_allocation_method = p_hint_allocation_method
    where id = v_user;
  end if;

  return v_result;
end;
$$;

CREATE FUNCTION public.bootstrap_run(p_display_name text, p_order_seed bigint, p_device_class text, p_is_test boolean, p_assignments jsonb, p_aoi_source text DEFAULT 'model_v3_gaze_fusion'::text, p_study_setting smallint DEFAULT NULL::smallint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_user uuid := auth.uid();
  v_count int;
  v_distinct_positions int;
  v_min_position int;
  v_max_position int;
  v_cell record;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;
  if p_aoi_source not in (
    'annotations_v2',
    'annotations_v1',
    'model_v1',
    'model_v3_gaze_fusion'
  ) then
    raise exception 'invalid AOI arm';
  end if;
  if exists (select 1 from public.users where id = v_user) then
    return jsonb_build_object('created', false);
  end if;

  insert into public.users (
    id,
    display_name,
    order_seed,
    device_class,
    is_test,
    aoi_source,
    study_setting,
    started_at
  ) values (
    v_user,
    p_display_name,
    p_order_seed,
    p_device_class,
    p_is_test,
    p_aoi_source,
    p_study_setting,
    now()
  );

  if p_study_setting is null then
    insert into public.assignments (
      user_id,
      family_id,
      video_id,
      position,
      aided,
      aoi_source
    )
    select
      v_user,
      (assignment ->> 'family_id')::uuid,
      (assignment ->> 'video_id')::uuid,
      (assignment ->> 'position')::int,
      (assignment ->> 'aided')::bool,
      p_aoi_source
    from jsonb_array_elements(p_assignments) as assignment;

    select count(*) into v_count
    from public.assignments
    where user_id = v_user;

    if v_count < 4 or v_count % 4 <> 0 then
      raise exception 'legacy assignment count % does not tile into blocks of four',
        v_count;
    end if;

    for v_cell in
      select videos.is_fake, assignments.aided, count(*) as n
      from public.assignments
      join public.videos on videos.id = assignments.video_id
      where assignments.user_id = v_user
      group by videos.is_fake, assignments.aided
    loop
      if v_cell.n <> v_count / 4 then
        raise exception 'legacy truth by aid cell is unbalanced';
      end if;
    end loop;

    for v_cell in
      select
        (assignments.position - 1) / 4 as block,
        count(distinct (videos.is_fake, assignments.aided)) as combos
      from public.assignments
      join public.videos on videos.id = assignments.video_id
      where assignments.user_id = v_user
      group by (assignments.position - 1) / 4
    loop
      if v_cell.combos <> 4 then
        raise exception 'legacy block % is incomplete', v_cell.block;
      end if;
    end loop;

    return jsonb_build_object('created', true, 'study_setting', null);
  end if;

  if p_study_setting not in (1, 2) then
    raise exception 'invalid focused study setting';
  end if;
  if p_aoi_source not in ('annotations_v2', 'annotations_v1', 'model_v1') then
    raise exception 'focused study accepts only annotation or model_v1 cohorts';
  end if;

  insert into public.assignments (
    user_id,
    family_id,
    video_id,
    position,
    aided,
    condition,
    aoi_source
  )
  select
    v_user,
    (assignment ->> 'family_id')::uuid,
    (assignment ->> 'video_id')::uuid,
    (assignment ->> 'position')::int,
    (assignment ->> 'aided')::bool,
    assignment ->> 'condition',
    p_aoi_source
  from jsonb_array_elements(p_assignments) as assignment;

  select
    count(*),
    count(distinct position),
    min(position),
    max(position)
  into
    v_count,
    v_distinct_positions,
    v_min_position,
    v_max_position
  from public.assignments
  where user_id = v_user;

  if v_count <> 60 then
    raise exception 'focused study requires exactly 60 assignments, found %',
      v_count;
  end if;
  if (
    v_distinct_positions <> v_count
    or v_min_position <> 1
    or v_max_position <> v_count
  ) then
    raise exception 'focused assignment positions must be contiguous from 1 to %',
      v_count;
  end if;

  if exists (
    select 1
    from public.assignments
    join public.videos on videos.id = assignments.video_id
    join public.video_families on video_families.id = assignments.family_id
    left join public.study_setting_entries on
      study_setting_entries.setting = p_study_setting
      and study_setting_entries.family_slug = video_families.slug
    where assignments.user_id = v_user
      and (
        videos.family_id <> assignments.family_id
        or videos.variant <> assignments.condition
        or study_setting_entries.family_slug is null
        or study_setting_entries.condition <> assignments.condition
        or (study_setting_entries.position - 1) % 6
          <> (assignments.position - 1) % 6
      )
  ) then
    raise exception 'assignments do not form an ordered subset of focused setting %',
      p_study_setting;
  end if;

  if exists (
    select 1
    from (
      select
        (assignments.position - 1) / 6 as run_block,
        min((study_setting_entries.position - 1) / 6) as source_block,
        count(distinct (study_setting_entries.position - 1) / 6) as source_blocks,
        count(distinct study_setting_entries.position) as source_positions
      from public.assignments
      join public.video_families on
        video_families.id = assignments.family_id
      join public.study_setting_entries on
        study_setting_entries.setting = p_study_setting
        and study_setting_entries.family_slug = video_families.slug
      where assignments.user_id = v_user
      group by (assignments.position - 1) / 6
    ) as block_map
    where block_map.source_blocks <> 1
      or block_map.source_positions <> 6
  ) then
    raise exception 'focused run may not split or combine setting blocks';
  end if;

  if exists (
    with block_map as (
      select
        (assignments.position - 1) / 6 as run_block,
        min((study_setting_entries.position - 1) / 6) as source_block
      from public.assignments
      join public.video_families on
        video_families.id = assignments.family_id
      join public.study_setting_entries on
        study_setting_entries.setting = p_study_setting
        and study_setting_entries.family_slug = video_families.slug
      where assignments.user_id = v_user
      group by (assignments.position - 1) / 6
    ),
    ordered_blocks as (
      select
        run_block,
        source_block,
        lag(source_block) over (order by run_block) as previous_source_block
      from block_map
    )
    select 1
    from ordered_blocks
    where previous_source_block >= source_block
  ) then
    raise exception 'focused source blocks must retain manifest order';
  end if;

  if (
    select count(distinct (assignments.condition, assignments.aided))
    from public.assignments
    where assignments.user_id = v_user
  ) <> 6 then
    raise exception 'focused run must contain all six condition by aid cells';
  end if;

  for v_cell in
    select assignments.condition, assignments.aided, count(*) as n
    from public.assignments
    where assignments.user_id = v_user
    group by assignments.condition, assignments.aided
  loop
    if v_cell.n <> v_count / 6 then
      raise exception 'focused cell (%, aided=%) has %, expected %',
        v_cell.condition, v_cell.aided, v_cell.n, v_count / 6;
    end if;
  end loop;

  for v_cell in
    select
      (assignments.position - 1) / 6 as block,
      count(*) as n,
      count(distinct (assignments.condition, assignments.aided)) as combos
    from public.assignments
    where assignments.user_id = v_user
    group by (assignments.position - 1) / 6
  loop
    if v_cell.n <> 6 or v_cell.combos <> 6 then
      raise exception 'focused block % is not a complete six-cell block',
        v_cell.block;
    end if;
  end loop;

  if exists (
    select 1
    from public.assignments
    where assignments.user_id = v_user
      and assignments.aoi_source is distinct from p_aoi_source
  ) then
    raise exception 'focused assignments must use the bootstrap AOI source';
  end if;

  if exists (
    select 1
    from public.assignments
    where assignments.user_id = v_user
      and not exists (
        select 1
        from public.video_aois
        where video_aois.video_id = assignments.video_id
          and video_aois.source_key = p_aoi_source
      )
  ) then
    raise exception 'focused assignment is missing its AOI-source evidence';
  end if;

  if exists (
    select 1
    from public.assignments
    join public.video_aois on
      video_aois.video_id = assignments.video_id
      and video_aois.source_key = p_aoi_source
    where assignments.user_id = v_user
      and coalesce(video_aois.provenance ->> 'dataset_version', '')
        !~ case
          when p_aoi_source = 'model_v1'
          then '^model_v1-[0-9A-Za-z_.-]+-[0-9a-f]{12}$'
          else '^annotations-[0-9]{8}-[0-9a-f]{12}$'
        end
  ) then
    raise exception 'focused assignment has an invalid ground-truth dataset version';
  end if;

  if (
    select count(distinct video_aois.provenance ->> 'dataset_version')
    from public.assignments
    join public.video_aois on
      video_aois.video_id = assignments.video_id
      and video_aois.source_key = p_aoi_source
    where assignments.user_id = v_user
  ) <> 1 then
    raise exception 'focused assignments mix ground-truth dataset versions';
  end if;

  return jsonb_build_object(
    'created', true,
    'study_setting', p_study_setting
  );
end;
$_$;

CREATE FUNCTION public.confirm_serve_exposure_v1(p_serve_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;
  if not exists (
    select 1
    from public.assignment_serves serves
    join public.assignments on assignments.id = serves.assignment_id
    join public.users on users.id = assignments.user_id
    where serves.id = p_serve_id
      and assignments.user_id = v_user
      and users.protocol_key in ('focused_3mode_60_v1', 'focused_3mode_60_v2', 'focused_3mode_60_v3', 'focused_3mode_60_v4')
  ) then
    raise exception 'mixed serve not found';
  end if;
  insert into public.serve_exposures (serve_id)
  values (p_serve_id)
  on conflict (serve_id) do nothing;
end;
$$;

CREATE FUNCTION public.credit_completed_referral_v1(p_campaign_slug text, p_referrer_code text, p_referred_pseudonym text, p_completed_at timestamp with time zone) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_campaign public.referral_campaigns%rowtype;
  v_referrer public.referral_profiles%rowtype;
  v_inserted_pseudonym text;
begin
  if p_referred_pseudonym !~ '^[0-9a-f]{64}$' then
    return 'invalid_pseudonym';
  end if;

  select campaigns.* into v_campaign
  from public.referral_campaigns campaigns
  where campaigns.slug = p_campaign_slug
  for share;

  if not found then
    return 'campaign_unavailable';
  end if;
  if clock_timestamp() >= v_campaign.settlement_ends_at then
    return 'settlement_closed';
  end if;

  select profiles.* into v_referrer
  from public.referral_profiles profiles
  where profiles.campaign_id = v_campaign.id
    and profiles.code = p_referrer_code
    and profiles.contact_email is not null;

  if not found then
    return 'invalid_code';
  end if;
  if v_referrer.participant_pseudonym = p_referred_pseudonym then
    return 'self_referral';
  end if;
  if p_completed_at < v_referrer.activated_at
    or p_completed_at >= v_campaign.closes_at then
    return 'late_completion';
  end if;

  insert into public.referral_credits (
    campaign_id,
    referrer_profile_id,
    referred_pseudonym,
    completed_at
  ) values (
    v_campaign.id,
    v_referrer.id,
    p_referred_pseudonym,
    p_completed_at
  )
  on conflict (campaign_id, referred_pseudonym) do nothing
  returning referred_pseudonym into v_inserted_pseudonym;

  if v_inserted_pseudonym is null then
    return 'already_credited';
  end if;
  return 'credited';
end;
$_$;

CREATE FUNCTION public.derive_judgment_active_aoi_id() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  if new.active_aoi_index is null then
    new.active_aoi_id := null;
  else
    new.active_aoi_id := (
      new.aois_shown -> new.active_aoi_index ->> 'id'
    )::uuid;
  end if;

  return new;
end;
$$;

CREATE FUNCTION public.enforce_annotation_only_judgment() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if exists (
    select 1
    from public.users
    where users.id = new.user_id
      and users.aoi_source not in ('annotations_v2', 'annotations_v1', 'model_v1')
  ) then
    raise exception 'legacy model-cohort runs are closed';
  end if;

  return new;
end;
$$;

CREATE FUNCTION public.enforce_annotation_only_study_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.study_setting is null then
    raise exception 'new study runs require a focused study setting';
  end if;
  if new.protocol_key in ('focused_3mode_60_v1', 'focused_3mode_60_v2', 'focused_3mode_60_v3', 'focused_3mode_60_v4') then
    if new.aoi_source is not null then
      raise exception 'mixed-protocol users cannot have a participant-wide AOI source';
    end if;
    return new;
  end if;
  if new.protocol_key is not null then
    raise exception 'unknown study protocol';
  end if;
  if new.aoi_source not in ('annotations_v2', 'annotations_v1', 'model_v1') then
    raise exception 'new legacy runs require an annotation or model_v1 cohort';
  end if;
  return new;
end;
$$;

CREATE FUNCTION public.enforce_study_rpc_family() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_protocol_key text;
  v_mixed_serve text;
begin
  select protocol_key into v_protocol_key
  from public.users
  where id = new.user_id;

  if v_protocol_key in ('focused_3mode_60_v1', 'focused_3mode_60_v2', 'focused_3mode_60_v3', 'focused_3mode_60_v4') then
    v_mixed_serve := current_setting('study.mixed_serve_id', true);
    if nullif(v_mixed_serve, '') is null then
      raise exception 'mixed runs require a versioned study RPC';
    end if;
  elsif new.serve_id is not null then
    raise exception 'legacy runs cannot reference assignment serves';
  end if;
  return new;
end;
$$;

CREATE FUNCTION public.get_accuracy_standing(p_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_mine numeric;
  v_peers int;
  v_below int;
begin
  select avg(case when is_correct then 1.0 else 0.0 end)
    into v_mine
    from judgments
   where user_id = p_user_id;

  if v_mine is null then
    return jsonb_build_object('percentile', null, 'peer_count', 0);
  end if;

  with peer_accuracy as (
    select j.user_id,
           avg(case when j.is_correct then 1.0 else 0.0 end) as accuracy
      from judgments j
      join users u on u.id = j.user_id
     where u.is_test = false
       and j.user_id <> p_user_id
     group by j.user_id
    having count(*) >= 10
  )
  select count(*), count(*) filter (where accuracy < v_mine)
    into v_peers, v_below
    from peer_accuracy;

  if v_peers = 0 then
    return jsonb_build_object('percentile', null, 'peer_count', 0);
  end if;

  return jsonb_build_object(
    'percentile', round(v_below::numeric / v_peers, 4),
    'peer_count', v_peers
  );
end;
$$;

CREATE FUNCTION public.get_family_cell_counts() RETURNS TABLE(family_id uuid, is_fake boolean, aided boolean, n bigint)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select v.family_id, v.is_fake, a.aided, count(*) as n
  from public.assignments a
  join public.videos v on v.id = a.video_id
  where a.status = 'judged'
  group by v.family_id, v.is_fake, a.aided;
$$;

CREATE FUNCTION public.get_first_clip_feedback(p_assignment_id uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
  v_feedback text;
begin
  if v_user is null then raise exception 'not authenticated'; end if;
  select case when videos.is_fake then 'fake' else 'real' end
  into v_feedback
  from public.assignments
  join public.users on users.id = assignments.user_id
  join public.judgments on judgments.assignment_id = assignments.id
    and judgments.user_id = v_user
  join public.videos on videos.id = assignments.video_id
  where assignments.id = p_assignment_id
    and assignments.user_id = v_user
    and users.study_cohort = 'trained'
    and assignments.position between 1 and users.feedback_count
    and assignments.status = 'judged';
  if not found then raise exception 'first-clip feedback unavailable'; end if;
  insert into public.first_clip_feedback_reveals (assignment_id)
  values (p_assignment_id) on conflict (assignment_id) do nothing;
  return v_feedback;
end;
$$;

CREATE FUNCTION public.materialize_assignment_serve_v1(p_position integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
  v_assignment public.assignments%rowtype;
  v_run public.study_runs%rowtype;
  v_entry public.study_protocol_entries%rowtype;
  v_asset public.video_asset_versions%rowtype;
  v_evidence public.video_evidence_sets%rowtype;
  v_exhibits jsonb := '[]'::jsonb;
  v_next_urls jsonb := '[]'::jsonb;
  v_payload jsonb;
  v_payload_sha text;
  v_serve_id uuid;
  v_sequence int;
  v_scene_label text;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;

  select assignments.* into v_assignment
  from public.assignments
  join public.users on users.id = assignments.user_id
  where assignments.user_id = v_user
    and assignments.position = p_position
    and users.protocol_key in ('focused_3mode_60_v1', 'focused_3mode_60_v2', 'focused_3mode_60_v3', 'focused_3mode_60_v4')
  for update of assignments;
  if not found then
    raise exception 'mixed assignment not found';
  end if;

  select * into v_run
  from public.study_runs
  where user_id = v_user;
  if not found then
    raise exception 'mixed study run not found';
  end if;

  select * into v_entry
  from public.study_protocol_entries
  where id = v_assignment.study_protocol_entry_id;
  select * into v_asset
  from public.video_asset_versions
  where id = v_entry.video_asset_version_id;
  select scene_label into v_scene_label
  from public.video_families where id = v_assignment.family_id;

  if v_entry.presentation_mode <> 'unaided' then
    select * into v_evidence
    from public.video_evidence_sets
    where id = v_entry.evidence_set_id;
    select coalesce(jsonb_agg(jsonb_build_object(
      'label', 'Exhibit ' || exhibit.ordinality,
      'x', exhibit.value -> 'x',
      'y', exhibit.value -> 'y',
      'w', exhibit.value -> 'w',
      'h', exhibit.value -> 'h',
      't0_ms', exhibit.value -> 't0_ms',
      't1_ms', exhibit.value -> 't1_ms'
    ) order by exhibit.ordinality), '[]'::jsonb)
    into v_exhibits
    from jsonb_array_elements(v_evidence.served_payload)
      with ordinality as exhibit(value, ordinality);
  end if;

  select coalesce(jsonb_agg(assets.storage_path order by assignments.position), '[]'::jsonb)
  into v_next_urls
  from public.assignments
  join public.study_protocol_entries entries
    on entries.id = assignments.study_protocol_entry_id
  join public.video_asset_versions assets
    on assets.id = entries.video_asset_version_id
  where assignments.user_id = v_user
    and assignments.position in (p_position + 1, p_position + 2);

  v_payload := jsonb_build_object(
    'position', v_assignment.position,
    'aided', v_assignment.aided,
    'videoUrl', v_asset.storage_path,
    'durationMs', v_asset.duration_ms,
    'sceneLabel', v_scene_label,
    'familyId', v_assignment.family_id,
    'videoId', v_asset.video_id,
    'aois', v_exhibits,
    'feedbackCount', v_run.feedback_count,
    'nextVideoUrls', v_next_urls
  );
  v_payload_sha := pg_catalog.encode(
    extensions.digest(v_payload::text, 'sha256'::text),
    'hex'
  );

  select coalesce(max(serve_sequence), 0) + 1 into v_sequence
  from public.assignment_serves
  where assignment_id = v_assignment.id;

  insert into public.assignment_serves (
    assignment_id,
    serve_sequence,
    video_asset_version_id,
    evidence_set_id,
    payload_sha256,
    served_payload
  ) values (
    v_assignment.id,
    v_sequence,
    v_entry.video_asset_version_id,
    v_entry.evidence_set_id,
    v_payload_sha,
    v_payload
  ) returning id into v_serve_id;

  update public.assignments
  set status = 'served', served_at = coalesce(served_at, now())
  where id = v_assignment.id and status = 'pending';

  return v_payload || jsonb_build_object(
    'serveId', v_serve_id,
    'assignmentId', v_assignment.id
  );
end;
$$;

CREATE FUNCTION public.persist_hint_open_at_decision_v1(p_judgment_id uuid, p_hint_open_at_decision boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;

  if p_hint_open_at_decision is true and not exists (
    select 1
    from public.judgments
    join public.assignments
      on assignments.id = judgments.assignment_id
    join public.users
      on users.id = judgments.user_id
    where judgments.id = p_judgment_id
      and judgments.user_id = v_user
      and assignments.aided
      and users.hint_presentation in (
        'hint_reveal',
        'timed_reveal_6s',
        'timed_reveal_10s'
      )
  ) then
    raise exception 'open hint card is unavailable for this judgment';
  end if;

  update public.judgments
  set hint_open_at_decision = coalesce(
    judgments.hint_open_at_decision,
    p_hint_open_at_decision
  )
  where id = p_judgment_id
    and user_id = v_user
    and (
      p_hint_open_at_decision is null
      or judgments.hint_open_at_decision is null
      or judgments.hint_open_at_decision = p_hint_open_at_decision
    );
  if not found then
    raise exception 'hint-open state conflicts with an existing judgment';
  end if;
end;
$$;

CREATE FUNCTION public.pin_judgment_aoi_source() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  select assignments.aoi_source into new.aoi_source
  from public.assignments
  where assignments.id = new.assignment_id;

  return new;
end;
$$;

CREATE FUNCTION public.publish_focused_3mode_bundle_v1(p_bundle jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
declare
  v_protocol_key constant text := 'focused_3mode_60_v1';
  v_epoch constant int := 1;
  v_schedule_seed constant bigint := 20260719;
  v_schedule_count constant smallint := 20;
  v_schedule_bank_sha256 constant text :=
    'd895ce5c8f41116d59d1057c376ae1d3bc8402eb4b8c508834fe70fd8302a7ff';
  v_protocol_manifest_sha256 constant text :=
    'b58a02119c488fb0b495bf7b01886399f62a5ff194754838e31a180bffab9be0';
  v_annotations_version constant text := 'annotations-20260717-a6ceed442737';
  v_annotations_manifest_sha256 constant text :=
    'ccddf19008fee8cb32e7ddc3a3ba5cefd3899921113e3a048b8beb34fe6fab2d';
  v_model_version constant text :=
    'model_v1-2026-07-18_20-17-54_stage2-nested-dev-growth-58bba0d12b50';
  v_model_manifest_sha256 constant text :=
    '90109affdf82b7e9293ca42d6357e9fa676f36b9ba412ad3da40c1da02d0cb5c';
  v_model_run constant text :=
    'two_stage_stage2_nested_dev_harmonic_growth/2026-07-18_20-17-54_stage2-nested-dev-growth';
  v_expected_assets constant int := 120;
  v_expected_source_entries constant int := 240;
  v_expected_protocol_entries constant int := 2400;
  v_protocol jsonb := p_bundle -> 'protocol';
  v_annotations jsonb;
  v_model jsonb;
  v_protocol_row public.study_protocol_versions%rowtype;
  v_protocol_id uuid;
  v_annotations_id uuid;
  v_model_id uuid;
  v_count int;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('publish:focused_3mode_60_v1:epoch:1', 0)
  );

  if pg_catalog.jsonb_typeof(p_bundle) <> 'object'
     or (p_bundle ->> 'bundle_version')::int <> 1 then
    raise exception 'focused bundle version is unsupported';
  end if;
  if pg_catalog.jsonb_typeof(p_bundle -> 'sources') <> 'array'
     or pg_catalog.jsonb_array_length(p_bundle -> 'sources') <> 2 then
    raise exception 'focused bundle requires exactly two sources';
  end if;
  if pg_catalog.jsonb_typeof(p_bundle -> 'schedules') <> 'array'
     or pg_catalog.jsonb_array_length(p_bundle -> 'schedules') <> 2400 then
    raise exception 'focused bundle requires exactly 2400 schedule entries';
  end if;
  if v_protocol ->> 'protocol_key' is distinct from v_protocol_key
     or (v_protocol ->> 'epoch')::int is distinct from v_epoch
     or (v_protocol ->> 'schedule_seed')::bigint is distinct from v_schedule_seed
     or (v_protocol ->> 'schedule_count')::smallint is distinct from v_schedule_count
     or v_protocol ->> 'schedule_bank_sha256' is distinct from v_schedule_bank_sha256
     or v_protocol ->> 'protocol_manifest_sha256'
       is distinct from v_protocol_manifest_sha256 then
    raise exception 'focused bundle protocol identity drifted';
  end if;

  select source.value into v_annotations
  from pg_catalog.jsonb_array_elements(p_bundle -> 'sources') as source(value)
  where source.value ->> 'source_key' = 'annotations_v2';
  select source.value into v_model
  from pg_catalog.jsonb_array_elements(p_bundle -> 'sources') as source(value)
  where source.value ->> 'source_key' = 'model_v1';

  if v_annotations is null or v_model is null then
    raise exception 'focused bundle source identities drifted';
  end if;
  if v_annotations ->> 'dataset_version' is distinct from v_annotations_version
     or v_annotations ->> 'manifest_sha256'
       is distinct from v_annotations_manifest_sha256
     or (v_annotations ->> 'clip_count')::int is distinct from v_expected_assets
     or pg_catalog.jsonb_array_length(v_annotations -> 'entries')
       <> v_expected_assets then
    raise exception 'annotations_v2 manifest identity drifted';
  end if;
  if v_model ->> 'dataset_version' is distinct from v_model_version
     or v_model ->> 'manifest_sha256' is distinct from v_model_manifest_sha256
     or v_model ->> 'exact_model_run' is distinct from v_model_run
     or (v_model ->> 'clip_count')::int is distinct from v_expected_assets
     or pg_catalog.jsonb_array_length(v_model -> 'entries') <> v_expected_assets then
    raise exception 'model_v1 manifest identity drifted';
  end if;

  select protocols.* into v_protocol_row
  from public.study_protocol_versions protocols
  where protocols.protocol_key = v_protocol_key
    and protocols.epoch = v_epoch;

  if found then
    select sources.id into v_annotations_id
    from public.aoi_source_versions sources
    where sources.source_key = 'annotations_v2'
      and sources.dataset_version = v_annotations_version
      and sources.manifest_sha256 = v_annotations_manifest_sha256;
    select sources.id into v_model_id
    from public.aoi_source_versions sources
    where sources.source_key = 'model_v1'
      and sources.dataset_version = v_model_version
      and sources.manifest_sha256 = v_model_manifest_sha256
      and sources.model_run_id = v_model_run;

    if v_protocol_row.schedule_seed <> v_schedule_seed
       or v_protocol_row.schedule_count <> v_schedule_count
       or v_protocol_row.schedule_bank_sha256 <> v_schedule_bank_sha256
       or v_protocol_row.protocol_manifest_sha256 <> v_protocol_manifest_sha256
       or v_protocol_row.annotations_source_version_id is distinct from v_annotations_id
       or v_protocol_row.model_source_version_id is distinct from v_model_id then
      raise exception 'existing focused protocol epoch does not match the frozen bundle';
    end if;

    select count(*) into v_count
    from public.study_protocol_entries entries
    where entries.protocol_version_id = v_protocol_row.id;
    if v_count <> v_expected_protocol_entries then
      raise exception 'existing focused protocol has % entries, expected %',
        v_count, v_expected_protocol_entries;
    end if;
    select count(distinct entries.video_asset_version_id) into v_count
    from public.study_protocol_entries entries
    where entries.protocol_version_id = v_protocol_row.id;
    if v_count <> v_expected_assets then
      raise exception 'existing focused protocol has % assets, expected %',
        v_count, v_expected_assets;
    end if;
    select count(*) into v_count
    from public.video_evidence_sets evidence
    where evidence.aoi_source_version_id in (v_annotations_id, v_model_id);
    if v_count <> v_expected_source_entries then
      raise exception 'existing focused protocol has % evidence sets, expected %',
        v_count, v_expected_source_entries;
    end if;
    select count(*) into v_count
    from public.study_protocol_allocators allocators
    where allocators.protocol_version_id = v_protocol_row.id;
    if v_count <> 2 then
      raise exception 'existing focused protocol has % allocators, expected 2', v_count;
    end if;

    return pg_catalog.jsonb_build_object(
      'created', false,
      'protocolVersionId', v_protocol_row.id,
      'assets', v_expected_assets,
      'evidenceSets', v_expected_source_entries,
      'protocolEntries', v_expected_protocol_entries
    );
  end if;

  if exists (
    select 1 from public.study_protocol_versions
    where protocol_key = v_protocol_key
  ) or exists (
    select 1 from public.aoi_source_versions
    where (source_key = 'annotations_v2' and dataset_version = v_annotations_version)
       or (source_key = 'model_v1' and dataset_version = v_model_version)
  ) or exists (
    select 1 from public.video_asset_versions
    where version_key like 'focused_3mode_60_v1/%'
  ) then
    raise exception 'partial focused bundle publication already exists';
  end if;

  with source_entries as (
    select
      source.value ->> 'source_key' as source_key,
      source.value ->> 'dataset_version' as dataset_version,
      entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'sources') as source(value)
    cross join lateral pg_catalog.jsonb_array_elements(
      source.value -> 'entries'
    ) as entry(value)
  )
  select count(*) into v_count from source_entries;
  if v_count <> v_expected_source_entries then
    raise exception 'focused bundle has % source entries, expected %',
      v_count, v_expected_source_entries;
  end if;

  with source_entries as (
    select
      source.value ->> 'source_key' as source_key,
      entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'sources') as source(value)
    cross join lateral pg_catalog.jsonb_array_elements(
      source.value -> 'entries'
    ) as entry(value)
  )
  select count(distinct (source_key, entry ->> 'clip_key'))
  into v_count
  from source_entries;
  if v_count <> v_expected_source_entries then
    raise exception 'focused bundle repeats source clip identities';
  end if;

  with annotation_entries as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(v_annotations -> 'entries') as entry(value)
  ), model_entries as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(v_model -> 'entries') as entry(value)
  )
  select count(*) into v_count
  from annotation_entries annotations
  join model_entries model
    on model.entry ->> 'clip_key' = annotations.entry ->> 'clip_key'
  where model.entry ->> 'family_slug' = annotations.entry ->> 'family_slug'
    and model.entry ->> 'condition' = annotations.entry ->> 'condition'
    and model.entry ->> 'video_path' = annotations.entry ->> 'video_path'
    and model.entry ->> 'video_byte_sha256'
      = annotations.entry ->> 'video_byte_sha256'
    and (model.entry ->> 'video_byte_size')::bigint
      = (annotations.entry ->> 'video_byte_size')::bigint;
  if v_count <> v_expected_assets then
    raise exception 'focused bundle asset manifests disagree';
  end if;

  with source_entries as (
    select
      source.value ->> 'source_key' as source_key,
      source.value ->> 'dataset_version' as dataset_version,
      entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'sources') as source(value)
    cross join lateral pg_catalog.jsonb_array_elements(
      source.value -> 'entries'
    ) as entry(value)
  )
  select count(*) into v_count
  from source_entries inputs
  join public.video_families families
    on families.slug = inputs.entry ->> 'family_slug'
  join public.videos videos
    on videos.family_id = families.id
    and videos.variant = inputs.entry ->> 'condition'
  join public.video_aois legacy
    on legacy.video_id = videos.id
    and legacy.source_key = inputs.source_key
  where inputs.entry ->> 'clip_key'
      = (inputs.entry ->> 'family_slug') || '/' || (inputs.entry ->> 'condition')
    and legacy.aois = inputs.entry -> 'source_payload'
    and legacy.provenance ->> 'dataset_version' = inputs.dataset_version
    and videos.storage_path is not null;
  if v_count <> v_expected_source_entries then
    raise exception 'legacy AOI rows do not match all frozen source entries: %/%',
      v_count, v_expected_source_entries;
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  )
  select count(distinct (
    (entry ->> 'setting')::smallint,
    (entry ->> 'schedule_id')::smallint,
    (entry ->> 'position')::smallint
  )) into v_count
  from schedules;
  if v_count <> v_expected_protocol_entries then
    raise exception 'focused bundle repeats schedule positions';
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  )
  select count(*) into v_count
  from schedules
  where (schedules.entry ->> 'setting')::smallint between 1 and 2
    and (schedules.entry ->> 'schedule_id')::smallint between 0 and 19
    and (schedules.entry ->> 'position')::smallint between 1 and 60
    and schedules.entry ->> 'presentation_mode'
      in ('unaided', 'annotations_v2', 'model_v1');
  if v_count <> v_expected_protocol_entries then
    raise exception 'focused bundle schedule rows are malformed';
  end if;

  if (
    select pg_catalog.encode(extensions.digest(
      'setting,schedule_id,position,family_slug,condition,presentation_mode' || E'\n' ||
      pg_catalog.string_agg(
        (entry ->> 'setting') || ',' || (entry ->> 'schedule_id') || ',' ||
        (entry ->> 'position') || ',' || (entry ->> 'family_slug') || ',' ||
        (entry ->> 'condition') || ',' || (entry ->> 'presentation_mode'),
        E'\n' order by (entry ->> 'setting')::int,
          (entry ->> 'schedule_id')::int, (entry ->> 'position')::int
      ) || E'\n', 'sha256'
    ), 'hex')
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as inputs(entry)
  ) is distinct from v_schedule_bank_sha256 then
    raise exception 'focused bundle schedule checksum drifted';
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  ), valid_schedules as (
    select
      (entry ->> 'setting')::smallint as setting,
      (entry ->> 'schedule_id')::smallint as schedule_id
    from schedules
    group by setting, schedule_id
    having count(*) = 60
      and count(distinct entry ->> 'family_slug') = 60
      and count(distinct (entry ->> 'position')::smallint) = 60
  )
  select count(*) into v_count from valid_schedules;
  if v_count <> 40 then
    raise exception 'focused bundle must contain 40 complete schedules';
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  ), valid_cells as (
    select
      (entry ->> 'setting')::smallint as setting,
      (entry ->> 'schedule_id')::smallint as schedule_id,
      entry ->> 'condition' as condition,
      entry ->> 'presentation_mode' as presentation_mode
    from schedules
    group by setting, schedule_id, condition, presentation_mode
    having count(*) = case when entry ->> 'presentation_mode' = 'unaided' then 6 else 7 end
  )
  select count(*) into v_count from valid_cells;
  if v_count <> 360 then
    raise exception 'focused bundle condition by mode counts drifted';
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
    where (entry.value ->> 'position')::smallint <= 9
  ), valid_feedback_cells as (
    select
      (entry ->> 'setting')::smallint as setting,
      (entry ->> 'schedule_id')::smallint as schedule_id,
      entry ->> 'condition' as condition,
      entry ->> 'presentation_mode' as presentation_mode
    from schedules
    group by setting, schedule_id, condition, presentation_mode
    having count(*) = 1
  )
  select count(*) into v_count from valid_feedback_cells;
  if v_count <> 360 then
    raise exception 'focused bundle feedback cells drifted';
  end if;

  insert into public.video_asset_versions (
    video_id,
    version_key,
    storage_path,
    byte_sha256,
    byte_size,
    duration_ms
  )
  select
    videos.id,
    v_protocol_key || '/' || (entries.entry ->> 'clip_key') || '/'
      || (entries.entry ->> 'video_byte_sha256'),
    videos.storage_path,
    entries.entry ->> 'video_byte_sha256',
    (entries.entry ->> 'video_byte_size')::bigint,
    videos.duration_ms
  from pg_catalog.jsonb_array_elements(v_annotations -> 'entries') as entries(entry)
  join public.video_families families
    on families.slug = entries.entry ->> 'family_slug'
  join public.videos videos
    on videos.family_id = families.id
    and videos.variant = entries.entry ->> 'condition';

  insert into public.aoi_source_versions (
    source_key,
    dataset_version,
    manifest_sha256,
    model_run_id,
    model_git_commit,
    selection_policy
  ) values (
    'annotations_v2',
    v_annotations_version,
    v_annotations_manifest_sha256,
    null,
    null,
    v_annotations ->> 'selection_policy'
  ) returning id into v_annotations_id;

  insert into public.aoi_source_versions (
    source_key,
    dataset_version,
    manifest_sha256,
    model_run_id,
    model_git_commit,
    selection_policy
  ) values (
    'model_v1',
    v_model_version,
    v_model_manifest_sha256,
    v_model_run,
    null,
    v_model ->> 'selection_policy'
  ) returning id into v_model_id;

  with source_entries as (
    select
      source.value ->> 'source_key' as source_key,
      source.value ->> 'dataset_version' as dataset_version,
      entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'sources') as source(value)
    cross join lateral pg_catalog.jsonb_array_elements(
      source.value -> 'entries'
    ) as entry(value)
  )
  insert into public.video_evidence_sets (
    video_asset_version_id,
    aoi_source_version_id,
    source_payload,
    served_payload,
    source_payload_sha256,
    served_payload_sha256,
    raw_region_count,
    served_region_count,
    selected_region_ids,
    dropped_region_ids,
    model_backfill_stratum
  )
  select
    assets.id,
    sources.id,
    entries.entry -> 'source_payload',
    entries.entry -> 'served_payload',
    entries.entry ->> 'source_payload_sha256',
    entries.entry ->> 'served_payload_sha256',
    (entries.entry ->> 'raw_region_count')::int,
    (entries.entry ->> 'served_region_count')::int,
    entries.entry -> 'selected_region_ids',
    entries.entry -> 'dropped_region_ids',
    entries.entry ->> 'model_backfill_stratum'
  from source_entries entries
  join public.aoi_source_versions sources
    on sources.source_key = entries.source_key
    and sources.dataset_version = entries.dataset_version
  join public.video_asset_versions assets
    on assets.version_key = v_protocol_key || '/' || (entries.entry ->> 'clip_key')
      || '/' || (entries.entry ->> 'video_byte_sha256');

  insert into public.study_protocol_versions (
    protocol_key,
    epoch,
    schedule_seed,
    schedule_count,
    schedule_bank_sha256,
    protocol_manifest_sha256,
    annotations_source_version_id,
    model_source_version_id
  ) values (
    v_protocol_key,
    v_epoch,
    v_schedule_seed,
    v_schedule_count,
    v_schedule_bank_sha256,
    v_protocol_manifest_sha256,
    v_annotations_id,
    v_model_id
  ) returning id into v_protocol_id;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  )
  insert into public.study_protocol_entries (
    protocol_version_id,
    setting,
    schedule_id,
    position,
    family_id,
    video_asset_version_id,
    condition,
    presentation_mode,
    evidence_set_id
  )
  select
    v_protocol_id,
    (schedules.entry ->> 'setting')::smallint,
    (schedules.entry ->> 'schedule_id')::smallint,
    (schedules.entry ->> 'position')::smallint,
    families.id,
    assets.id,
    schedules.entry ->> 'condition',
    schedules.entry ->> 'presentation_mode',
    evidence.id
  from schedules
  join public.video_families families
    on families.slug = schedules.entry ->> 'family_slug'
  join public.videos videos
    on videos.family_id = families.id
    and videos.variant = schedules.entry ->> 'condition'
  join public.video_asset_versions assets
    on assets.video_id = videos.id
    and assets.version_key like v_protocol_key || '/%'
  left join public.aoi_source_versions sources
    on sources.source_key = schedules.entry ->> 'presentation_mode'
    and sources.id in (v_annotations_id, v_model_id)
  left join public.video_evidence_sets evidence
    on evidence.video_asset_version_id = assets.id
    and evidence.aoi_source_version_id = sources.id;

  insert into public.study_protocol_allocators (
    protocol_version_id,
    is_test,
    next_allocation
  ) values
    (v_protocol_id, false, 0),
    (v_protocol_id, true, 0);

  select count(*) into v_count
  from public.video_asset_versions assets
  where assets.version_key like v_protocol_key || '/%';
  if v_count <> v_expected_assets then
    raise exception 'published % assets, expected %', v_count, v_expected_assets;
  end if;
  select count(*) into v_count
  from public.video_evidence_sets evidence
  where evidence.aoi_source_version_id in (v_annotations_id, v_model_id);
  if v_count <> v_expected_source_entries then
    raise exception 'published % evidence sets, expected %',
      v_count, v_expected_source_entries;
  end if;
  select count(*) into v_count
  from public.study_protocol_entries entries
  where entries.protocol_version_id = v_protocol_id;
  if v_count <> v_expected_protocol_entries then
    raise exception 'published % protocol entries, expected %',
      v_count, v_expected_protocol_entries;
  end if;

  return pg_catalog.jsonb_build_object(
    'created', true,
    'protocolVersionId', v_protocol_id,
    'assets', v_expected_assets,
    'evidenceSets', v_expected_source_entries,
    'protocolEntries', v_expected_protocol_entries
  );
end;
$$;

COMMENT ON FUNCTION public.publish_focused_3mode_bundle_v1(p_bundle jsonb) IS 'Atomically publishes or verifies the immutable focused three-mode epoch.';

CREATE FUNCTION public.publish_focused_3mode_bundle_v2(p_bundle jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
declare
  v_protocol_key constant text := 'focused_3mode_60_v2';
  v_epoch constant int := 1;
  v_schedule_seed constant bigint := 20260719;
  v_schedule_count constant smallint := 20;
  v_schedule_bank_sha256 constant text :=
    '519ac77299fccb7e7220909ce6808f16a7c6b8f43e093bf01115f76917bf9f3a';
  v_protocol_manifest_sha256 constant text :=
    '86feae6515866c79ca812a4a5295f0e055e5128ded24890b32ddd3ee266bfdcb';
  v_annotations_version constant text := 'annotations-20260717-a6ceed442737';
  v_annotations_manifest_sha256 constant text :=
    'ccddf19008fee8cb32e7ddc3a3ba5cefd3899921113e3a048b8beb34fe6fab2d';
  v_model_version constant text :=
    'model_v2-faster-rcnn-f1-fitted-v2-with-real-65d78ec34f0b';
  v_model_manifest_sha256 constant text :=
    '390dff93841b017091ae52499459739eaa704f7d4d95bbc74f344943c1ad92c1';
  v_model_run constant text :=
    'frame_detector/faster-rcnn-f1-fitted-v2-with-real';
  v_expected_assets constant int := 120;
  v_expected_source_entries constant int := 240;
  v_expected_protocol_entries constant int := 2400;
  v_protocol jsonb := p_bundle -> 'protocol';
  v_annotations jsonb;
  v_model jsonb;
  v_protocol_row public.study_protocol_versions%rowtype;
  v_protocol_id uuid;
  v_annotations_id uuid;
  v_model_id uuid;
  v_count int;
  v_expected_legacy int;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('publish:focused_3mode_60_v2:epoch:1', 0)
  );

  if pg_catalog.jsonb_typeof(p_bundle) <> 'object'
     or (p_bundle ->> 'bundle_version')::int <> 1 then
    raise exception 'focused bundle version is unsupported';
  end if;
  if pg_catalog.jsonb_typeof(p_bundle -> 'sources') <> 'array'
     or pg_catalog.jsonb_array_length(p_bundle -> 'sources') <> 2 then
    raise exception 'focused bundle requires exactly two sources';
  end if;
  if pg_catalog.jsonb_typeof(p_bundle -> 'schedules') <> 'array'
     or pg_catalog.jsonb_array_length(p_bundle -> 'schedules') <> 2400 then
    raise exception 'focused bundle requires exactly 2400 schedule entries';
  end if;
  if v_protocol ->> 'protocol_key' is distinct from v_protocol_key
     or (v_protocol ->> 'epoch')::int is distinct from v_epoch
     or (v_protocol ->> 'schedule_seed')::bigint is distinct from v_schedule_seed
     or (v_protocol ->> 'schedule_count')::smallint is distinct from v_schedule_count
     or v_protocol ->> 'schedule_bank_sha256' is distinct from v_schedule_bank_sha256
     or v_protocol ->> 'protocol_manifest_sha256'
       is distinct from v_protocol_manifest_sha256 then
    raise exception 'focused bundle protocol identity drifted';
  end if;

  select source.value into v_annotations
  from pg_catalog.jsonb_array_elements(p_bundle -> 'sources') as source(value)
  where source.value ->> 'source_key' = 'annotations_v2';
  select source.value into v_model
  from pg_catalog.jsonb_array_elements(p_bundle -> 'sources') as source(value)
  where source.value ->> 'source_key' = 'model_v2';

  if v_annotations is null or v_model is null then
    raise exception 'focused bundle source identities drifted';
  end if;
  if v_annotations ->> 'dataset_version' is distinct from v_annotations_version
     or v_annotations ->> 'manifest_sha256'
       is distinct from v_annotations_manifest_sha256
     or (v_annotations ->> 'clip_count')::int is distinct from v_expected_assets
     or pg_catalog.jsonb_array_length(v_annotations -> 'entries')
       <> v_expected_assets then
    raise exception 'annotations_v2 manifest identity drifted';
  end if;
  if v_model ->> 'dataset_version' is distinct from v_model_version
     or v_model ->> 'manifest_sha256' is distinct from v_model_manifest_sha256
     or v_model ->> 'exact_model_run' is distinct from v_model_run
     or (v_model ->> 'clip_count')::int is distinct from v_expected_assets
     or pg_catalog.jsonb_array_length(v_model -> 'entries') <> v_expected_assets then
    raise exception 'model_v2 manifest identity drifted';
  end if;

  select protocols.* into v_protocol_row
  from public.study_protocol_versions protocols
  where protocols.protocol_key = v_protocol_key
    and protocols.epoch = v_epoch;

  if found then
    select sources.id into v_annotations_id
    from public.aoi_source_versions sources
    where sources.source_key = 'annotations_v2'
      and sources.dataset_version = v_annotations_version
      and sources.manifest_sha256 = v_annotations_manifest_sha256;
    select sources.id into v_model_id
    from public.aoi_source_versions sources
    where sources.source_key = 'model_v2'
      and sources.dataset_version = v_model_version
      and sources.manifest_sha256 = v_model_manifest_sha256
      and sources.model_run_id = v_model_run;

    if v_protocol_row.schedule_seed <> v_schedule_seed
       or v_protocol_row.schedule_count <> v_schedule_count
       or v_protocol_row.schedule_bank_sha256 <> v_schedule_bank_sha256
       or v_protocol_row.protocol_manifest_sha256 <> v_protocol_manifest_sha256
       or v_protocol_row.annotations_source_version_id is distinct from v_annotations_id
       or v_protocol_row.model_source_version_id is distinct from v_model_id then
      raise exception 'existing focused protocol epoch does not match the frozen bundle';
    end if;

    select count(*) into v_count
    from public.study_protocol_entries entries
    where entries.protocol_version_id = v_protocol_row.id;
    if v_count <> v_expected_protocol_entries then
      raise exception 'existing focused protocol has % entries, expected %',
        v_count, v_expected_protocol_entries;
    end if;
    select count(distinct entries.video_asset_version_id) into v_count
    from public.study_protocol_entries entries
    where entries.protocol_version_id = v_protocol_row.id;
    if v_count <> v_expected_assets then
      raise exception 'existing focused protocol has % assets, expected %',
        v_count, v_expected_assets;
    end if;
    select count(*) into v_count
    from public.video_evidence_sets evidence
    join public.video_asset_versions assets
      on assets.id = evidence.video_asset_version_id
    where evidence.aoi_source_version_id in (v_annotations_id, v_model_id)
      and assets.version_key like v_protocol_key || '/%';
    if v_count <> v_expected_source_entries then
      raise exception 'existing focused protocol has % evidence sets, expected %',
        v_count, v_expected_source_entries;
    end if;
    select count(*) into v_count
    from public.study_protocol_allocators allocators
    where allocators.protocol_version_id = v_protocol_row.id;
    if v_count <> 2 then
      raise exception 'existing focused protocol has % allocators, expected 2', v_count;
    end if;

    return pg_catalog.jsonb_build_object(
      'created', false,
      'protocolVersionId', v_protocol_row.id,
      'assets', v_expected_assets,
      'evidenceSets', v_expected_source_entries,
      'protocolEntries', v_expected_protocol_entries
    );
  end if;

  if exists (
    select 1 from public.study_protocol_versions
    where protocol_key = v_protocol_key
  ) or exists (
    select 1 from public.aoi_source_versions
    where source_key = 'model_v2' and dataset_version = v_model_version
  ) or exists (
    select 1 from public.video_asset_versions
    where version_key like 'focused_3mode_60_v2/%'
  ) then
    raise exception 'partial focused bundle publication already exists';
  end if;

  with source_entries as (
    select
      source.value ->> 'source_key' as source_key,
      source.value ->> 'dataset_version' as dataset_version,
      entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'sources') as source(value)
    cross join lateral pg_catalog.jsonb_array_elements(
      source.value -> 'entries'
    ) as entry(value)
  )
  select count(*) into v_count from source_entries;
  if v_count <> v_expected_source_entries then
    raise exception 'focused bundle has % source entries, expected %',
      v_count, v_expected_source_entries;
  end if;

  with source_entries as (
    select
      source.value ->> 'source_key' as source_key,
      entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'sources') as source(value)
    cross join lateral pg_catalog.jsonb_array_elements(
      source.value -> 'entries'
    ) as entry(value)
  )
  select count(distinct (source_key, entry ->> 'clip_key'))
  into v_count
  from source_entries;
  if v_count <> v_expected_source_entries then
    raise exception 'focused bundle repeats source clip identities';
  end if;

  with annotation_entries as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(v_annotations -> 'entries') as entry(value)
  ), model_entries as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(v_model -> 'entries') as entry(value)
  )
  select count(*) into v_count
  from annotation_entries annotations
  join model_entries model
    on model.entry ->> 'clip_key' = annotations.entry ->> 'clip_key'
  where model.entry ->> 'family_slug' = annotations.entry ->> 'family_slug'
    and model.entry ->> 'condition' = annotations.entry ->> 'condition'
    and model.entry ->> 'video_path' = annotations.entry ->> 'video_path'
    and model.entry ->> 'video_byte_sha256'
      = annotations.entry ->> 'video_byte_sha256'
    and (model.entry ->> 'video_byte_size')::bigint
      = (annotations.entry ->> 'video_byte_size')::bigint;
  if v_count <> v_expected_assets then
    raise exception 'focused bundle asset manifests disagree';
  end if;

  with source_entries as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'sources') as source(value)
    cross join lateral pg_catalog.jsonb_array_elements(
      source.value -> 'entries'
    ) as entry(value)
  )
  select count(*) into v_expected_legacy
  from source_entries
  where pg_catalog.jsonb_array_length(entry -> 'source_payload') > 0;

  with source_entries as (
    select
      source.value ->> 'source_key' as source_key,
      source.value ->> 'dataset_version' as dataset_version,
      entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'sources') as source(value)
    cross join lateral pg_catalog.jsonb_array_elements(
      source.value -> 'entries'
    ) as entry(value)
  )
  select count(*) into v_count
  from source_entries inputs
  join public.video_families families
    on families.slug = inputs.entry ->> 'family_slug'
  join public.videos videos
    on videos.family_id = families.id
    and videos.variant = inputs.entry ->> 'condition'
  join public.video_aois legacy
    on legacy.video_id = videos.id
    and legacy.source_key = inputs.source_key
  where inputs.entry ->> 'clip_key'
      = (inputs.entry ->> 'family_slug') || '/' || (inputs.entry ->> 'condition')
    and legacy.aois = inputs.entry -> 'source_payload'
    and legacy.provenance ->> 'dataset_version' = inputs.dataset_version
    and videos.storage_path is not null
    and pg_catalog.jsonb_array_length(inputs.entry -> 'source_payload') > 0;
  if v_count <> v_expected_legacy then
    raise exception 'legacy AOI rows do not match all served source entries: %/%',
      v_count, v_expected_legacy;
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  )
  select count(distinct (
    (entry ->> 'setting')::smallint,
    (entry ->> 'schedule_id')::smallint,
    (entry ->> 'position')::smallint
  )) into v_count
  from schedules;
  if v_count <> v_expected_protocol_entries then
    raise exception 'focused bundle repeats schedule positions';
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  )
  select count(*) into v_count
  from schedules
  where (schedules.entry ->> 'setting')::smallint between 1 and 2
    and (schedules.entry ->> 'schedule_id')::smallint between 0 and 19
    and (schedules.entry ->> 'position')::smallint between 1 and 60
    and schedules.entry ->> 'presentation_mode'
      in ('unaided', 'annotations_v2', 'model_v2');
  if v_count <> v_expected_protocol_entries then
    raise exception 'focused bundle schedule rows are malformed';
  end if;

  if (
    select pg_catalog.encode(extensions.digest(
      'setting,schedule_id,position,family_slug,condition,presentation_mode' || E'\n' ||
      pg_catalog.string_agg(
        (entry ->> 'setting') || ',' || (entry ->> 'schedule_id') || ',' ||
        (entry ->> 'position') || ',' || (entry ->> 'family_slug') || ',' ||
        (entry ->> 'condition') || ',' || (entry ->> 'presentation_mode'),
        E'\n' order by (entry ->> 'setting')::int,
          (entry ->> 'schedule_id')::int, (entry ->> 'position')::int
      ) || E'\n', 'sha256'
    ), 'hex')
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as inputs(entry)
  ) is distinct from v_schedule_bank_sha256 then
    raise exception 'focused bundle schedule checksum drifted';
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  ), valid_schedules as (
    select
      (entry ->> 'setting')::smallint as setting,
      (entry ->> 'schedule_id')::smallint as schedule_id
    from schedules
    group by setting, schedule_id
    having count(*) = 60
      and count(distinct entry ->> 'family_slug') = 60
      and count(distinct (entry ->> 'position')::smallint) = 60
  )
  select count(*) into v_count from valid_schedules;
  if v_count <> 40 then
    raise exception 'focused bundle must contain 40 complete schedules';
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  ), valid_cells as (
    select
      (entry ->> 'setting')::smallint as setting,
      (entry ->> 'schedule_id')::smallint as schedule_id,
      entry ->> 'condition' as condition,
      entry ->> 'presentation_mode' as presentation_mode
    from schedules
    group by setting, schedule_id, condition, presentation_mode
    having count(*) = case when entry ->> 'presentation_mode' = 'unaided' then 6 else 7 end
  )
  select count(*) into v_count from valid_cells;
  if v_count <> 360 then
    raise exception 'focused bundle condition by mode counts drifted';
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
    where (entry.value ->> 'position')::smallint <= 9
  ), valid_feedback_cells as (
    select
      (entry ->> 'setting')::smallint as setting,
      (entry ->> 'schedule_id')::smallint as schedule_id,
      entry ->> 'condition' as condition,
      entry ->> 'presentation_mode' as presentation_mode
    from schedules
    group by setting, schedule_id, condition, presentation_mode
    having count(*) = 1
  )
  select count(*) into v_count from valid_feedback_cells;
  if v_count <> 360 then
    raise exception 'focused bundle feedback cells drifted';
  end if;

  insert into public.video_asset_versions (
    video_id,
    version_key,
    storage_path,
    byte_sha256,
    byte_size,
    duration_ms
  )
  select
    videos.id,
    v_protocol_key || '/' || (entries.entry ->> 'clip_key') || '/'
      || (entries.entry ->> 'video_byte_sha256'),
    videos.storage_path,
    entries.entry ->> 'video_byte_sha256',
    (entries.entry ->> 'video_byte_size')::bigint,
    videos.duration_ms
  from pg_catalog.jsonb_array_elements(v_annotations -> 'entries') as entries(entry)
  join public.video_families families
    on families.slug = entries.entry ->> 'family_slug'
  join public.videos videos
    on videos.family_id = families.id
    and videos.variant = entries.entry ->> 'condition';

  select sources.id into v_annotations_id
  from public.aoi_source_versions sources
  where sources.source_key = 'annotations_v2'
    and sources.dataset_version = v_annotations_version
    and sources.manifest_sha256 = v_annotations_manifest_sha256;
  if v_annotations_id is null then
    insert into public.aoi_source_versions (
      source_key,
      dataset_version,
      manifest_sha256,
      model_run_id,
      model_git_commit,
      selection_policy
    ) values (
      'annotations_v2',
      v_annotations_version,
      v_annotations_manifest_sha256,
      null,
      null,
      v_annotations ->> 'selection_policy'
    ) returning id into v_annotations_id;
  end if;

  insert into public.aoi_source_versions (
    source_key,
    dataset_version,
    manifest_sha256,
    model_run_id,
    model_git_commit,
    selection_policy
  ) values (
    'model_v2',
    v_model_version,
    v_model_manifest_sha256,
    v_model_run,
    null,
    v_model ->> 'selection_policy'
  ) returning id into v_model_id;

  with source_entries as (
    select
      source.value ->> 'source_key' as source_key,
      source.value ->> 'dataset_version' as dataset_version,
      entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'sources') as source(value)
    cross join lateral pg_catalog.jsonb_array_elements(
      source.value -> 'entries'
    ) as entry(value)
  )
  insert into public.video_evidence_sets (
    video_asset_version_id,
    aoi_source_version_id,
    source_payload,
    served_payload,
    source_payload_sha256,
    served_payload_sha256,
    raw_region_count,
    served_region_count,
    selected_region_ids,
    dropped_region_ids,
    model_backfill_stratum
  )
  select
    assets.id,
    sources.id,
    entries.entry -> 'source_payload',
    entries.entry -> 'served_payload',
    entries.entry ->> 'source_payload_sha256',
    entries.entry ->> 'served_payload_sha256',
    (entries.entry ->> 'raw_region_count')::int,
    (entries.entry ->> 'served_region_count')::int,
    entries.entry -> 'selected_region_ids',
    entries.entry -> 'dropped_region_ids',
    entries.entry ->> 'model_backfill_stratum'
  from source_entries entries
  join public.aoi_source_versions sources
    on sources.source_key = entries.source_key
    and sources.dataset_version = entries.dataset_version
  join public.video_asset_versions assets
    on assets.version_key = v_protocol_key || '/' || (entries.entry ->> 'clip_key')
      || '/' || (entries.entry ->> 'video_byte_sha256');

  insert into public.study_protocol_versions (
    protocol_key,
    epoch,
    schedule_seed,
    schedule_count,
    schedule_bank_sha256,
    protocol_manifest_sha256,
    annotations_source_version_id,
    model_source_version_id
  ) values (
    v_protocol_key,
    v_epoch,
    v_schedule_seed,
    v_schedule_count,
    v_schedule_bank_sha256,
    v_protocol_manifest_sha256,
    v_annotations_id,
    v_model_id
  ) returning id into v_protocol_id;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  )
  insert into public.study_protocol_entries (
    protocol_version_id,
    setting,
    schedule_id,
    position,
    family_id,
    video_asset_version_id,
    condition,
    presentation_mode,
    evidence_set_id
  )
  select
    v_protocol_id,
    (schedules.entry ->> 'setting')::smallint,
    (schedules.entry ->> 'schedule_id')::smallint,
    (schedules.entry ->> 'position')::smallint,
    families.id,
    assets.id,
    schedules.entry ->> 'condition',
    schedules.entry ->> 'presentation_mode',
    evidence.id
  from schedules
  join public.video_families families
    on families.slug = schedules.entry ->> 'family_slug'
  join public.videos videos
    on videos.family_id = families.id
    and videos.variant = schedules.entry ->> 'condition'
  join public.video_asset_versions assets
    on assets.video_id = videos.id
    and assets.version_key like v_protocol_key || '/%'
  left join public.aoi_source_versions sources
    on sources.source_key = schedules.entry ->> 'presentation_mode'
    and sources.id in (v_annotations_id, v_model_id)
  left join public.video_evidence_sets evidence
    on evidence.video_asset_version_id = assets.id
    and evidence.aoi_source_version_id = sources.id;

  insert into public.study_protocol_allocators (
    protocol_version_id,
    is_test,
    next_allocation
  ) values
    (v_protocol_id, false, 0),
    (v_protocol_id, true, 0);

  select count(*) into v_count
  from public.video_asset_versions assets
  where assets.version_key like v_protocol_key || '/%';
  if v_count <> v_expected_assets then
    raise exception 'published % assets, expected %', v_count, v_expected_assets;
  end if;
  select count(*) into v_count
  from public.video_evidence_sets evidence
  join public.video_asset_versions assets
    on assets.id = evidence.video_asset_version_id
  where evidence.aoi_source_version_id in (v_annotations_id, v_model_id)
    and assets.version_key like v_protocol_key || '/%';
  if v_count <> v_expected_source_entries then
    raise exception 'published % evidence sets, expected %',
      v_count, v_expected_source_entries;
  end if;
  select count(*) into v_count
  from public.study_protocol_entries entries
  where entries.protocol_version_id = v_protocol_id;
  if v_count <> v_expected_protocol_entries then
    raise exception 'published % protocol entries, expected %',
      v_count, v_expected_protocol_entries;
  end if;

  return pg_catalog.jsonb_build_object(
    'created', true,
    'protocolVersionId', v_protocol_id,
    'assets', v_expected_assets,
    'evidenceSets', v_expected_source_entries,
    'protocolEntries', v_expected_protocol_entries
  );
end;
$$;

COMMENT ON FUNCTION public.publish_focused_3mode_bundle_v2(p_bundle jsonb) IS 'Atomically publishes or verifies the immutable focused three-mode v2 epoch.';

CREATE FUNCTION public.publish_focused_3mode_bundle_v3(p_bundle jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
declare
  v_protocol_key constant text := 'focused_3mode_60_v3';
  v_epoch constant int := 1;
  v_schedule_seed constant bigint := 20260719;
  v_schedule_count constant smallint := 20;
  v_schedule_bank_sha256 constant text :=
    '1087c76bd1f1215a74c4ead209eae80a483206089e63dff6855256d2cdc59e05';
  v_protocol_manifest_sha256 constant text :=
    '5366b6788a74df2a51ac2b2f6756166d10a6d0e1a937e45ebd6e0ad675e44ffb';
  v_model_version constant text :=
    'model_v2-faster-rcnn-f1-fitted-v2-with-real-65d78ec34f0b';
  v_model_manifest_sha256 constant text :=
    '390dff93841b017091ae52499459739eaa704f7d4d95bbc74f344943c1ad92c1';
  v_model_run constant text :=
    'frame_detector/faster-rcnn-f1-fitted-v2-with-real';
  v_expected_assets constant int := 120;
  v_expected_source_entries constant int := 120;
  v_expected_protocol_entries constant int := 2400;
  v_protocol jsonb := p_bundle -> 'protocol';
  v_model jsonb;
  v_protocol_row public.study_protocol_versions%rowtype;
  v_protocol_id uuid;
  v_model_id uuid;
  v_count int;
  v_expected_legacy int;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('publish:focused_3mode_60_v3:epoch:1', 0)
  );

  if pg_catalog.jsonb_typeof(p_bundle) <> 'object'
     or (p_bundle ->> 'bundle_version')::int <> 1 then
    raise exception 'focused bundle version is unsupported';
  end if;
  if pg_catalog.jsonb_typeof(p_bundle -> 'sources') <> 'array'
     or pg_catalog.jsonb_array_length(p_bundle -> 'sources') <> 1 then
    raise exception 'model-only focused bundle requires exactly one source';
  end if;
  if pg_catalog.jsonb_typeof(p_bundle -> 'schedules') <> 'array'
     or pg_catalog.jsonb_array_length(p_bundle -> 'schedules') <> 2400 then
    raise exception 'focused bundle requires exactly 2400 schedule entries';
  end if;
  if v_protocol ->> 'protocol_key' is distinct from v_protocol_key
     or (v_protocol ->> 'epoch')::int is distinct from v_epoch
     or (v_protocol ->> 'schedule_seed')::bigint is distinct from v_schedule_seed
     or (v_protocol ->> 'schedule_count')::smallint is distinct from v_schedule_count
     or v_protocol ->> 'schedule_bank_sha256' is distinct from v_schedule_bank_sha256
     or v_protocol ->> 'protocol_manifest_sha256'
       is distinct from v_protocol_manifest_sha256 then
    raise exception 'focused bundle protocol identity drifted';
  end if;

  select source.value into v_model
  from pg_catalog.jsonb_array_elements(p_bundle -> 'sources') as source(value)
  where source.value ->> 'source_key' = 'model_v2';

  if v_model is null
     or v_model ->> 'dataset_version' is distinct from v_model_version
     or v_model ->> 'manifest_sha256' is distinct from v_model_manifest_sha256
     or v_model ->> 'exact_model_run' is distinct from v_model_run
     or (v_model ->> 'clip_count')::int is distinct from v_expected_assets
     or pg_catalog.jsonb_array_length(v_model -> 'entries') <> v_expected_assets then
    raise exception 'model_v2 manifest identity drifted';
  end if;

  select protocols.* into v_protocol_row
  from public.study_protocol_versions protocols
  where protocols.protocol_key = v_protocol_key
    and protocols.epoch = v_epoch;

  if found then
    select sources.id into v_model_id
    from public.aoi_source_versions sources
    where sources.source_key = 'model_v2'
      and sources.dataset_version = v_model_version
      and sources.manifest_sha256 = v_model_manifest_sha256
      and sources.model_run_id = v_model_run;

    if v_protocol_row.schedule_seed <> v_schedule_seed
       or v_protocol_row.schedule_count <> v_schedule_count
       or v_protocol_row.schedule_bank_sha256 <> v_schedule_bank_sha256
       or v_protocol_row.protocol_manifest_sha256 <> v_protocol_manifest_sha256
       or v_protocol_row.annotations_source_version_id is not null
       or v_protocol_row.model_source_version_id is distinct from v_model_id then
      raise exception 'existing focused protocol epoch does not match the frozen bundle';
    end if;

    select count(*) into v_count
    from public.study_protocol_entries entries
    where entries.protocol_version_id = v_protocol_row.id;
    if v_count <> v_expected_protocol_entries then
      raise exception 'existing focused protocol has % entries, expected %',
        v_count, v_expected_protocol_entries;
    end if;
    select count(distinct entries.video_asset_version_id) into v_count
    from public.study_protocol_entries entries
    where entries.protocol_version_id = v_protocol_row.id;
    if v_count <> v_expected_assets then
      raise exception 'existing focused protocol has % assets, expected %',
        v_count, v_expected_assets;
    end if;
    select count(*) into v_count
    from public.video_evidence_sets evidence
    join public.video_asset_versions assets
      on assets.id = evidence.video_asset_version_id
    where evidence.aoi_source_version_id = v_model_id
      and assets.version_key like v_protocol_key || '/%';
    if v_count <> v_expected_source_entries then
      raise exception 'existing focused protocol has % evidence sets, expected %',
        v_count, v_expected_source_entries;
    end if;
    select count(*) into v_count
    from public.study_protocol_allocators allocators
    where allocators.protocol_version_id = v_protocol_row.id;
    if v_count <> 2 then
      raise exception 'existing focused protocol has % allocators, expected 2', v_count;
    end if;

    return pg_catalog.jsonb_build_object(
      'created', false,
      'protocolVersionId', v_protocol_row.id,
      'assets', v_expected_assets,
      'evidenceSets', v_expected_source_entries,
      'protocolEntries', v_expected_protocol_entries
    );
  end if;

  if exists (
    select 1 from public.study_protocol_versions
    where protocol_key = v_protocol_key
  ) or exists (
    select 1 from public.video_asset_versions
    where version_key like v_protocol_key || '/%'
  ) then
    raise exception 'partial focused bundle publication already exists';
  end if;

  select count(*) into v_count
  from pg_catalog.jsonb_array_elements(v_model -> 'entries') as entries(entry);
  if v_count <> v_expected_source_entries then
    raise exception 'focused bundle has % source entries, expected %',
      v_count, v_expected_source_entries;
  end if;

  select count(distinct entry ->> 'clip_key') into v_count
  from pg_catalog.jsonb_array_elements(v_model -> 'entries') as entries(entry);
  if v_count <> v_expected_source_entries then
    raise exception 'focused bundle repeats source clip identities';
  end if;

  select count(*) into v_expected_legacy
  from pg_catalog.jsonb_array_elements(v_model -> 'entries') as entries(entry)
  where pg_catalog.jsonb_array_length(entry -> 'source_payload') > 0;

  select count(*) into v_count
  from pg_catalog.jsonb_array_elements(v_model -> 'entries') as entries(entry)
  join public.video_families families
    on families.slug = entry ->> 'family_slug'
  join public.videos videos
    on videos.family_id = families.id
    and videos.variant = entry ->> 'condition'
  join public.video_aois legacy
    on legacy.video_id = videos.id
    and legacy.source_key = 'model_v2'
  where entry ->> 'clip_key'
      = (entry ->> 'family_slug') || '/' || (entry ->> 'condition')
    and legacy.aois = entry -> 'source_payload'
    and legacy.provenance ->> 'dataset_version' = v_model_version
    and videos.storage_path is not null
    and pg_catalog.jsonb_array_length(entry -> 'source_payload') > 0;
  if v_count <> v_expected_legacy then
    raise exception 'legacy AOI rows do not match all served source entries: %/%',
      v_count, v_expected_legacy;
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  )
  select count(distinct (
    (entry ->> 'setting')::smallint,
    (entry ->> 'schedule_id')::smallint,
    (entry ->> 'position')::smallint
  )) into v_count
  from schedules;
  if v_count <> v_expected_protocol_entries then
    raise exception 'focused bundle repeats schedule positions';
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  )
  select count(*) into v_count
  from schedules
  where (schedules.entry ->> 'setting')::smallint between 1 and 2
    and (schedules.entry ->> 'schedule_id')::smallint between 0 and 19
    and (schedules.entry ->> 'position')::smallint between 1 and 60
    and schedules.entry ->> 'presentation_mode' in ('unaided', 'model_v2');
  if v_count <> v_expected_protocol_entries then
    raise exception 'focused bundle schedule rows are malformed';
  end if;

  if (
    select pg_catalog.encode(extensions.digest(
      'setting,schedule_id,position,family_slug,condition,presentation_mode' || E'\n' ||
      pg_catalog.string_agg(
        (entry ->> 'setting') || ',' || (entry ->> 'schedule_id') || ',' ||
        (entry ->> 'position') || ',' || (entry ->> 'family_slug') || ',' ||
        (entry ->> 'condition') || ',' || (entry ->> 'presentation_mode'),
        E'\n' order by (entry ->> 'setting')::int,
          (entry ->> 'schedule_id')::int, (entry ->> 'position')::int
      ) || E'\n', 'sha256'
    ), 'hex')
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as inputs(entry)
  ) is distinct from v_schedule_bank_sha256 then
    raise exception 'focused bundle schedule checksum drifted';
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  ), valid_schedules as (
    select
      (entry ->> 'setting')::smallint as setting,
      (entry ->> 'schedule_id')::smallint as schedule_id
    from schedules
    group by setting, schedule_id
    having count(*) = 60
      and count(distinct entry ->> 'family_slug') = 60
      and count(distinct (entry ->> 'position')::smallint) = 60
  )
  select count(*) into v_count from valid_schedules;
  if v_count <> 40 then
    raise exception 'focused bundle must contain 40 complete schedules';
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  ), valid_cells as (
    select
      (entry ->> 'setting')::smallint as setting,
      (entry ->> 'schedule_id')::smallint as schedule_id,
      entry ->> 'condition' as condition,
      entry ->> 'presentation_mode' as presentation_mode
    from schedules
    group by setting, schedule_id, condition, presentation_mode
    having (
      entry ->> 'presentation_mode' = 'unaided' and count(*) = 6
    ) or (
      entry ->> 'presentation_mode' = 'model_v2' and count(*) = 14
    )
  )
  select count(*) into v_count from valid_cells;
  if v_count <> 240 then
    raise exception 'focused bundle condition by mode counts drifted';
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
    where (entry.value ->> 'position')::smallint <= 9
  ), valid_feedback_cells as (
    select
      (entry ->> 'setting')::smallint as setting,
      (entry ->> 'schedule_id')::smallint as schedule_id,
      entry ->> 'condition' as condition,
      entry ->> 'presentation_mode' as presentation_mode
    from schedules
    group by setting, schedule_id, condition, presentation_mode
    having (
      entry ->> 'presentation_mode' = 'unaided' and count(*) = 1
    ) or (
      entry ->> 'presentation_mode' = 'model_v2' and count(*) = 2
    )
  )
  select count(*) into v_count from valid_feedback_cells;
  if v_count <> 240 then
    raise exception 'focused bundle feedback cells drifted';
  end if;

  insert into public.video_asset_versions (
    video_id,
    version_key,
    storage_path,
    byte_sha256,
    byte_size,
    duration_ms
  )
  select
    videos.id,
    v_protocol_key || '/' || (entries.entry ->> 'clip_key') || '/'
      || (entries.entry ->> 'video_byte_sha256'),
    videos.storage_path,
    entries.entry ->> 'video_byte_sha256',
    (entries.entry ->> 'video_byte_size')::bigint,
    videos.duration_ms
  from pg_catalog.jsonb_array_elements(v_model -> 'entries') as entries(entry)
  join public.video_families families
    on families.slug = entries.entry ->> 'family_slug'
  join public.videos videos
    on videos.family_id = families.id
    and videos.variant = entries.entry ->> 'condition';

  select sources.id into v_model_id
  from public.aoi_source_versions sources
  where sources.source_key = 'model_v2'
    and sources.dataset_version = v_model_version
    and sources.manifest_sha256 = v_model_manifest_sha256
    and sources.model_run_id = v_model_run;
  if v_model_id is null then
    if exists (
      select 1 from public.aoi_source_versions sources
      where sources.source_key = 'model_v2'
        and sources.dataset_version = v_model_version
    ) then
      raise exception 'existing model_v2 source identity drifted';
    end if;
    insert into public.aoi_source_versions (
      source_key,
      dataset_version,
      manifest_sha256,
      model_run_id,
      model_git_commit,
      selection_policy
    ) values (
      'model_v2',
      v_model_version,
      v_model_manifest_sha256,
      v_model_run,
      null,
      v_model ->> 'selection_policy'
    ) returning id into v_model_id;
  end if;

  insert into public.video_evidence_sets (
    video_asset_version_id,
    aoi_source_version_id,
    source_payload,
    served_payload,
    source_payload_sha256,
    served_payload_sha256,
    raw_region_count,
    served_region_count,
    selected_region_ids,
    dropped_region_ids,
    model_backfill_stratum
  )
  select
    assets.id,
    v_model_id,
    entries.entry -> 'source_payload',
    entries.entry -> 'served_payload',
    entries.entry ->> 'source_payload_sha256',
    entries.entry ->> 'served_payload_sha256',
    (entries.entry ->> 'raw_region_count')::int,
    (entries.entry ->> 'served_region_count')::int,
    entries.entry -> 'selected_region_ids',
    entries.entry -> 'dropped_region_ids',
    entries.entry ->> 'model_backfill_stratum'
  from pg_catalog.jsonb_array_elements(v_model -> 'entries') as entries(entry)
  join public.video_asset_versions assets
    on assets.version_key = v_protocol_key || '/' || (entries.entry ->> 'clip_key')
      || '/' || (entries.entry ->> 'video_byte_sha256');

  insert into public.study_protocol_versions (
    protocol_key,
    epoch,
    schedule_seed,
    schedule_count,
    schedule_bank_sha256,
    protocol_manifest_sha256,
    annotations_source_version_id,
    model_source_version_id
  ) values (
    v_protocol_key,
    v_epoch,
    v_schedule_seed,
    v_schedule_count,
    v_schedule_bank_sha256,
    v_protocol_manifest_sha256,
    null,
    v_model_id
  ) returning id into v_protocol_id;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  )
  insert into public.study_protocol_entries (
    protocol_version_id,
    setting,
    schedule_id,
    position,
    family_id,
    video_asset_version_id,
    condition,
    presentation_mode,
    evidence_set_id
  )
  select
    v_protocol_id,
    (schedules.entry ->> 'setting')::smallint,
    (schedules.entry ->> 'schedule_id')::smallint,
    (schedules.entry ->> 'position')::smallint,
    families.id,
    assets.id,
    schedules.entry ->> 'condition',
    schedules.entry ->> 'presentation_mode',
    evidence.id
  from schedules
  join public.video_families families
    on families.slug = schedules.entry ->> 'family_slug'
  join public.videos videos
    on videos.family_id = families.id
    and videos.variant = schedules.entry ->> 'condition'
  join public.video_asset_versions assets
    on assets.video_id = videos.id
    and assets.version_key like v_protocol_key || '/%'
  left join public.video_evidence_sets evidence
    on evidence.video_asset_version_id = assets.id
    and evidence.aoi_source_version_id = v_model_id
    and schedules.entry ->> 'presentation_mode' = 'model_v2';

  insert into public.study_protocol_allocators (
    protocol_version_id,
    is_test,
    next_allocation
  ) values
    (v_protocol_id, false, 0),
    (v_protocol_id, true, 0);

  select count(*) into v_count
  from public.video_asset_versions assets
  where assets.version_key like v_protocol_key || '/%';
  if v_count <> v_expected_assets then
    raise exception 'published % assets, expected %', v_count, v_expected_assets;
  end if;
  select count(*) into v_count
  from public.video_evidence_sets evidence
  join public.video_asset_versions assets
    on assets.id = evidence.video_asset_version_id
  where evidence.aoi_source_version_id = v_model_id
    and assets.version_key like v_protocol_key || '/%';
  if v_count <> v_expected_source_entries then
    raise exception 'published % evidence sets, expected %',
      v_count, v_expected_source_entries;
  end if;
  select count(*) into v_count
  from public.study_protocol_entries entries
  where entries.protocol_version_id = v_protocol_id;
  if v_count <> v_expected_protocol_entries then
    raise exception 'published % protocol entries, expected %',
      v_count, v_expected_protocol_entries;
  end if;

  return pg_catalog.jsonb_build_object(
    'created', true,
    'protocolVersionId', v_protocol_id,
    'assets', v_expected_assets,
    'evidenceSets', v_expected_source_entries,
    'protocolEntries', v_expected_protocol_entries
  );
end;
$$;

COMMENT ON FUNCTION public.publish_focused_3mode_bundle_v3(p_bundle jsonb) IS 'Atomically publishes or verifies the immutable model-only focused v3 epoch.';

CREATE FUNCTION public.publish_focused_3mode_bundle_v4(p_bundle jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
declare
  v_protocol_key constant text := 'focused_3mode_60_v4';
  v_epoch constant int := 1;
  v_schedule_seed constant bigint := 20260719;
  v_schedule_count constant smallint := 20;
  v_schedule_bank_sha256 constant text :=
    'de36e2d6f5d86e57f1ee442ab1fd94f7117ec5efd4e5b7274ffbc4661e067d77';
  v_protocol_manifest_sha256 constant text :=
    '674c2203af037d1e7eb3e8b89f757f9c5ddeb16d9a1ed1c3edd573a8abb5da21';
  v_model_version constant text :=
    'model_v3-patch-decoder-2026-07-31-fac575678caf';
  v_model_manifest_sha256 constant text :=
    'b3f32ae1ab6290abc210a1970304268a5b6e30c5dc61d4ca2a1769ddfd14fe4e';
  v_model_run constant text :=
    'external/patch-decoder/2026-07-31';
  v_expected_assets constant int := 120;
  v_expected_source_entries constant int := 120;
  v_expected_protocol_entries constant int := 2400;
  v_protocol jsonb := p_bundle -> 'protocol';
  v_model jsonb;
  v_protocol_row public.study_protocol_versions%rowtype;
  v_protocol_id uuid;
  v_model_id uuid;
  v_count int;
  v_expected_legacy int;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('publish:focused_3mode_60_v4:epoch:1', 0)
  );

  if pg_catalog.jsonb_typeof(p_bundle) <> 'object'
     or (p_bundle ->> 'bundle_version')::int <> 1 then
    raise exception 'focused bundle version is unsupported';
  end if;
  if pg_catalog.jsonb_typeof(p_bundle -> 'sources') <> 'array'
     or pg_catalog.jsonb_array_length(p_bundle -> 'sources') <> 1 then
    raise exception 'model-only focused bundle requires exactly one source';
  end if;
  if pg_catalog.jsonb_typeof(p_bundle -> 'schedules') <> 'array'
     or pg_catalog.jsonb_array_length(p_bundle -> 'schedules') <> 2400 then
    raise exception 'focused bundle requires exactly 2400 schedule entries';
  end if;
  if v_protocol ->> 'protocol_key' is distinct from v_protocol_key
     or (v_protocol ->> 'epoch')::int is distinct from v_epoch
     or (v_protocol ->> 'schedule_seed')::bigint is distinct from v_schedule_seed
     or (v_protocol ->> 'schedule_count')::smallint is distinct from v_schedule_count
     or v_protocol ->> 'schedule_bank_sha256' is distinct from v_schedule_bank_sha256
     or v_protocol ->> 'protocol_manifest_sha256'
       is distinct from v_protocol_manifest_sha256 then
    raise exception 'focused bundle protocol identity drifted';
  end if;

  select source.value into v_model
  from pg_catalog.jsonb_array_elements(p_bundle -> 'sources') as source(value)
  where source.value ->> 'source_key' = 'model_v3';

  if v_model is null
     or v_model ->> 'dataset_version' is distinct from v_model_version
     or v_model ->> 'manifest_sha256' is distinct from v_model_manifest_sha256
     or v_model ->> 'exact_model_run' is distinct from v_model_run
     or (v_model ->> 'clip_count')::int is distinct from v_expected_assets
     or pg_catalog.jsonb_array_length(v_model -> 'entries') <> v_expected_assets then
    raise exception 'model_v3 manifest identity drifted';
  end if;

  select protocols.* into v_protocol_row
  from public.study_protocol_versions protocols
  where protocols.protocol_key = v_protocol_key
    and protocols.epoch = v_epoch;

  if found then
    select sources.id into v_model_id
    from public.aoi_source_versions sources
    where sources.source_key = 'model_v3'
      and sources.dataset_version = v_model_version
      and sources.manifest_sha256 = v_model_manifest_sha256
      and sources.model_run_id = v_model_run;

    if v_protocol_row.schedule_seed <> v_schedule_seed
       or v_protocol_row.schedule_count <> v_schedule_count
       or v_protocol_row.schedule_bank_sha256 <> v_schedule_bank_sha256
       or v_protocol_row.protocol_manifest_sha256 <> v_protocol_manifest_sha256
       or v_protocol_row.annotations_source_version_id is not null
       or v_protocol_row.model_source_version_id is distinct from v_model_id then
      raise exception 'existing focused protocol epoch does not match the frozen bundle';
    end if;

    select count(*) into v_count
    from public.study_protocol_entries entries
    where entries.protocol_version_id = v_protocol_row.id;
    if v_count <> v_expected_protocol_entries then
      raise exception 'existing focused protocol has % entries, expected %',
        v_count, v_expected_protocol_entries;
    end if;
    select count(distinct entries.video_asset_version_id) into v_count
    from public.study_protocol_entries entries
    where entries.protocol_version_id = v_protocol_row.id;
    if v_count <> v_expected_assets then
      raise exception 'existing focused protocol has % assets, expected %',
        v_count, v_expected_assets;
    end if;
    select count(*) into v_count
    from public.video_evidence_sets evidence
    join public.video_asset_versions assets
      on assets.id = evidence.video_asset_version_id
    where evidence.aoi_source_version_id = v_model_id
      and assets.version_key like v_protocol_key || '/%';
    if v_count <> v_expected_source_entries then
      raise exception 'existing focused protocol has % evidence sets, expected %',
        v_count, v_expected_source_entries;
    end if;
    select count(*) into v_count
    from public.study_protocol_allocators allocators
    where allocators.protocol_version_id = v_protocol_row.id;
    if v_count <> 2 then
      raise exception 'existing focused protocol has % allocators, expected 2', v_count;
    end if;

    return pg_catalog.jsonb_build_object(
      'created', false,
      'protocolVersionId', v_protocol_row.id,
      'assets', v_expected_assets,
      'evidenceSets', v_expected_source_entries,
      'protocolEntries', v_expected_protocol_entries
    );
  end if;

  if exists (
    select 1 from public.study_protocol_versions
    where protocol_key = v_protocol_key
  ) or exists (
    select 1 from public.video_asset_versions
    where version_key like v_protocol_key || '/%'
  ) then
    raise exception 'partial focused bundle publication already exists';
  end if;

  select count(*) into v_count
  from pg_catalog.jsonb_array_elements(v_model -> 'entries') as entries(entry);
  if v_count <> v_expected_source_entries then
    raise exception 'focused bundle has % source entries, expected %',
      v_count, v_expected_source_entries;
  end if;

  select count(distinct entry ->> 'clip_key') into v_count
  from pg_catalog.jsonb_array_elements(v_model -> 'entries') as entries(entry);
  if v_count <> v_expected_source_entries then
    raise exception 'focused bundle repeats source clip identities';
  end if;

  select count(*) into v_expected_legacy
  from pg_catalog.jsonb_array_elements(v_model -> 'entries') as entries(entry)
  where pg_catalog.jsonb_array_length(entry -> 'source_payload') > 0;

  select count(*) into v_count
  from pg_catalog.jsonb_array_elements(v_model -> 'entries') as entries(entry)
  join public.video_families families
    on families.slug = entry ->> 'family_slug'
  join public.videos videos
    on videos.family_id = families.id
    and videos.variant = entry ->> 'condition'
  join public.video_aois legacy
    on legacy.video_id = videos.id
    and legacy.source_key = 'model_v3'
  where entry ->> 'clip_key'
      = (entry ->> 'family_slug') || '/' || (entry ->> 'condition')
    and legacy.aois = entry -> 'source_payload'
    and legacy.provenance ->> 'dataset_version' = v_model_version
    and videos.storage_path is not null
    and pg_catalog.jsonb_array_length(entry -> 'source_payload') > 0;
  if v_count <> v_expected_legacy then
    raise exception 'legacy AOI rows do not match all served source entries: %/%',
      v_count, v_expected_legacy;
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  )
  select count(distinct (
    (entry ->> 'setting')::smallint,
    (entry ->> 'schedule_id')::smallint,
    (entry ->> 'position')::smallint
  )) into v_count
  from schedules;
  if v_count <> v_expected_protocol_entries then
    raise exception 'focused bundle repeats schedule positions';
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  )
  select count(*) into v_count
  from schedules
  where (schedules.entry ->> 'setting')::smallint between 1 and 2
    and (schedules.entry ->> 'schedule_id')::smallint between 0 and 19
    and (schedules.entry ->> 'position')::smallint between 1 and 60
    and schedules.entry ->> 'presentation_mode' in ('unaided', 'model_v3');
  if v_count <> v_expected_protocol_entries then
    raise exception 'focused bundle schedule rows are malformed';
  end if;

  if (
    select pg_catalog.encode(extensions.digest(
      'setting,schedule_id,position,family_slug,condition,presentation_mode' || E'\n' ||
      pg_catalog.string_agg(
        (entry ->> 'setting') || ',' || (entry ->> 'schedule_id') || ',' ||
        (entry ->> 'position') || ',' || (entry ->> 'family_slug') || ',' ||
        (entry ->> 'condition') || ',' || (entry ->> 'presentation_mode'),
        E'\n' order by (entry ->> 'setting')::int,
          (entry ->> 'schedule_id')::int, (entry ->> 'position')::int
      ) || E'\n', 'sha256'
    ), 'hex')
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as inputs(entry)
  ) is distinct from v_schedule_bank_sha256 then
    raise exception 'focused bundle schedule checksum drifted';
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  ), valid_schedules as (
    select
      (entry ->> 'setting')::smallint as setting,
      (entry ->> 'schedule_id')::smallint as schedule_id
    from schedules
    group by setting, schedule_id
    having count(*) = 60
      and count(distinct entry ->> 'family_slug') = 60
      and count(distinct (entry ->> 'position')::smallint) = 60
  )
  select count(*) into v_count from valid_schedules;
  if v_count <> 40 then
    raise exception 'focused bundle must contain 40 complete schedules';
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  ), valid_cells as (
    select
      (entry ->> 'setting')::smallint as setting,
      (entry ->> 'schedule_id')::smallint as schedule_id,
      entry ->> 'condition' as condition,
      entry ->> 'presentation_mode' as presentation_mode
    from schedules
    group by setting, schedule_id, condition, presentation_mode
    having (
      entry ->> 'presentation_mode' = 'unaided' and count(*) = 6
    ) or (
      entry ->> 'presentation_mode' = 'model_v3' and count(*) = 14
    )
  )
  select count(*) into v_count from valid_cells;
  if v_count <> 240 then
    raise exception 'focused bundle condition by mode counts drifted';
  end if;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
    where (entry.value ->> 'position')::smallint <= 9
  ), valid_feedback_cells as (
    select
      (entry ->> 'setting')::smallint as setting,
      (entry ->> 'schedule_id')::smallint as schedule_id,
      entry ->> 'condition' as condition,
      entry ->> 'presentation_mode' as presentation_mode
    from schedules
    group by setting, schedule_id, condition, presentation_mode
    having (
      entry ->> 'presentation_mode' = 'unaided' and count(*) = 1
    ) or (
      entry ->> 'presentation_mode' = 'model_v3' and count(*) = 2
    )
  )
  select count(*) into v_count from valid_feedback_cells;
  if v_count <> 240 then
    raise exception 'focused bundle feedback cells drifted';
  end if;

  insert into public.video_asset_versions (
    video_id,
    version_key,
    storage_path,
    byte_sha256,
    byte_size,
    duration_ms
  )
  select
    videos.id,
    v_protocol_key || '/' || (entries.entry ->> 'clip_key') || '/'
      || (entries.entry ->> 'video_byte_sha256'),
    videos.storage_path,
    entries.entry ->> 'video_byte_sha256',
    (entries.entry ->> 'video_byte_size')::bigint,
    videos.duration_ms
  from pg_catalog.jsonb_array_elements(v_model -> 'entries') as entries(entry)
  join public.video_families families
    on families.slug = entries.entry ->> 'family_slug'
  join public.videos videos
    on videos.family_id = families.id
    and videos.variant = entries.entry ->> 'condition';

  select sources.id into v_model_id
  from public.aoi_source_versions sources
  where sources.source_key = 'model_v3'
    and sources.dataset_version = v_model_version
    and sources.manifest_sha256 = v_model_manifest_sha256
    and sources.model_run_id = v_model_run;
  if v_model_id is null then
    if exists (
      select 1 from public.aoi_source_versions sources
      where sources.source_key = 'model_v3'
        and sources.dataset_version = v_model_version
    ) then
      raise exception 'existing model_v3 source identity drifted';
    end if;
    insert into public.aoi_source_versions (
      source_key,
      dataset_version,
      manifest_sha256,
      model_run_id,
      model_git_commit,
      selection_policy
    ) values (
      'model_v3',
      v_model_version,
      v_model_manifest_sha256,
      v_model_run,
      null,
      v_model ->> 'selection_policy'
    ) returning id into v_model_id;
  end if;

  insert into public.video_evidence_sets (
    video_asset_version_id,
    aoi_source_version_id,
    source_payload,
    served_payload,
    source_payload_sha256,
    served_payload_sha256,
    raw_region_count,
    served_region_count,
    selected_region_ids,
    dropped_region_ids,
    model_backfill_stratum
  )
  select
    assets.id,
    v_model_id,
    entries.entry -> 'source_payload',
    entries.entry -> 'served_payload',
    entries.entry ->> 'source_payload_sha256',
    entries.entry ->> 'served_payload_sha256',
    (entries.entry ->> 'raw_region_count')::int,
    (entries.entry ->> 'served_region_count')::int,
    entries.entry -> 'selected_region_ids',
    entries.entry -> 'dropped_region_ids',
    entries.entry ->> 'model_backfill_stratum'
  from pg_catalog.jsonb_array_elements(v_model -> 'entries') as entries(entry)
  join public.video_asset_versions assets
    on assets.version_key = v_protocol_key || '/' || (entries.entry ->> 'clip_key')
      || '/' || (entries.entry ->> 'video_byte_sha256');

  insert into public.study_protocol_versions (
    protocol_key,
    epoch,
    schedule_seed,
    schedule_count,
    schedule_bank_sha256,
    protocol_manifest_sha256,
    annotations_source_version_id,
    model_source_version_id
  ) values (
    v_protocol_key,
    v_epoch,
    v_schedule_seed,
    v_schedule_count,
    v_schedule_bank_sha256,
    v_protocol_manifest_sha256,
    null,
    v_model_id
  ) returning id into v_protocol_id;

  with schedules as (
    select entry.value as entry
    from pg_catalog.jsonb_array_elements(p_bundle -> 'schedules') as entry(value)
  )
  insert into public.study_protocol_entries (
    protocol_version_id,
    setting,
    schedule_id,
    position,
    family_id,
    video_asset_version_id,
    condition,
    presentation_mode,
    evidence_set_id
  )
  select
    v_protocol_id,
    (schedules.entry ->> 'setting')::smallint,
    (schedules.entry ->> 'schedule_id')::smallint,
    (schedules.entry ->> 'position')::smallint,
    families.id,
    assets.id,
    schedules.entry ->> 'condition',
    schedules.entry ->> 'presentation_mode',
    evidence.id
  from schedules
  join public.video_families families
    on families.slug = schedules.entry ->> 'family_slug'
  join public.videos videos
    on videos.family_id = families.id
    and videos.variant = schedules.entry ->> 'condition'
  join public.video_asset_versions assets
    on assets.video_id = videos.id
    and assets.version_key like v_protocol_key || '/%'
  left join public.video_evidence_sets evidence
    on evidence.video_asset_version_id = assets.id
    and evidence.aoi_source_version_id = v_model_id
    and schedules.entry ->> 'presentation_mode' = 'model_v3';

  insert into public.study_protocol_allocators (
    protocol_version_id,
    is_test,
    next_allocation
  ) values
    (v_protocol_id, false, 0),
    (v_protocol_id, true, 0);

  select count(*) into v_count
  from public.video_asset_versions assets
  where assets.version_key like v_protocol_key || '/%';
  if v_count <> v_expected_assets then
    raise exception 'published % assets, expected %', v_count, v_expected_assets;
  end if;
  select count(*) into v_count
  from public.video_evidence_sets evidence
  join public.video_asset_versions assets
    on assets.id = evidence.video_asset_version_id
  where evidence.aoi_source_version_id = v_model_id
    and assets.version_key like v_protocol_key || '/%';
  if v_count <> v_expected_source_entries then
    raise exception 'published % evidence sets, expected %',
      v_count, v_expected_source_entries;
  end if;
  select count(*) into v_count
  from public.study_protocol_entries entries
  where entries.protocol_version_id = v_protocol_id;
  if v_count <> v_expected_protocol_entries then
    raise exception 'published % protocol entries, expected %',
      v_count, v_expected_protocol_entries;
  end if;

  return pg_catalog.jsonb_build_object(
    'created', true,
    'protocolVersionId', v_protocol_id,
    'assets', v_expected_assets,
    'evidenceSets', v_expected_source_entries,
    'protocolEntries', v_expected_protocol_entries
  );
end;
$$;

COMMENT ON FUNCTION public.publish_focused_3mode_bundle_v4(p_bundle jsonb) IS 'Atomically publishes or verifies the immutable model-only focused v4 epoch.';

CREATE FUNCTION public.referral_status_v1(p_campaign_slug text, p_participant_pseudonym text) RETURNS TABLE(closes_at timestamp with time zone, settlement_ends_at timestamp with time zone, code text, completed_count bigint, referral_rank bigint, needed_to_lead bigint, needed_to_overtake bigint)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with campaign as (
    select campaigns.*
    from public.referral_campaigns campaigns
    where campaigns.slug = p_campaign_slug
  ),
  profile_counts as (
    select
      profiles.id,
      profiles.participant_pseudonym,
      profiles.code,
      profiles.activated_at,
      count(credits.referred_pseudonym)::bigint as completed_count,
      max(credits.completed_at) as reached_count_at
    from public.referral_profiles profiles
    join campaign on campaign.id = profiles.campaign_id
    left join public.referral_credits credits
      on credits.campaign_id = profiles.campaign_id
      and credits.referrer_profile_id = profiles.id
    group by
      profiles.id,
      profiles.participant_pseudonym,
      profiles.code,
      profiles.activated_at
  ),
  ranked as (
    select
      profile_counts.id,
      rank() over (
        order by
          profile_counts.completed_count desc,
          profile_counts.reached_count_at asc,
          profile_counts.activated_at asc
      )::bigint as referral_rank
    from profile_counts
    where profile_counts.completed_count > 0
  ),
  own as (
    select profile_counts.*
    from profile_counts
    where profile_counts.participant_pseudonym = p_participant_pseudonym
  ),
  leader as (
    select coalesce(max(completed_count), 0)::bigint as completed_count
    from profile_counts
  ),
  closest_competitor as (
    select max(profile_counts.completed_count)::bigint as completed_count
    from profile_counts
    join own on true
    where profile_counts.id <> own.id
      and profile_counts.completed_count > 0
  )
  select
    campaign.closes_at,
    campaign.settlement_ends_at,
    own.code,
    coalesce(own.completed_count, 0)::bigint,
    ranked.referral_rank,
    case
      when own.id is null or ranked.referral_rank = 1 then 0
      else leader.completed_count - own.completed_count + 1
    end::bigint,
    case
      when ranked.referral_rank is distinct from 1
        or closest_competitor.completed_count is null then null
      else own.completed_count - closest_competitor.completed_count + 1
    end::bigint
  from campaign
  cross join leader
  cross join closest_competitor
  left join own on true
  left join ranked on ranked.id = own.id;
$$;

CREATE FUNCTION public.reject_immutable_study_write() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  raise exception '% rows are immutable', tg_table_name;
end;
$$;

CREATE FUNCTION public.require_focused_assignment_condition() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.condition is null and exists (
    select 1
    from public.users
    where users.id = new.user_id
      and users.study_setting is not null
  ) then
    raise exception 'focused assignments require a condition';
  end if;

  return new;
end;
$$;

CREATE FUNCTION public.submit_judgment(p_judgment_id uuid, p_assignment_id uuid, p_verdict text, p_response_time_ms integer, p_watch_time_ms integer DEFAULT NULL::integer, p_replays integer DEFAULT 0, p_aoi_opens integer DEFAULT 0, p_client_submitted_at timestamp with time zone DEFAULT now(), p_viewport_w integer DEFAULT NULL::integer, p_viewport_h integer DEFAULT NULL::integer, p_is_mobile boolean DEFAULT NULL::boolean, p_aois_shown jsonb DEFAULT '[]'::jsonb, p_aoi_source text DEFAULT NULL::text, p_evidence_loops integer DEFAULT 0, p_focus_count integer DEFAULT 0, p_focused_time_ms integer DEFAULT 0, p_active_aoi_index integer DEFAULT NULL::integer, p_last_opened_aoi_index integer DEFAULT NULL::integer, p_aoi_open_counts jsonb DEFAULT '[]'::jsonb, p_aoi_dwell_ms jsonb DEFAULT '[]'::jsonb, p_aoi_loop_counts jsonb DEFAULT '[]'::jsonb, p_decision_video_time_ms integer DEFAULT NULL::integer, p_decision_playback_rate numeric DEFAULT NULL::numeric, p_decision_playback_mode text DEFAULT NULL::text, p_decision_input text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
  v_assignment public.assignments%rowtype;
  v_is_fake bool;
  v_inserted bool := false;
  v_rank_before bigint;
  v_rank_after bigint;
  v_passed text;
  v_judged int;
  v_total int;
  v_correct int;
  v_xp int;
  v_level int;
  v_next_route text;
  v_next_name text;
  v_gap_xp int;
  v_aoi_count int;
  v_open_total int;
  v_loop_total int;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;
  if p_verdict not in ('real', 'fake') then
    raise exception 'invalid verdict';
  end if;
  if p_decision_input is not null then
    if p_decision_playback_mode not in ('full_clip', 'exhibit') then
      raise exception 'invalid decision playback mode';
    end if;
    if p_decision_input not in ('button', 'keyboard', 'swipe') then
      raise exception 'invalid decision input';
    end if;
    if p_decision_video_time_ms is null or p_decision_video_time_ms < 0 then
      raise exception 'invalid decision video time';
    end if;
    if p_decision_playback_rate is null
       or p_decision_playback_rate <= 0
       or p_decision_playback_rate > 4 then
      raise exception 'invalid decision playback rate';
    end if;
    if jsonb_typeof(coalesce(p_aois_shown, '[]'::jsonb)) <> 'array'
       or jsonb_typeof(coalesce(p_aoi_open_counts, '[]'::jsonb)) <> 'array'
       or jsonb_typeof(coalesce(p_aoi_dwell_ms, '[]'::jsonb)) <> 'array'
       or jsonb_typeof(coalesce(p_aoi_loop_counts, '[]'::jsonb)) <> 'array' then
      raise exception 'AOI telemetry must use JSON arrays';
    end if;

    v_aoi_count := jsonb_array_length(coalesce(p_aois_shown, '[]'::jsonb));
    if jsonb_array_length(coalesce(p_aoi_open_counts, '[]'::jsonb)) <> v_aoi_count
       or jsonb_array_length(coalesce(p_aoi_dwell_ms, '[]'::jsonb)) <> v_aoi_count
       or jsonb_array_length(coalesce(p_aoi_loop_counts, '[]'::jsonb)) <> v_aoi_count then
      raise exception 'AOI telemetry length does not match the served exhibits';
    end if;
    if p_active_aoi_index is not null
       and (p_active_aoi_index < 0 or p_active_aoi_index >= v_aoi_count) then
      raise exception 'active AOI index is outside the served exhibits';
    end if;
    if p_last_opened_aoi_index is not null
       and (p_last_opened_aoi_index < 0 or p_last_opened_aoi_index >= v_aoi_count) then
      raise exception 'last-opened AOI index is outside the served exhibits';
    end if;
    if (p_decision_playback_mode = 'exhibit') <> (p_active_aoi_index is not null) then
      raise exception 'decision playback mode does not match the active exhibit';
    end if;
    if p_active_aoi_index is not null
       and p_active_aoi_index is distinct from p_last_opened_aoi_index then
      raise exception 'the active exhibit must be the last opened exhibit';
    end if;
    if exists (
      select 1
      from jsonb_array_elements_text(coalesce(p_aoi_open_counts, '[]'::jsonb)) value
      where value::int < 0
    ) or exists (
      select 1
      from jsonb_array_elements_text(coalesce(p_aoi_dwell_ms, '[]'::jsonb)) value
      where value::int < 0
    ) or exists (
      select 1
      from jsonb_array_elements_text(coalesce(p_aoi_loop_counts, '[]'::jsonb)) value
      where value::int < 0
    ) then
      raise exception 'AOI telemetry values must be non-negative integers';
    end if;

    select coalesce(sum(value::int), 0) into v_open_total
    from jsonb_array_elements_text(coalesce(p_aoi_open_counts, '[]'::jsonb)) value;
    select coalesce(sum(value::int), 0) into v_loop_total
    from jsonb_array_elements_text(coalesce(p_aoi_loop_counts, '[]'::jsonb)) value;

    if v_open_total <> p_aoi_opens then
      raise exception 'AOI open total does not match the per-exhibit counts';
    end if;
    if v_loop_total <> p_evidence_loops then
      raise exception 'evidence loop total does not match the per-exhibit counts';
    end if;
    if (v_open_total = 0) <> (p_last_opened_aoi_index is null) then
      raise exception 'last-opened AOI does not match the open counts';
    end if;
  end if;

  select * into v_assignment
  from public.assignments
  where id = p_assignment_id and user_id = v_user
  for update;
  if not found then
    raise exception 'assignment not found';
  end if;

  select count(*) + 1 into v_rank_before
  from public.users
  where not is_test and xp > (select xp from public.users where id = v_user);

  if v_assignment.status <> 'judged' then
    select is_fake into v_is_fake
    from public.videos where id = v_assignment.video_id;

    insert into public.judgments (
      id,
      assignment_id,
      user_id,
      video_id,
      verdict,
      is_correct,
      response_time_ms,
      watch_time_ms,
      replays,
      evidence_loops,
      focus_count,
      focused_time_ms,
      aoi_opens,
      client_submitted_at,
      viewport_w,
      viewport_h,
      is_mobile,
      aois_shown,
      aoi_source,
      active_aoi_index,
      last_opened_aoi_index,
      aoi_open_counts,
      aoi_dwell_ms,
      aoi_loop_counts,
      decision_video_time_ms,
      decision_playback_rate,
      decision_playback_mode,
      decision_input
    ) values (
      p_judgment_id,
      p_assignment_id,
      v_user,
      v_assignment.video_id,
      p_verdict,
      (p_verdict = 'fake') = v_is_fake,
      p_response_time_ms,
      p_watch_time_ms,
      p_replays,
      p_evidence_loops,
      p_focus_count,
      p_focused_time_ms,
      p_aoi_opens,
      p_client_submitted_at,
      p_viewport_w,
      p_viewport_h,
      p_is_mobile,
      coalesce(p_aois_shown, '[]'::jsonb),
      p_aoi_source,
      p_active_aoi_index,
      p_last_opened_aoi_index,
      coalesce(p_aoi_open_counts, '[]'::jsonb),
      coalesce(p_aoi_dwell_ms, '[]'::jsonb),
      coalesce(p_aoi_loop_counts, '[]'::jsonb),
      p_decision_video_time_ms,
      p_decision_playback_rate,
      p_decision_playback_mode,
      p_decision_input
    )
    on conflict (id) do nothing;
    get diagnostics v_inserted = row_count;

    if v_inserted then
      update public.assignments
      set status = 'judged'
      where id = p_assignment_id;

      insert into public.xp_ledger (user_id, judgment_id, delta, reason, context)
      values (
        v_user,
        p_judgment_id,
        12,
        'participation',
        jsonb_build_object('position', v_assignment.position)
      );
    end if;
  end if;

  select count(*), count(*) filter (where is_correct)
  into v_judged, v_correct
  from public.judgments where user_id = v_user;

  select count(*) into v_total
  from public.assignments where user_id = v_user;

  if v_judged = v_total and not exists (
    select 1 from public.xp_ledger
    where user_id = v_user and reason = 'reveal_bonus'
  ) then
    insert into public.xp_ledger (user_id, delta, reason, context)
    values
      (
        v_user,
        14 * v_correct,
        'reveal_bonus',
        jsonb_build_object('correct_count', v_correct)
      ),
      (v_user, 100, 'completion_bonus', '{}'::jsonb);
  end if;

  update public.users
  set xp = (
        select coalesce(sum(delta), 0)
        from public.xp_ledger
        where user_id = v_user
      ),
      level = 1 + v_judged / 10
  where id = v_user
  returning xp, level into v_xp, v_level;

  select count(*) + 1 into v_rank_after
  from public.users
  where not is_test and xp > v_xp and id <> v_user;

  if v_rank_after < v_rank_before then
    select display_name into v_passed
    from public.users
    where not is_test
      and xp <= v_xp
      and id <> v_user
      and started_at is not null
    order by xp desc, created_at asc
    limit 1;
  end if;

  select u.display_name, u.xp - v_xp into v_next_name, v_gap_xp
  from public.users u
  where not u.is_test
    and u.xp > v_xp
    and u.id <> v_user
    and u.started_at is not null
  order by u.xp asc, u.created_at desc
  limit 1;

  v_next_route := case
    when v_judged >= v_total then '/reveal'
    when v_judged % 10 = 0 then '/checkpoint/' || (v_judged / 10)
    else '/play/' || (v_assignment.position + 1)
  end;

  return jsonb_build_object(
    'xp_total', v_xp,
    'level', v_level,
    'judged_count', v_judged,
    'total_clips', v_total,
    'rank', v_rank_after,
    'passed_player', v_passed,
    'next_player', v_next_name,
    'gap_xp', v_gap_xp,
    'next_route', v_next_route
  );
end;
$$;

CREATE FUNCTION public.submit_judgment_v2(p_judgment_id uuid, p_serve_id uuid, p_verdict text, p_response_time_ms integer, p_watch_time_ms integer, p_replays integer, p_aoi_opens integer, p_client_submitted_at timestamp with time zone, p_viewport_w integer, p_viewport_h integer, p_is_mobile boolean, p_evidence_loops integer, p_focus_count integer, p_focused_time_ms integer, p_active_aoi_index integer, p_last_opened_aoi_index integer, p_aoi_open_counts jsonb, p_aoi_dwell_ms jsonb, p_aoi_loop_counts jsonb, p_decision_video_time_ms integer, p_decision_playback_rate numeric, p_decision_playback_mode text, p_decision_input text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
  v_assignment public.assignments%rowtype;
  v_serve public.assignment_serves%rowtype;
  v_result jsonb;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;
  select serves.* into v_serve
  from public.assignment_serves serves
  join public.assignments on assignments.id = serves.assignment_id
  join public.users on users.id = assignments.user_id
  where serves.id = p_serve_id
    and assignments.user_id = v_user
    and users.protocol_key in ('focused_3mode_60_v1', 'focused_3mode_60_v2', 'focused_3mode_60_v3', 'focused_3mode_60_v4')
  for update of assignments;
  if not found then
    raise exception 'mixed serve not found';
  end if;
  select * into v_assignment
  from public.assignments
  where id = v_serve.assignment_id
  for update;

  perform set_config('study.mixed_serve_id', p_serve_id::text, true);
  v_result := public.submit_judgment(
    p_judgment_id => p_judgment_id,
    p_assignment_id => v_assignment.id,
    p_verdict => p_verdict,
    p_response_time_ms => p_response_time_ms,
    p_watch_time_ms => p_watch_time_ms,
    p_replays => p_replays,
    p_aoi_opens => p_aoi_opens,
    p_client_submitted_at => p_client_submitted_at,
    p_viewport_w => p_viewport_w,
    p_viewport_h => p_viewport_h,
    p_is_mobile => p_is_mobile,
    p_aois_shown => v_serve.served_payload -> 'aois',
    p_aoi_source => null,
    p_evidence_loops => p_evidence_loops,
    p_focus_count => p_focus_count,
    p_focused_time_ms => p_focused_time_ms,
    p_active_aoi_index => p_active_aoi_index,
    p_last_opened_aoi_index => p_last_opened_aoi_index,
    p_aoi_open_counts => p_aoi_open_counts,
    p_aoi_dwell_ms => p_aoi_dwell_ms,
    p_aoi_loop_counts => p_aoi_loop_counts,
    p_decision_video_time_ms => p_decision_video_time_ms,
    p_decision_playback_rate => p_decision_playback_rate,
    p_decision_playback_mode => p_decision_playback_mode,
    p_decision_input => p_decision_input
  );

  update public.judgments
  set
    serve_id = p_serve_id,
    aois_shown = v_serve.served_payload -> 'aois'
  where id = p_judgment_id
    and user_id = v_user
    and (serve_id is null or serve_id = p_serve_id);
  if not found then
    raise exception 'judgment serve provenance conflicts with an existing row';
  end if;
  return v_result;
end;
$$;

CREATE FUNCTION public.submit_legacy_judgment_with_hint_v1(p_judgment_id uuid, p_assignment_id uuid, p_verdict text, p_response_time_ms integer, p_watch_time_ms integer, p_replays integer, p_aoi_opens integer, p_client_submitted_at timestamp with time zone, p_viewport_w integer, p_viewport_h integer, p_is_mobile boolean, p_aois_shown jsonb, p_evidence_loops integer, p_focus_count integer, p_focused_time_ms integer, p_active_aoi_index integer, p_last_opened_aoi_index integer, p_aoi_open_counts jsonb, p_aoi_dwell_ms jsonb, p_aoi_loop_counts jsonb, p_decision_video_time_ms integer, p_decision_playback_rate numeric, p_decision_playback_mode text, p_decision_input text, p_hint_open_at_decision boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_result jsonb;
begin
  v_result := public.submit_judgment(
    p_judgment_id => p_judgment_id,
    p_assignment_id => p_assignment_id,
    p_verdict => p_verdict,
    p_response_time_ms => p_response_time_ms,
    p_watch_time_ms => p_watch_time_ms,
    p_replays => p_replays,
    p_aoi_opens => p_aoi_opens,
    p_client_submitted_at => p_client_submitted_at,
    p_viewport_w => p_viewport_w,
    p_viewport_h => p_viewport_h,
    p_is_mobile => p_is_mobile,
    p_aois_shown => p_aois_shown,
    p_aoi_source => null,
    p_evidence_loops => p_evidence_loops,
    p_focus_count => p_focus_count,
    p_focused_time_ms => p_focused_time_ms,
    p_active_aoi_index => p_active_aoi_index,
    p_last_opened_aoi_index => p_last_opened_aoi_index,
    p_aoi_open_counts => p_aoi_open_counts,
    p_aoi_dwell_ms => p_aoi_dwell_ms,
    p_aoi_loop_counts => p_aoi_loop_counts,
    p_decision_video_time_ms => p_decision_video_time_ms,
    p_decision_playback_rate => p_decision_playback_rate,
    p_decision_playback_mode => p_decision_playback_mode,
    p_decision_input => p_decision_input
  );
  perform public.persist_hint_open_at_decision_v1(
    p_judgment_id,
    p_hint_open_at_decision
  );
  return v_result;
end;
$$;

CREATE FUNCTION public.submit_served_judgment_with_hint_v1(p_judgment_id uuid, p_serve_id uuid, p_verdict text, p_response_time_ms integer, p_watch_time_ms integer, p_replays integer, p_aoi_opens integer, p_client_submitted_at timestamp with time zone, p_viewport_w integer, p_viewport_h integer, p_is_mobile boolean, p_evidence_loops integer, p_focus_count integer, p_focused_time_ms integer, p_active_aoi_index integer, p_last_opened_aoi_index integer, p_aoi_open_counts jsonb, p_aoi_dwell_ms jsonb, p_aoi_loop_counts jsonb, p_decision_video_time_ms integer, p_decision_playback_rate numeric, p_decision_playback_mode text, p_decision_input text, p_hint_open_at_decision boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_result jsonb;
begin
  v_result := public.submit_judgment_v2(
    p_judgment_id => p_judgment_id,
    p_serve_id => p_serve_id,
    p_verdict => p_verdict,
    p_response_time_ms => p_response_time_ms,
    p_watch_time_ms => p_watch_time_ms,
    p_replays => p_replays,
    p_aoi_opens => p_aoi_opens,
    p_client_submitted_at => p_client_submitted_at,
    p_viewport_w => p_viewport_w,
    p_viewport_h => p_viewport_h,
    p_is_mobile => p_is_mobile,
    p_evidence_loops => p_evidence_loops,
    p_focus_count => p_focus_count,
    p_focused_time_ms => p_focused_time_ms,
    p_active_aoi_index => p_active_aoi_index,
    p_last_opened_aoi_index => p_last_opened_aoi_index,
    p_aoi_open_counts => p_aoi_open_counts,
    p_aoi_dwell_ms => p_aoi_dwell_ms,
    p_aoi_loop_counts => p_aoi_loop_counts,
    p_decision_video_time_ms => p_decision_video_time_ms,
    p_decision_playback_rate => p_decision_playback_rate,
    p_decision_playback_mode => p_decision_playback_mode,
    p_decision_input => p_decision_input
  );
  perform public.persist_hint_open_at_decision_v1(
    p_judgment_id,
    p_hint_open_at_decision
  );
  return v_result;
end;
$$;

CREATE FUNCTION public.validate_hint_presentation_allocation_v1(p_hint_presentation text, p_hint_flag_value text, p_hint_allocation_method text) RETURNS void
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'public'
    AS $$
begin
  if p_hint_presentation is null
    or p_hint_presentation not in (
      'always_visible',
      'hint_reveal',
      'timed_reveal_6s',
      'timed_reveal_10s'
    )
  then
    raise exception 'invalid hint presentation';
  end if;
  if p_hint_allocation_method is null
    or p_hint_allocation_method not in ('configured', 'fallback')
  then
    raise exception 'invalid hint allocation method';
  end if;
  if p_hint_allocation_method = 'configured'
    and p_hint_flag_value is distinct from p_hint_presentation
  then
    raise exception 'configured hint allocation does not match its flag value';
  end if;
end;
$$;

SET default_tablespace = '';

SET default_table_access_method = heap;

CREATE TABLE public.aoi_source_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source_key text NOT NULL,
    dataset_version text NOT NULL,
    manifest_sha256 text NOT NULL,
    model_run_id text,
    model_git_commit text,
    selection_policy text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT aoi_source_versions_check CHECK ((((source_key = ANY (ARRAY['model_v1'::text, 'model_v2'::text, 'model_v3'::text])) AND (model_run_id IS NOT NULL)) OR ((source_key = 'annotations_v2'::text) AND (model_run_id IS NULL)))),
    CONSTRAINT aoi_source_versions_manifest_sha256_check CHECK ((manifest_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT aoi_source_versions_source_key_check CHECK ((source_key = ANY (ARRAY['annotations_v2'::text, 'model_v1'::text, 'model_v2'::text, 'model_v3'::text])))
);

CREATE TABLE public.assignment_serves (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    assignment_id uuid NOT NULL,
    serve_sequence integer NOT NULL,
    video_asset_version_id uuid NOT NULL,
    evidence_set_id uuid,
    payload_sha256 text NOT NULL,
    served_payload jsonb NOT NULL,
    materialized_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT assignment_serves_payload_sha256_check CHECK ((payload_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT assignment_serves_serve_sequence_check CHECK ((serve_sequence >= 1)),
    CONSTRAINT assignment_serves_served_payload_check CHECK ((jsonb_typeof(served_payload) = 'object'::text))
);

COMMENT ON TABLE public.assignment_serves IS 'Exact payload materializations; each browser render receives a new opaque serve ID.';

CREATE TABLE public.assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    family_id uuid NOT NULL,
    video_id uuid NOT NULL,
    "position" integer NOT NULL,
    aided boolean NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    served_at timestamp with time zone,
    condition text,
    aoi_source text,
    study_protocol_entry_id uuid,
    CONSTRAINT assignments_aoi_source_check CHECK ((aoi_source = ANY (ARRAY['annotations_v2'::text, 'annotations_v1'::text, 'model_v1'::text, 'model_v3_gaze_fusion'::text]))),
    CONSTRAINT assignments_condition_check CHECK ((condition = ANY (ARRAY['real'::text, 'pika'::text, 'kling'::text]))),
    CONSTRAINT assignments_position_check CHECK ((("position" >= 1) AND ("position" <= 400))),
    CONSTRAINT assignments_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'served'::text, 'judged'::text, 'skipped'::text])))
);

CREATE TABLE public.first_clip_feedback_reveals (
    assignment_id uuid NOT NULL,
    revealed_at timestamp with time zone DEFAULT now() NOT NULL,
    continued_at timestamp with time zone,
    CONSTRAINT first_clip_feedback_reveals_check CHECK (((continued_at IS NULL) OR (continued_at >= revealed_at)))
);

COMMENT ON TABLE public.first_clip_feedback_reveals IS 'Server-only delivery state for the introductory feedback trials of each run.';

CREATE TABLE public.judgments (
    id uuid NOT NULL,
    assignment_id uuid NOT NULL,
    user_id uuid NOT NULL,
    video_id uuid NOT NULL,
    verdict text NOT NULL,
    is_correct boolean NOT NULL,
    response_time_ms integer NOT NULL,
    watch_time_ms integer,
    replays integer DEFAULT 0 NOT NULL,
    aoi_opens integer DEFAULT 0 NOT NULL,
    client_submitted_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    viewport_w integer,
    viewport_h integer,
    is_mobile boolean,
    aois_shown jsonb DEFAULT '[]'::jsonb NOT NULL,
    aoi_source text,
    evidence_loops integer DEFAULT 0 NOT NULL,
    focus_count integer DEFAULT 0 NOT NULL,
    focused_time_ms integer DEFAULT 0 NOT NULL,
    active_aoi_index smallint,
    last_opened_aoi_index smallint,
    aoi_open_counts jsonb DEFAULT '[]'::jsonb NOT NULL,
    aoi_dwell_ms jsonb DEFAULT '[]'::jsonb NOT NULL,
    aoi_loop_counts jsonb DEFAULT '[]'::jsonb NOT NULL,
    decision_video_time_ms integer,
    decision_playback_rate numeric,
    decision_playback_mode text,
    decision_input text,
    active_aoi_id uuid,
    serve_id uuid,
    hint_open_at_decision boolean,
    CONSTRAINT judgments_active_aoi_index_check CHECK (((active_aoi_index >= 0) AND (active_aoi_index <= 2))),
    CONSTRAINT judgments_decision_input_check CHECK ((decision_input = ANY (ARRAY['button'::text, 'keyboard'::text, 'swipe'::text]))),
    CONSTRAINT judgments_decision_playback_mode_check CHECK ((decision_playback_mode = ANY (ARRAY['full_clip'::text, 'exhibit'::text]))),
    CONSTRAINT judgments_decision_playback_rate_check CHECK (((decision_playback_rate > (0)::numeric) AND (decision_playback_rate <= (4)::numeric))),
    CONSTRAINT judgments_decision_video_time_ms_check CHECK ((decision_video_time_ms >= 0)),
    CONSTRAINT judgments_evidence_loops_check CHECK ((evidence_loops >= 0)),
    CONSTRAINT judgments_focus_count_check CHECK ((focus_count >= 0)),
    CONSTRAINT judgments_focused_time_ms_check CHECK ((focused_time_ms >= 0)),
    CONSTRAINT judgments_last_opened_aoi_index_check CHECK (((last_opened_aoi_index >= 0) AND (last_opened_aoi_index <= 2))),
    CONSTRAINT judgments_verdict_check CHECK ((verdict = ANY (ARRAY['real'::text, 'fake'::text])))
);

COMMENT ON COLUMN public.judgments.active_aoi_id IS 'Annotation UUID derived from aois_shown[active_aoi_index].id at judgment write time.';

COMMENT ON COLUMN public.judgments.hint_open_at_decision IS 'Whether the reveal-hint card was open when the verdict was made; null means unmeasured.';

CREATE TABLE public.users (
    id uuid NOT NULL,
    display_name text NOT NULL,
    xp integer DEFAULT 0 NOT NULL,
    level integer DEFAULT 1 NOT NULL,
    order_seed bigint NOT NULL,
    device_class text,
    is_test boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    aoi_source text DEFAULT 'model_v3_gaze_fusion'::text,
    study_setting smallint,
    study_cohort text DEFAULT 'untrained'::text NOT NULL,
    study_allocation_method text DEFAULT 'pre_flag'::text NOT NULL,
    protocol_key text,
    allocation_flag_key text,
    allocation_flag_value text,
    feedback_count smallint DEFAULT 0 NOT NULL,
    hint_presentation text DEFAULT 'always_visible'::text NOT NULL,
    hint_flag_key text,
    hint_flag_value text,
    hint_allocation_method text DEFAULT 'pre_flag'::text NOT NULL,
    utm_source text,
    utm_medium text,
    utm_campaign text,
    utm_content text,
    utm_term text,
    utm_captured_at timestamp with time zone,
    CONSTRAINT users_device_class_check CHECK ((device_class = ANY (ARRAY['desktop'::text, 'mobile'::text, 'tablet'::text]))),
    CONSTRAINT users_feedback_count_check CHECK (((feedback_count >= 0) AND (feedback_count <= 12))),
    CONSTRAINT users_hint_allocation_method_check CHECK ((hint_allocation_method = ANY (ARRAY['pre_flag'::text, 'configured'::text, 'fallback'::text]))),
    CONSTRAINT users_hint_presentation_check CHECK ((hint_presentation = ANY (ARRAY['always_visible'::text, 'hint_reveal'::text, 'timed_reveal_6s'::text, 'timed_reveal_10s'::text]))),
    CONSTRAINT users_study_allocation_method_check CHECK ((study_allocation_method = ANY (ARRAY['pre_flag'::text, 'configured'::text, 'fallback'::text]))),
    CONSTRAINT users_study_cohort_check CHECK ((study_cohort = ANY (ARRAY['untrained'::text, 'trained'::text]))),
    CONSTRAINT users_study_setting_check CHECK ((study_setting = ANY (ARRAY[1, 2])))
);

COMMENT ON COLUMN public.users.study_cohort IS 'Feedback cohort; introductory feedback length is recorded by feedback_count.';

COMMENT ON COLUMN public.users.study_allocation_method IS 'Whether the persisted cohort came from legacy setup, configured, or fallback.';

COMMENT ON COLUMN public.users.hint_presentation IS 'Pinned participant-level aided-hint presentation condition.';

COMMENT ON COLUMN public.users.hint_allocation_method IS 'Whether the hint presentation predates the flag or came from configured or fallback.';

CREATE VIEW public.leaderboard WITH (security_invoker='false') AS
 SELECT row_number() OVER (ORDER BY xp DESC, created_at) AS rank,
    display_name,
    xp,
    level
   FROM public.users u
  WHERE ((NOT is_test) AND (started_at IS NOT NULL));

CREATE TABLE public.raffle_entries (
    email text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT raffle_entries_email_normalized CHECK ((email = lower(btrim(email))))
);

CREATE TABLE public.referral_campaigns (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    closes_at timestamp with time zone NOT NULL,
    settlement_ends_at timestamp with time zone NOT NULL,
    CONSTRAINT referral_campaigns_check CHECK ((settlement_ends_at > closes_at)),
    CONSTRAINT referral_campaigns_slug_check CHECK ((slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'::text))
);

ALTER TABLE ONLY public.referral_campaigns FORCE ROW LEVEL SECURITY;

COMMENT ON TABLE public.referral_campaigns IS 'Service-role-only referral campaign deadline configuration.';

CREATE TABLE public.referral_credits (
    campaign_id uuid NOT NULL,
    referrer_profile_id uuid NOT NULL,
    referred_pseudonym text NOT NULL,
    completed_at timestamp with time zone NOT NULL,
    CONSTRAINT referral_credits_referred_pseudonym_check CHECK ((referred_pseudonym ~ '^[0-9a-f]{64}$'::text))
);

ALTER TABLE ONLY public.referral_credits FORCE ROW LEVEL SECURITY;

COMMENT ON TABLE public.referral_credits IS 'Service-role-only direct referral credits, inserted only after trusted study completion.';

CREATE TABLE public.referral_profiles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    campaign_id uuid NOT NULL,
    participant_pseudonym text NOT NULL,
    code text NOT NULL,
    contact_email text,
    activated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT referral_profiles_code_check CHECK ((code ~ '^[a-z]+-[a-z]+-[a-z]+$'::text)),
    CONSTRAINT referral_profiles_contact_email_check CHECK (((contact_email IS NULL) OR ((contact_email = lower(btrim(contact_email))) AND (length(contact_email) <= 320)))),
    CONSTRAINT referral_profiles_participant_pseudonym_check CHECK ((participant_pseudonym ~ '^[0-9a-f]{64}$'::text))
);

ALTER TABLE ONLY public.referral_profiles FORCE ROW LEVEL SECURITY;

COMMENT ON TABLE public.referral_profiles IS 'Service-role-only referral identities using campaign-scoped HMAC pseudonyms; no raw study or raffle keys.';

CREATE TABLE public.serve_exposures (
    serve_id uuid NOT NULL,
    exposed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.study_interactions (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    assignment_id uuid NOT NULL,
    judgment_id uuid NOT NULL,
    video_id uuid NOT NULL,
    "position" integer NOT NULL,
    aided boolean NOT NULL,
    condition text,
    aoi_source text,
    event_name text NOT NULL,
    page_instance_id uuid NOT NULL,
    client_sequence integer NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    client_elapsed_ms integer NOT NULL,
    video_time_ms integer,
    active_aoi_index smallint,
    playback_mode text,
    playback_rate numeric,
    properties jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    serve_id uuid,
    CONSTRAINT study_interactions_active_aoi_index_check CHECK (((active_aoi_index >= 0) AND (active_aoi_index <= 2))),
    CONSTRAINT study_interactions_client_elapsed_ms_check CHECK ((client_elapsed_ms >= 0)),
    CONSTRAINT study_interactions_client_sequence_check CHECK ((client_sequence >= 1)),
    CONSTRAINT study_interactions_condition_check CHECK ((condition = ANY (ARRAY['real'::text, 'pika'::text, 'kling'::text]))),
    CONSTRAINT study_interactions_event_name_check CHECK ((event_name = ANY (ARRAY['video_served'::text, 'video_completed'::text, 'video_replayed'::text, 'video_loaded_metadata'::text, 'video_play_started'::text, 'video_paused'::text, 'video_buffering_started'::text, 'video_buffering_ended'::text, 'video_error'::text, 'page_focus_changed'::text, 'playback_toggled'::text, 'playback_rate_changed'::text, 'playback_seeked'::text, 'aoi_opened'::text, 'aoi_closed'::text, 'hint_revealed'::text, 'tour_step_viewed'::text, 'tour_completed'::text, 'tour_skipped'::text, 'verdict_submitted'::text, 'verdict_save_succeeded'::text, 'verdict_save_failed'::text, 'first_clip_feedback_shown'::text, 'overtake_shown'::text, 'level_up'::text]))),
    CONSTRAINT study_interactions_playback_mode_check CHECK ((playback_mode = ANY (ARRAY['full_clip'::text, 'exhibit'::text]))),
    CONSTRAINT study_interactions_playback_rate_check CHECK (((playback_rate > (0)::numeric) AND (playback_rate <= (4)::numeric))),
    CONSTRAINT study_interactions_properties_object CHECK ((jsonb_typeof(properties) = 'object'::text)),
    CONSTRAINT study_interactions_properties_size CHECK ((octet_length((properties)::text) <= 16384)),
    CONSTRAINT study_interactions_video_time_ms_check CHECK ((video_time_ms >= 0))
);

CREATE TABLE public.study_protocol_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    protocol_version_id uuid NOT NULL,
    setting smallint NOT NULL,
    schedule_id smallint NOT NULL,
    "position" smallint NOT NULL,
    family_id uuid NOT NULL,
    video_asset_version_id uuid NOT NULL,
    condition text NOT NULL,
    presentation_mode text NOT NULL,
    evidence_set_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT study_protocol_entries_check CHECK ((((presentation_mode = 'unaided'::text) AND (evidence_set_id IS NULL)) OR ((presentation_mode <> 'unaided'::text) AND (evidence_set_id IS NOT NULL)))),
    CONSTRAINT study_protocol_entries_condition_check CHECK ((condition = ANY (ARRAY['real'::text, 'pika'::text, 'kling'::text]))),
    CONSTRAINT study_protocol_entries_position_check CHECK ((("position" >= 1) AND ("position" <= 60))),
    CONSTRAINT study_protocol_entries_presentation_mode_check CHECK ((presentation_mode = ANY (ARRAY['unaided'::text, 'annotations_v2'::text, 'model_v1'::text, 'model_v2'::text, 'model_v3'::text]))),
    CONSTRAINT study_protocol_entries_schedule_id_check CHECK (((schedule_id >= 0) AND (schedule_id <= 19))),
    CONSTRAINT study_protocol_entries_setting_check CHECK ((setting = ANY (ARRAY[1, 2])))
);

CREATE TABLE public.study_protocol_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    protocol_key text NOT NULL,
    epoch integer NOT NULL,
    schedule_seed bigint NOT NULL,
    schedule_count smallint NOT NULL,
    schedule_bank_sha256 text NOT NULL,
    protocol_manifest_sha256 text NOT NULL,
    annotations_source_version_id uuid,
    model_source_version_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT study_protocol_versions_epoch_check CHECK ((epoch >= 1)),
    CONSTRAINT study_protocol_versions_protocol_manifest_sha256_check CHECK ((protocol_manifest_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT study_protocol_versions_schedule_bank_sha256_check CHECK ((schedule_bank_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT study_protocol_versions_schedule_count_check CHECK ((schedule_count > 0))
);

COMMENT ON TABLE public.study_protocol_versions IS 'Immutable protocol epochs; a committed row denotes a complete published protocol.';

CREATE TABLE public.study_runs (
    user_id uuid NOT NULL,
    protocol_version_id uuid NOT NULL,
    setting smallint NOT NULL,
    schedule_id smallint NOT NULL,
    feedback_cohort text NOT NULL,
    feedback_count smallint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT study_runs_check CHECK ((((feedback_cohort = 'untrained'::text) AND (feedback_count = 0)) OR ((feedback_cohort = 'trained'::text) AND (feedback_count = 9)))),
    CONSTRAINT study_runs_feedback_cohort_check CHECK ((feedback_cohort = ANY (ARRAY['untrained'::text, 'trained'::text]))),
    CONSTRAINT study_runs_feedback_count_check CHECK ((feedback_count = ANY (ARRAY[0, 9]))),
    CONSTRAINT study_runs_schedule_id_check CHECK (((schedule_id >= 0) AND (schedule_id <= 19))),
    CONSTRAINT study_runs_setting_check CHECK ((setting = ANY (ARRAY[1, 2])))
);

CREATE TABLE public.video_asset_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    video_id uuid NOT NULL,
    version_key text NOT NULL,
    storage_path text NOT NULL,
    byte_sha256 text NOT NULL,
    byte_size bigint NOT NULL,
    duration_ms integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT video_asset_versions_byte_sha256_check CHECK ((byte_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT video_asset_versions_byte_size_check CHECK ((byte_size > 0)),
    CONSTRAINT video_asset_versions_duration_ms_check CHECK ((duration_ms > 0))
);

CREATE TABLE public.video_evidence_sets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    video_asset_version_id uuid NOT NULL,
    aoi_source_version_id uuid NOT NULL,
    source_payload jsonb NOT NULL,
    served_payload jsonb NOT NULL,
    source_payload_sha256 text NOT NULL,
    served_payload_sha256 text NOT NULL,
    raw_region_count integer NOT NULL,
    served_region_count integer NOT NULL,
    selected_region_ids jsonb NOT NULL,
    dropped_region_ids jsonb NOT NULL,
    model_backfill_stratum text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT video_evidence_sets_check CHECK ((jsonb_array_length(source_payload) = served_region_count)),
    CONSTRAINT video_evidence_sets_check1 CHECK ((jsonb_array_length(served_payload) = served_region_count)),
    CONSTRAINT video_evidence_sets_dropped_region_ids_check CHECK ((jsonb_typeof(dropped_region_ids) = 'array'::text)),
    CONSTRAINT video_evidence_sets_raw_region_count_check CHECK ((raw_region_count >= 0)),
    CONSTRAINT video_evidence_sets_selected_region_ids_check CHECK ((jsonb_typeof(selected_region_ids) = 'array'::text)),
    CONSTRAINT video_evidence_sets_served_payload_check CHECK ((jsonb_typeof(served_payload) = 'array'::text)),
    CONSTRAINT video_evidence_sets_served_payload_sha256_check CHECK ((served_payload_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT video_evidence_sets_served_region_count_check CHECK (((served_region_count >= 0) AND (served_region_count <= 3))),
    CONSTRAINT video_evidence_sets_source_payload_check CHECK ((jsonb_typeof(source_payload) = 'array'::text)),
    CONSTRAINT video_evidence_sets_source_payload_sha256_check CHECK ((source_payload_sha256 ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE public.video_families (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    scene_label text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);

CREATE VIEW public.study_judgment_provenance_v1 WITH (security_invoker='false') AS
 SELECT judgments.id AS judgment_id,
    judgments.user_id,
    users.is_test,
    users.allocation_flag_key,
    users.allocation_flag_value,
    protocols.protocol_key,
    protocols.epoch AS protocol_epoch,
    runs.setting,
    runs.schedule_id,
    runs.feedback_cohort,
    entries."position",
    entries.condition,
    entries.presentation_mode,
    families.slug AS family_slug,
    assets.video_id,
    assets.version_key AS video_asset_version,
    assets.byte_sha256 AS video_byte_sha256,
    sources.source_key,
    sources.dataset_version AS source_version,
    sources.model_run_id,
    evidence.id AS evidence_set_id,
    evidence.model_backfill_stratum,
    serves.id AS serve_id,
    serves.payload_sha256 AS serve_payload_sha256,
    exposures.exposed_at,
    judgments.verdict,
    judgments.is_correct,
    judgments.response_time_ms,
    judgments.watch_time_ms,
    judgments.replays,
    judgments.evidence_loops,
    judgments.aoi_opens,
    judgments.created_at AS judged_at,
    COALESCE(interactions.events, '[]'::jsonb) AS interactions,
    users.hint_presentation,
    users.hint_flag_value,
    users.hint_allocation_method,
    judgments.hint_open_at_decision
   FROM ((((((((((((public.judgments
     JOIN public.users ON ((users.id = judgments.user_id)))
     JOIN public.study_runs runs ON ((runs.user_id = users.id)))
     JOIN public.study_protocol_versions protocols ON ((protocols.id = runs.protocol_version_id)))
     JOIN public.assignments ON ((assignments.id = judgments.assignment_id)))
     JOIN public.study_protocol_entries entries ON ((entries.id = assignments.study_protocol_entry_id)))
     JOIN public.video_families families ON ((families.id = assignments.family_id)))
     JOIN public.assignment_serves serves ON ((serves.id = judgments.serve_id)))
     JOIN public.video_asset_versions assets ON ((assets.id = serves.video_asset_version_id)))
     LEFT JOIN public.video_evidence_sets evidence ON ((evidence.id = serves.evidence_set_id)))
     LEFT JOIN public.aoi_source_versions sources ON ((sources.id = evidence.aoi_source_version_id)))
     LEFT JOIN public.serve_exposures exposures ON ((exposures.serve_id = serves.id)))
     LEFT JOIN LATERAL ( SELECT jsonb_agg(jsonb_build_object('serve_id', study_interactions.serve_id, 'event_name', study_interactions.event_name, 'occurred_at', study_interactions.occurred_at, 'client_elapsed_ms', study_interactions.client_elapsed_ms, 'video_time_ms', study_interactions.video_time_ms, 'active_aoi_index', study_interactions.active_aoi_index, 'properties', study_interactions.properties) ORDER BY study_interactions.occurred_at, study_interactions.client_sequence) AS events
           FROM public.study_interactions
          WHERE ((study_interactions.assignment_id = assignments.id) AND (study_interactions.serve_id = serves.id))) interactions ON (true));

CREATE TABLE public.study_protocol_allocators (
    protocol_version_id uuid NOT NULL,
    is_test boolean NOT NULL,
    next_allocation bigint DEFAULT 0 NOT NULL,
    CONSTRAINT study_protocol_allocators_next_allocation_check CHECK ((next_allocation >= 0))
);

CREATE TABLE public.study_setting_allocator (
    aoi_source text NOT NULL,
    is_test boolean NOT NULL,
    next_setting smallint NOT NULL,
    CONSTRAINT study_setting_allocator_next_setting_check CHECK ((next_setting = ANY (ARRAY[1, 2])))
);

CREATE TABLE public.study_setting_entries (
    setting smallint NOT NULL,
    "position" smallint NOT NULL,
    family_slug text NOT NULL,
    condition text NOT NULL,
    CONSTRAINT study_setting_entries_condition_check CHECK ((condition = ANY (ARRAY['real'::text, 'pika'::text, 'kling'::text]))),
    CONSTRAINT study_setting_entries_position_check CHECK ((("position" >= 1) AND ("position" <= 60))),
    CONSTRAINT study_setting_entries_setting_check CHECK ((setting = ANY (ARRAY[1, 2])))
);

CREATE TABLE public.video_aois (
    video_id uuid NOT NULL,
    source_key text NOT NULL,
    aois jsonb DEFAULT '[]'::jsonb NOT NULL,
    provenance jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT video_aois_nonempty CHECK ((jsonb_array_length(aois) >= 1))
);

CREATE TABLE public.videos (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    family_id uuid NOT NULL,
    variant text NOT NULL,
    is_fake boolean NOT NULL,
    storage_path text NOT NULL,
    aois jsonb DEFAULT '[]'::jsonb NOT NULL,
    duration_ms integer,
    active boolean DEFAULT true NOT NULL,
    aoi_provenance jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT videos_active_have_aois CHECK (((NOT active) OR (jsonb_array_length(aois) >= 1)))
);

CREATE TABLE public.xp_ledger (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    judgment_id uuid,
    delta integer NOT NULL,
    reason text NOT NULL,
    context jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT xp_ledger_reason_check CHECK ((reason = ANY (ARRAY['participation'::text, 'reveal_bonus'::text, 'completion_bonus'::text])))
);

ALTER TABLE public.xp_ledger ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.xp_ledger_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE ONLY public.aoi_source_versions
    ADD CONSTRAINT aoi_source_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.aoi_source_versions
    ADD CONSTRAINT aoi_source_versions_source_key_dataset_version_key UNIQUE (source_key, dataset_version);

ALTER TABLE ONLY public.assignment_serves
    ADD CONSTRAINT assignment_serves_assignment_id_serve_sequence_key UNIQUE (assignment_id, serve_sequence);

ALTER TABLE ONLY public.assignment_serves
    ADD CONSTRAINT assignment_serves_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.assignments
    ADD CONSTRAINT assignments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.assignments
    ADD CONSTRAINT assignments_user_id_family_id_key UNIQUE (user_id, family_id);

ALTER TABLE ONLY public.assignments
    ADD CONSTRAINT assignments_user_id_position_key UNIQUE (user_id, "position");

ALTER TABLE ONLY public.first_clip_feedback_reveals
    ADD CONSTRAINT first_clip_feedback_reveals_pkey PRIMARY KEY (assignment_id);

ALTER TABLE ONLY public.judgments
    ADD CONSTRAINT judgments_assignment_id_key UNIQUE (assignment_id);

ALTER TABLE ONLY public.judgments
    ADD CONSTRAINT judgments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.raffle_entries
    ADD CONSTRAINT raffle_entries_pkey PRIMARY KEY (email);

ALTER TABLE ONLY public.referral_campaigns
    ADD CONSTRAINT referral_campaigns_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.referral_campaigns
    ADD CONSTRAINT referral_campaigns_slug_key UNIQUE (slug);

ALTER TABLE ONLY public.referral_credits
    ADD CONSTRAINT referral_credits_pkey PRIMARY KEY (campaign_id, referred_pseudonym);

ALTER TABLE ONLY public.referral_profiles
    ADD CONSTRAINT referral_profiles_campaign_id_code_key UNIQUE (campaign_id, code);

ALTER TABLE ONLY public.referral_profiles
    ADD CONSTRAINT referral_profiles_campaign_id_id_key UNIQUE (campaign_id, id);

ALTER TABLE ONLY public.referral_profiles
    ADD CONSTRAINT referral_profiles_campaign_id_participant_pseudonym_key UNIQUE (campaign_id, participant_pseudonym);

ALTER TABLE ONLY public.referral_profiles
    ADD CONSTRAINT referral_profiles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.serve_exposures
    ADD CONSTRAINT serve_exposures_pkey PRIMARY KEY (serve_id);

ALTER TABLE ONLY public.study_interactions
    ADD CONSTRAINT study_interactions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.study_protocol_allocators
    ADD CONSTRAINT study_protocol_allocators_pkey PRIMARY KEY (protocol_version_id, is_test);

ALTER TABLE ONLY public.study_protocol_entries
    ADD CONSTRAINT study_protocol_entries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.study_protocol_entries
    ADD CONSTRAINT study_protocol_entries_protocol_version_id_setting_schedul_key1 UNIQUE (protocol_version_id, setting, schedule_id, family_id);

ALTER TABLE ONLY public.study_protocol_entries
    ADD CONSTRAINT study_protocol_entries_protocol_version_id_setting_schedule_key UNIQUE (protocol_version_id, setting, schedule_id, "position");

ALTER TABLE ONLY public.study_protocol_versions
    ADD CONSTRAINT study_protocol_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.study_protocol_versions
    ADD CONSTRAINT study_protocol_versions_protocol_key_epoch_key UNIQUE (protocol_key, epoch);

ALTER TABLE ONLY public.study_runs
    ADD CONSTRAINT study_runs_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.study_setting_allocator
    ADD CONSTRAINT study_setting_allocator_pkey PRIMARY KEY (aoi_source, is_test);

ALTER TABLE ONLY public.study_setting_entries
    ADD CONSTRAINT study_setting_entries_pkey PRIMARY KEY (setting, "position");

ALTER TABLE ONLY public.study_setting_entries
    ADD CONSTRAINT study_setting_entries_setting_family_slug_key UNIQUE (setting, family_slug);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_display_name_key UNIQUE (display_name);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.video_aois
    ADD CONSTRAINT video_aois_pkey PRIMARY KEY (video_id, source_key);

ALTER TABLE ONLY public.video_asset_versions
    ADD CONSTRAINT video_asset_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.video_asset_versions
    ADD CONSTRAINT video_asset_versions_version_key_key UNIQUE (version_key);

ALTER TABLE ONLY public.video_evidence_sets
    ADD CONSTRAINT video_evidence_sets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.video_evidence_sets
    ADD CONSTRAINT video_evidence_sets_video_asset_version_id_aoi_source_versi_key UNIQUE (video_asset_version_id, aoi_source_version_id);

ALTER TABLE ONLY public.video_families
    ADD CONSTRAINT video_families_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.video_families
    ADD CONSTRAINT video_families_slug_key UNIQUE (slug);

ALTER TABLE ONLY public.videos
    ADD CONSTRAINT videos_family_id_variant_key UNIQUE (family_id, variant);

ALTER TABLE ONLY public.videos
    ADD CONSTRAINT videos_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.xp_ledger
    ADD CONSTRAINT xp_ledger_pkey PRIMARY KEY (id);

CREATE INDEX assignments_condition_aided_idx ON public.assignments USING btree (condition, aided) WHERE (condition IS NOT NULL);

CREATE INDEX assignments_video_status_idx ON public.assignments USING btree (video_id, aided) WHERE (status = 'judged'::text);

CREATE INDEX judgments_active_aoi_id_idx ON public.judgments USING btree (active_aoi_id) WHERE (active_aoi_id IS NOT NULL);

CREATE UNIQUE INDEX judgments_serve_idx ON public.judgments USING btree (serve_id) WHERE (serve_id IS NOT NULL);

CREATE INDEX judgments_user_idx ON public.judgments USING btree (user_id);

CREATE INDEX referral_credits_referrer_time_idx ON public.referral_credits USING btree (referrer_profile_id, completed_at);

CREATE INDEX study_interactions_assignment_time_idx ON public.study_interactions USING btree (assignment_id, occurred_at, client_sequence);

CREATE INDEX study_interactions_event_time_idx ON public.study_interactions USING btree (event_name, occurred_at);

CREATE INDEX study_interactions_judgment_time_idx ON public.study_interactions USING btree (judgment_id, occurred_at, client_sequence);

CREATE INDEX study_runs_protocol_schedule_idx ON public.study_runs USING btree (protocol_version_id, setting, schedule_id);

CREATE INDEX users_aoi_source_setting_idx ON public.users USING btree (aoi_source, study_setting) WHERE (study_setting IS NOT NULL);

CREATE INDEX video_aois_source_idx ON public.video_aois USING btree (source_key);

CREATE INDEX video_asset_versions_video_idx ON public.video_asset_versions USING btree (video_id);

CREATE INDEX xp_ledger_user_idx ON public.xp_ledger USING btree (user_id);

CREATE TRIGGER aoi_source_versions_immutable BEFORE DELETE OR UPDATE ON public.aoi_source_versions FOR EACH ROW EXECUTE FUNCTION public.reject_immutable_study_write();

CREATE TRIGGER assignment_serves_immutable BEFORE UPDATE ON public.assignment_serves FOR EACH ROW EXECUTE FUNCTION public.reject_immutable_study_write();

CREATE TRIGGER assignments_require_focused_condition BEFORE INSERT OR UPDATE OF user_id, condition ON public.assignments FOR EACH ROW EXECUTE FUNCTION public.require_focused_assignment_condition();

CREATE TRIGGER judgments_derive_active_aoi_id BEFORE INSERT OR UPDATE OF aois_shown, active_aoi_index, active_aoi_id ON public.judgments FOR EACH ROW EXECUTE FUNCTION public.derive_judgment_active_aoi_id();

CREATE TRIGGER judgments_enforce_annotation_only_study BEFORE INSERT ON public.judgments FOR EACH ROW EXECUTE FUNCTION public.enforce_annotation_only_judgment();

CREATE TRIGGER judgments_enforce_rpc_family BEFORE INSERT ON public.judgments FOR EACH ROW EXECUTE FUNCTION public.enforce_study_rpc_family();

CREATE TRIGGER judgments_pin_aoi_source BEFORE INSERT ON public.judgments FOR EACH ROW EXECUTE FUNCTION public.pin_judgment_aoi_source();

CREATE TRIGGER serve_exposures_immutable BEFORE UPDATE ON public.serve_exposures FOR EACH ROW EXECUTE FUNCTION public.reject_immutable_study_write();

CREATE TRIGGER study_interactions_enforce_rpc_family BEFORE INSERT ON public.study_interactions FOR EACH ROW EXECUTE FUNCTION public.enforce_study_rpc_family();

CREATE TRIGGER study_protocol_entries_immutable BEFORE DELETE OR UPDATE ON public.study_protocol_entries FOR EACH ROW EXECUTE FUNCTION public.reject_immutable_study_write();

CREATE TRIGGER study_protocol_versions_immutable BEFORE DELETE OR UPDATE ON public.study_protocol_versions FOR EACH ROW EXECUTE FUNCTION public.reject_immutable_study_write();

CREATE TRIGGER study_runs_immutable BEFORE UPDATE ON public.study_runs FOR EACH ROW EXECUTE FUNCTION public.reject_immutable_study_write();

CREATE TRIGGER users_enforce_annotation_only_study BEFORE INSERT ON public.users FOR EACH ROW EXECUTE FUNCTION public.enforce_annotation_only_study_user();

CREATE TRIGGER video_asset_versions_immutable BEFORE DELETE OR UPDATE ON public.video_asset_versions FOR EACH ROW EXECUTE FUNCTION public.reject_immutable_study_write();

CREATE TRIGGER video_evidence_sets_immutable BEFORE DELETE OR UPDATE ON public.video_evidence_sets FOR EACH ROW EXECUTE FUNCTION public.reject_immutable_study_write();

ALTER TABLE ONLY public.assignment_serves
    ADD CONSTRAINT assignment_serves_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.assignments(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.assignment_serves
    ADD CONSTRAINT assignment_serves_evidence_set_id_fkey FOREIGN KEY (evidence_set_id) REFERENCES public.video_evidence_sets(id);

ALTER TABLE ONLY public.assignment_serves
    ADD CONSTRAINT assignment_serves_video_asset_version_id_fkey FOREIGN KEY (video_asset_version_id) REFERENCES public.video_asset_versions(id);

ALTER TABLE ONLY public.assignments
    ADD CONSTRAINT assignments_family_id_fkey FOREIGN KEY (family_id) REFERENCES public.video_families(id);

ALTER TABLE ONLY public.assignments
    ADD CONSTRAINT assignments_study_protocol_entry_id_fkey FOREIGN KEY (study_protocol_entry_id) REFERENCES public.study_protocol_entries(id);

ALTER TABLE ONLY public.assignments
    ADD CONSTRAINT assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.assignments
    ADD CONSTRAINT assignments_video_id_fkey FOREIGN KEY (video_id) REFERENCES public.videos(id);

ALTER TABLE ONLY public.first_clip_feedback_reveals
    ADD CONSTRAINT first_clip_feedback_reveals_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.assignments(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.judgments
    ADD CONSTRAINT judgments_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.assignments(id);

ALTER TABLE ONLY public.judgments
    ADD CONSTRAINT judgments_serve_id_fkey FOREIGN KEY (serve_id) REFERENCES public.assignment_serves(id);

ALTER TABLE ONLY public.judgments
    ADD CONSTRAINT judgments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.judgments
    ADD CONSTRAINT judgments_video_id_fkey FOREIGN KEY (video_id) REFERENCES public.videos(id);

ALTER TABLE ONLY public.referral_credits
    ADD CONSTRAINT referral_credits_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES public.referral_campaigns(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.referral_credits
    ADD CONSTRAINT referral_credits_campaign_id_referrer_profile_id_fkey FOREIGN KEY (campaign_id, referrer_profile_id) REFERENCES public.referral_profiles(campaign_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.referral_profiles
    ADD CONSTRAINT referral_profiles_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES public.referral_campaigns(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.serve_exposures
    ADD CONSTRAINT serve_exposures_serve_id_fkey FOREIGN KEY (serve_id) REFERENCES public.assignment_serves(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.study_interactions
    ADD CONSTRAINT study_interactions_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.assignments(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.study_interactions
    ADD CONSTRAINT study_interactions_serve_id_fkey FOREIGN KEY (serve_id) REFERENCES public.assignment_serves(id);

ALTER TABLE ONLY public.study_interactions
    ADD CONSTRAINT study_interactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.study_interactions
    ADD CONSTRAINT study_interactions_video_id_fkey FOREIGN KEY (video_id) REFERENCES public.videos(id);

ALTER TABLE ONLY public.study_protocol_allocators
    ADD CONSTRAINT study_protocol_allocators_protocol_version_id_fkey FOREIGN KEY (protocol_version_id) REFERENCES public.study_protocol_versions(id);

ALTER TABLE ONLY public.study_protocol_entries
    ADD CONSTRAINT study_protocol_entries_evidence_set_id_fkey FOREIGN KEY (evidence_set_id) REFERENCES public.video_evidence_sets(id);

ALTER TABLE ONLY public.study_protocol_entries
    ADD CONSTRAINT study_protocol_entries_family_id_fkey FOREIGN KEY (family_id) REFERENCES public.video_families(id);

ALTER TABLE ONLY public.study_protocol_entries
    ADD CONSTRAINT study_protocol_entries_protocol_version_id_fkey FOREIGN KEY (protocol_version_id) REFERENCES public.study_protocol_versions(id);

ALTER TABLE ONLY public.study_protocol_entries
    ADD CONSTRAINT study_protocol_entries_video_asset_version_id_fkey FOREIGN KEY (video_asset_version_id) REFERENCES public.video_asset_versions(id);

ALTER TABLE ONLY public.study_protocol_versions
    ADD CONSTRAINT study_protocol_versions_annotations_source_version_id_fkey FOREIGN KEY (annotations_source_version_id) REFERENCES public.aoi_source_versions(id);

ALTER TABLE ONLY public.study_protocol_versions
    ADD CONSTRAINT study_protocol_versions_model_source_version_id_fkey FOREIGN KEY (model_source_version_id) REFERENCES public.aoi_source_versions(id);

ALTER TABLE ONLY public.study_runs
    ADD CONSTRAINT study_runs_protocol_version_id_fkey FOREIGN KEY (protocol_version_id) REFERENCES public.study_protocol_versions(id);

ALTER TABLE ONLY public.study_runs
    ADD CONSTRAINT study_runs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.video_aois
    ADD CONSTRAINT video_aois_video_id_fkey FOREIGN KEY (video_id) REFERENCES public.videos(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.video_asset_versions
    ADD CONSTRAINT video_asset_versions_video_id_fkey FOREIGN KEY (video_id) REFERENCES public.videos(id);

ALTER TABLE ONLY public.video_evidence_sets
    ADD CONSTRAINT video_evidence_sets_aoi_source_version_id_fkey FOREIGN KEY (aoi_source_version_id) REFERENCES public.aoi_source_versions(id);

ALTER TABLE ONLY public.video_evidence_sets
    ADD CONSTRAINT video_evidence_sets_video_asset_version_id_fkey FOREIGN KEY (video_asset_version_id) REFERENCES public.video_asset_versions(id);

ALTER TABLE ONLY public.videos
    ADD CONSTRAINT videos_family_id_fkey FOREIGN KEY (family_id) REFERENCES public.video_families(id);

ALTER TABLE ONLY public.xp_ledger
    ADD CONSTRAINT xp_ledger_judgment_id_fkey FOREIGN KEY (judgment_id) REFERENCES public.judgments(id);

ALTER TABLE ONLY public.xp_ledger
    ADD CONSTRAINT xp_ledger_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE public.aoi_source_versions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.assignment_serves ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.assignments ENABLE ROW LEVEL SECURITY;

CREATE POLICY assignments_select_own ON public.assignments FOR SELECT USING ((user_id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.first_clip_feedback_reveals ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.judgments ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.raffle_entries ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.referral_campaigns ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.referral_credits ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.referral_profiles ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.serve_exposures ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.study_interactions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.study_protocol_allocators ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.study_protocol_entries ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.study_protocol_versions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.study_runs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.study_setting_allocator ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.study_setting_entries ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

CREATE POLICY users_select_own ON public.users FOR SELECT USING ((id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.video_aois ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.video_asset_versions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.video_evidence_sets ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.video_families ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.videos ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.xp_ledger ENABLE ROW LEVEL SECURITY;

-- Allocation is a trusted server operation. Participant RPCs only serve or
-- record data for assignments already attached to their authenticated user.
CREATE FUNCTION public.bootstrap_mixed_run_configured(
  p_user_id uuid,
  p_display_name text,
  p_device_class text,
  p_is_test boolean,
  p_protocol_key text,
  p_hint_presentation text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  previous_subject text := current_setting('request.jwt.claim.sub', true);
  result jsonb;
BEGIN
  IF p_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'participant identity is unavailable';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', p_user_id::text, true);
  BEGIN
    result := public.bootstrap_mixed_run_v2(
      p_display_name, p_device_class, p_is_test,
      p_hint_presentation, p_hint_presentation, 'configured', p_protocol_key
    );
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('request.jwt.claim.sub', coalesce(previous_subject, ''), true);
    RAISE;
  END;
  PERFORM set_config('request.jwt.claim.sub', coalesce(previous_subject, ''), true);
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.bootstrap_mixed_run_configured(uuid,text,text,boolean,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bootstrap_mixed_run_configured(uuid,text,text,boolean,text,text)
  TO service_role;

REVOKE CREATE ON SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- Reset hosted-project default grants before exposing the small participant
-- API. This also covers internal helpers and protocol publication functions.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
DO $$
DECLARE routine record;
BEGIN
  FOR routine IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN (
      'acknowledge_first_clip_feedback', 'get_first_clip_feedback',
      'append_study_interaction', 'append_study_interaction_v2',
      'materialize_assignment_serve_v1', 'confirm_serve_exposure_v1',
      'submit_judgment', 'submit_judgment_v2',
      'submit_legacy_judgment_with_hint_v1', 'submit_served_judgment_with_hint_v1'
    )
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', routine.signature);
  END LOOP;
END;
$$;

-- Private tables and identity sequences are inaccessible to participant roles.
-- Referral writes stay RPC-only for the trusted server as well.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.leaderboard TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;
REVOKE INSERT, UPDATE, DELETE ON public.referral_campaigns, public.referral_profiles,
  public.referral_credits FROM service_role;
REVOKE UPDATE, DELETE ON public.raffle_entries FROM service_role;

SET check_function_bodies = true;
SET row_security = on;
