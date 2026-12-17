-- Publishing new suggestion sources without a migration per model.
--
-- 0001 hard-codes the four protocols that ran in the study
-- (focused_3mode_60_v1..v4), each with its own publish function and pinned
-- hashes. Those stay untouched. This migration adds one generic path:
--
--   publish_study_protocol_v1(bundle)  stores a source, its evidence sets and
--                                      a schedule bank as a new protocol;
--   bootstrap_mixed_run_v2(...)        now allocates participants to any
--                                      published protocol;
--   runtime RPCs                       serve any published protocol.
--
-- The study design itself (two settings x 60 clips, real/pika/kling
-- conditions, at most three regions per clip) is unchanged.

-- 1. Any well-formed source key may be published. Model sources must still
--    name the run that produced them.
alter table public.aoi_source_versions
  drop constraint aoi_source_versions_source_key_check,
  drop constraint aoi_source_versions_check;
alter table public.aoi_source_versions
  add constraint aoi_source_versions_source_key_check
    check (source_key ~ '^[a-z][a-z0-9_]{0,62}$' and source_key <> 'unaided'),
  add constraint aoi_source_versions_check
    check (source_key = 'annotations_v2' or model_run_id is not null);

alter table public.study_protocol_entries
  drop constraint study_protocol_entries_presentation_mode_check;
alter table public.study_protocol_entries
  add constraint study_protocol_entries_presentation_mode_check
    check (presentation_mode ~ '^[a-z][a-z0-9_]{0,62}$');

-- 2. Catalogue videos record their exact bytes when they are ingested, so a
--    protocol can pin the asset it serves without re-reading the file.
alter table public.videos
  add column byte_sha256 text
    constraint videos_byte_sha256_check check (byte_sha256 ~ '^[0-9a-f]{64}$'),
  add column byte_size bigint
    constraint videos_byte_size_check check (byte_size > 0);

-- 3. Runtime RPCs and triggers treat every published protocol as a mixed run.
do $$
declare
  function_row record;
  definition text;
  frozen_gate constant text :=
    'in (''focused_3mode_60_v1'', ''focused_3mode_60_v2'', ''focused_3mode_60_v3'', ''focused_3mode_60_v4'')';
  published_gate constant text :=
    'in (select published.protocol_key from public.study_protocol_versions published)';
  rewritten int := 0;
begin
  for function_row in
    select procedures.oid
    from pg_catalog.pg_proc procedures
    join pg_catalog.pg_namespace namespaces
      on namespaces.oid = procedures.pronamespace
    where namespaces.nspname = 'public'
      and procedures.proname in (
        'append_study_interaction_v2',
        'confirm_serve_exposure_v1',
        'enforce_annotation_only_study_user',
        'enforce_study_rpc_family',
        'materialize_assignment_serve_v1',
        'submit_judgment_v2'
      )
  loop
    definition := pg_catalog.pg_get_functiondef(function_row.oid);
    if (pg_catalog.length(definition)
        - pg_catalog.length(pg_catalog.replace(definition, frozen_gate, '')))
       / pg_catalog.length(frozen_gate) <> 1 then
      raise exception 'function % does not contain exactly one protocol gate',
        function_row.oid::regprocedure;
    end if;
    execute pg_catalog.replace(definition, frozen_gate, published_gate);
    rewritten := rewritten + 1;
  end loop;
  if rewritten <> 6 then
    raise exception 'rewrote % protocol gates, expected 6', rewritten;
  end if;
end $$;

-- 4. Allocation for published protocols: the same rotation as the frozen
--    protocols (alternate settings, then cycle through the schedules), without
--    the pinned hashes.
create function public.bootstrap_published_run_v1(
  p_display_name text,
  p_device_class text,
  p_is_test boolean,
  p_protocol_key text
) returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_protocol public.study_protocol_versions%rowtype;
  v_allocation bigint;
  v_setting smallint;
  v_schedule_id smallint;
  v_feedback_cohort constant text := 'trained';
  v_feedback_count constant smallint := 9;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;
  if exists (select 1 from public.users where id = v_user) then
    return jsonb_build_object('created', false);
  end if;

  select * into v_protocol
  from public.study_protocol_versions
  where protocol_key = p_protocol_key
  order by epoch desc
  limit 1;
  if not found then
    raise exception 'study protocol % is not published', p_protocol_key;
  end if;

  update public.study_protocol_allocators
  set next_allocation = next_allocation + 1
  where protocol_version_id = v_protocol.id
    and is_test = p_is_test
  returning next_allocation - 1 into v_allocation;
  if not found then
    raise exception '% allocator is unavailable', p_protocol_key;
  end if;

  v_setting := (v_allocation % 2)::smallint + 1;
  v_schedule_id := ((v_allocation / 2) % v_protocol.schedule_count)::smallint;

  insert into public.users (
    id, display_name, order_seed, device_class, is_test, aoi_source,
    study_setting, study_cohort, study_allocation_method, protocol_key,
    allocation_flag_key, allocation_flag_value, feedback_count, started_at
  ) values (
    v_user, p_display_name, v_protocol.schedule_seed, p_device_class, p_is_test,
    null, v_setting, v_feedback_cohort, 'configured', p_protocol_key,
    'study-aoi-source', p_protocol_key, v_feedback_count, now()
  );

  insert into public.study_runs (
    user_id, protocol_version_id, setting, schedule_id,
    feedback_cohort, feedback_count
  ) values (
    v_user, v_protocol.id, v_setting, v_schedule_id,
    v_feedback_cohort, v_feedback_count
  );

  insert into public.assignments (
    user_id, family_id, video_id, position, aided, condition, aoi_source,
    study_protocol_entry_id
  )
  select
    v_user, entries.family_id, assets.video_id, entries.position,
    entries.presentation_mode <> 'unaided', entries.condition, null, entries.id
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

create or replace function public.bootstrap_mixed_run_v2(
  p_display_name text,
  p_device_class text,
  p_is_test boolean,
  p_hint_presentation text,
  p_hint_flag_value text,
  p_hint_allocation_method text,
  p_protocol_key text default 'focused_3mode_60_v1'
) returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_result jsonb;
begin
  perform public.validate_hint_presentation_allocation_v1(
    p_hint_presentation,
    p_hint_flag_value,
    p_hint_allocation_method
  );

  if p_protocol_key in (
    'focused_3mode_60_v1', 'focused_3mode_60_v2',
    'focused_3mode_60_v3', 'focused_3mode_60_v4'
  ) then
    v_result := public.bootstrap_mixed_run_v1(
      p_display_name => p_display_name,
      p_device_class => p_device_class,
      p_is_test => p_is_test,
      p_protocol_key => p_protocol_key
    );
  else
    v_result := public.bootstrap_published_run_v1(
      p_display_name, p_device_class, p_is_test, p_protocol_key
    );
  end if;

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

-- 5. Generic publication. The bundle is built and validated by
--    study/scripts/add-model.ts:
--
--   {
--     "protocol_key": "model_v4_only",
--     "schedule_seed": 20260719,
--     "source": {
--       "source_key": "model_v4",
--       "dataset_version": "...",
--       "model_run_id": "...",
--       "selection_policy": "...",
--       "aois": {"<family slug>/<variant>": [{"label", "x", "y", "w", "h", "t0_ms", "t1_ms"}]}
--     },
--     "schedules": [{"setting", "schedule_id", "position", "family_slug",
--                    "condition", "presentation_mode"}]
--   }
--
-- Publishing is immutable and idempotent: the same bundle returns
-- created=false, a different bundle under an existing key is rejected.
create function public.publish_study_protocol_v1(p_bundle jsonb)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog
as $$
declare
  v_protocol_key text := p_bundle ->> 'protocol_key';
  v_source jsonb := p_bundle -> 'source';
  v_source_key text := p_bundle -> 'source' ->> 'source_key';
  v_bundle_sha256 text :=
    encode(extensions.digest(p_bundle::text, 'sha256'), 'hex');
  v_source_sha256 text :=
    encode(extensions.digest((p_bundle -> 'source')::text, 'sha256'), 'hex');
  v_schedule_count int;
  v_schedule_bank_sha256 text;
  v_existing public.study_protocol_versions%rowtype;
  v_source_row public.aoi_source_versions%rowtype;
  v_protocol_id uuid;
  v_problem text;
  v_assets int;
  v_evidence int;
  v_entries int;
begin
  if jsonb_typeof(p_bundle) <> 'object'
     or v_protocol_key is null
     or v_protocol_key !~ '^[a-z][a-z0-9_]{0,62}$' then
    raise exception 'protocol_key must match ^[a-z][a-z0-9_]{0,62}$';
  end if;
  if v_protocol_key like 'focused\_3mode\_60\_v%' then
    raise exception 'protocol key % is reserved for the frozen study protocols', v_protocol_key;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('publish:' || v_protocol_key, 0));

  select * into v_existing
  from public.study_protocol_versions
  where protocol_key = v_protocol_key
  order by epoch desc
  limit 1;
  if found then
    if v_existing.protocol_manifest_sha256 = v_bundle_sha256 then
      return jsonb_build_object(
        'created', false, 'protocolVersionId', v_existing.id
      );
    end if;
    raise exception 'protocol % is already published with different content; use a new protocol key',
      v_protocol_key;
  end if;

  if jsonb_typeof(v_source) is distinct from 'object'
     or v_source_key is null
     or v_source_key !~ '^[a-z][a-z0-9_]{0,62}$'
     or v_source_key = 'unaided' then
    raise exception 'source.source_key must match ^[a-z][a-z0-9_]{0,62}$ and not be "unaided"';
  end if;
  if coalesce(v_source ->> 'dataset_version', '') = ''
     or coalesce(v_source ->> 'model_run_id', '') = ''
     or coalesce(v_source ->> 'selection_policy', '') = ''
     or jsonb_typeof(v_source -> 'aois') is distinct from 'object' then
    raise exception 'source needs dataset_version, model_run_id, selection_policy and an aois object';
  end if;
  if jsonb_typeof(p_bundle -> 'schedule_seed') is distinct from 'number'
     or jsonb_typeof(p_bundle -> 'schedules') is distinct from 'array' then
    raise exception 'bundle needs a numeric schedule_seed and a schedules array';
  end if;

  create temporary table pg_temp.published_schedule on commit drop as
  select
    (entry ->> 'setting')::smallint as setting,
    (entry ->> 'schedule_id')::smallint as schedule_id,
    (entry ->> 'position')::smallint as position,
    entry ->> 'family_slug' as family_slug,
    entry ->> 'condition' as condition,
    entry ->> 'presentation_mode' as presentation_mode,
    (entry ->> 'family_slug') || '/' || (entry ->> 'condition') as clip_key
  from jsonb_array_elements(p_bundle -> 'schedules') as rows(entry);

  select count(distinct schedule_id) into v_schedule_count
  from pg_temp.published_schedule;
  select case
    when v_schedule_count = 0 then 'the bank has no schedules'
    when exists (
      select 1 from pg_temp.published_schedule
      where setting is null or setting not in (1, 2)
        or schedule_id is null or schedule_id < 0 or schedule_id >= v_schedule_count
        or position is null or position not between 1 and 60
        or family_slug is null or condition is null
        or presentation_mode is null
        or presentation_mode not in ('unaided', v_source_key)
    ) then 'a schedule row is malformed or uses an unknown presentation mode'
    when (
      select count(*) from pg_temp.published_schedule
    ) <> 2 * v_schedule_count * 60
      then 'schedules must hold 60 positions for every schedule of both settings'
  end into v_problem;
  if v_problem is not null then
    raise exception 'invalid schedule bank: %', v_problem;
  end if;

  select string_agg(missing.clip_key, ', ') into v_problem
  from (
    select distinct schedule.clip_key
    from pg_temp.published_schedule schedule
    left join public.video_families families
      on families.slug = schedule.family_slug
    left join public.videos videos
      on videos.family_id = families.id
      and videos.variant = schedule.condition
    where videos.byte_sha256 is null
    order by schedule.clip_key
    limit 10
  ) missing;
  if v_problem is not null then
    raise exception 'scheduled clips are not in the video catalogue (ingest them first): %', v_problem;
  end if;

  select string_agg(missing.clip_key, ', ') into v_problem
  from (
    select distinct schedule.clip_key
    from pg_temp.published_schedule schedule
    where schedule.presentation_mode <> 'unaided'
      and (
        jsonb_typeof(v_source -> 'aois' -> schedule.clip_key) is distinct from 'array'
        or jsonb_array_length(v_source -> 'aois' -> schedule.clip_key) not between 1 and 3
      )
    order by schedule.clip_key
    limit 10
  ) missing;
  if v_problem is not null then
    raise exception 'aided clips need 1 to 3 regions: %', v_problem;
  end if;

  select encode(extensions.digest(
    'setting,schedule_id,position,family_slug,condition,presentation_mode' || E'\n' ||
    string_agg(
      setting || ',' || schedule_id || ',' || position || ',' || family_slug
        || ',' || condition || ',' || presentation_mode,
      E'\n' order by setting, schedule_id, position
    ) || E'\n', 'sha256'), 'hex')
  into v_schedule_bank_sha256
  from pg_temp.published_schedule;

  select * into v_source_row
  from public.aoi_source_versions
  where source_key = v_source_key
    and dataset_version = v_source ->> 'dataset_version';
  if found then
    if v_source_row.manifest_sha256 <> v_source_sha256 then
      raise exception 'source %/% already exists with different regions; use a new dataset_version',
        v_source_key, v_source ->> 'dataset_version';
    end if;
  else
    insert into public.aoi_source_versions (
      source_key, dataset_version, manifest_sha256, model_run_id, selection_policy
    ) values (
      v_source_key,
      v_source ->> 'dataset_version',
      v_source_sha256,
      v_source ->> 'model_run_id',
      v_source ->> 'selection_policy'
    ) returning * into v_source_row;
  end if;

  insert into public.video_asset_versions (
    video_id, version_key, storage_path, byte_sha256, byte_size, duration_ms
  )
  select
    videos.id,
    v_protocol_key || '/' || clips.clip_key || '/' || videos.byte_sha256,
    videos.storage_path,
    videos.byte_sha256,
    videos.byte_size,
    videos.duration_ms
  from (
    select distinct clip_key, family_slug, condition from pg_temp.published_schedule
  ) clips
  join public.video_families families on families.slug = clips.family_slug
  join public.videos videos
    on videos.family_id = families.id
    and videos.variant = clips.condition;
  get diagnostics v_assets = row_count;

  insert into public.video_evidence_sets (
    video_asset_version_id, aoi_source_version_id,
    source_payload, served_payload,
    source_payload_sha256, served_payload_sha256,
    raw_region_count, served_region_count,
    selected_region_ids, dropped_region_ids, model_backfill_stratum
  )
  select
    assets.id,
    v_source_row.id,
    clips.payload,
    clips.payload,
    encode(extensions.digest(clips.payload::text, 'sha256'), 'hex'),
    encode(extensions.digest(clips.payload::text, 'sha256'), 'hex'),
    jsonb_array_length(clips.payload),
    jsonb_array_length(clips.payload),
    (
      select jsonb_agg(
        encode(extensions.digest(
          clips.clip_key || '|' || (region.ordinality - 1) || '|' || region.value::text,
          'sha256'), 'hex')
        order by region.ordinality)
      from jsonb_array_elements(clips.payload) with ordinality as region(value, ordinality)
    ),
    '[]'::jsonb,
    null
  from (
    select distinct clip_key, v_source -> 'aois' -> clip_key as payload
    from pg_temp.published_schedule
    where presentation_mode <> 'unaided'
  ) clips
  join public.video_asset_versions assets
    on starts_with(assets.version_key, v_protocol_key || '/' || clips.clip_key || '/');
  get diagnostics v_evidence = row_count;

  insert into public.study_protocol_versions (
    protocol_key, epoch, schedule_seed, schedule_count, schedule_bank_sha256,
    protocol_manifest_sha256, annotations_source_version_id, model_source_version_id
  ) values (
    v_protocol_key, 1, (p_bundle ->> 'schedule_seed')::bigint, v_schedule_count,
    v_schedule_bank_sha256, v_bundle_sha256, null, v_source_row.id
  ) returning id into v_protocol_id;

  insert into public.study_protocol_entries (
    protocol_version_id, setting, schedule_id, position, family_id,
    video_asset_version_id, condition, presentation_mode, evidence_set_id
  )
  select
    v_protocol_id,
    schedule.setting,
    schedule.schedule_id,
    schedule.position,
    assets_video.family_id,
    assets.id,
    schedule.condition,
    schedule.presentation_mode,
    case when schedule.presentation_mode = 'unaided' then null else evidence.id end
  from pg_temp.published_schedule schedule
  join public.video_asset_versions assets
    on starts_with(assets.version_key, v_protocol_key || '/' || schedule.clip_key || '/')
  join public.videos assets_video on assets_video.id = assets.video_id
  left join public.video_evidence_sets evidence
    on evidence.video_asset_version_id = assets.id
    and evidence.aoi_source_version_id = v_source_row.id;
  get diagnostics v_entries = row_count;

  insert into public.study_protocol_allocators (protocol_version_id, is_test)
  values (v_protocol_id, false), (v_protocol_id, true);

  return jsonb_build_object(
    'created', true,
    'protocolVersionId', v_protocol_id,
    'assets', v_assets,
    'evidenceSets', v_evidence,
    'protocolEntries', v_entries
  );
end;
$$;

revoke all on function public.bootstrap_published_run_v1(text, text, boolean, text)
  from public, anon, authenticated;
revoke all on function public.publish_study_protocol_v1(jsonb)
  from public, anon, authenticated;
grant execute on function public.bootstrap_published_run_v1(text, text, boolean, text)
  to service_role;
grant execute on function public.publish_study_protocol_v1(jsonb)
  to service_role;
