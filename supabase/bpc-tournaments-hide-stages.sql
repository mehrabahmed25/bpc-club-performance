-- Hide a stage's matches and/or standings from players.
-- Admins and tournament managers (tournament_is_admin) always see everything.
-- Enforced in the database: the tournament_matches read policy, the standings
-- functions, the player's own fixture list (and the notifications built on it),
-- and the Head to Head / all-time profile totals all skip a hidden stage for players.

alter table public.tournament_stages
  add column if not exists hide_matches boolean not null default false,
  add column if not exists hide_standings boolean not null default false;

create or replace function public.tournament_stage_matches_hidden(p_stage_id uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from public.tournament_stages s where s.id=p_stage_id and s.hide_matches)
         and not public.tournament_is_admin();
$$;
create or replace function public.tournament_stage_standings_hidden(p_stage_id uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from public.tournament_stages s where s.id=p_stage_id and s.hide_standings)
         and not public.tournament_is_admin();
$$;
grant execute on function public.tournament_stage_matches_hidden(uuid) to authenticated, anon;
grant execute on function public.tournament_stage_standings_hidden(uuid) to authenticated, anon;

-- Admin switch. Pass null to leave a part as it is.
create or replace function public.tournament_admin_set_stage_visibility(
  p_stage_id uuid, p_hide_matches boolean default null, p_hide_standings boolean default null
) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_s public.tournament_stages%rowtype;
begin
  if not public.tournament_is_admin() then raise exception 'Administrator permission required'; end if;
  select * into v_s from public.tournament_stages where id=p_stage_id for update;
  if not found then raise exception 'Stage not found'; end if;
  update public.tournament_stages
     set hide_matches=coalesce(p_hide_matches,hide_matches),
         hide_standings=coalesce(p_hide_standings,hide_standings)
   where id=p_stage_id;
  insert into public.tournament_audit_logs(tournament_id,actor_user_id,action,entity_type,entity_id,details_json)
  values (v_s.tournament_id,auth.uid(),'stage_visibility_set','stage',p_stage_id::text,
          jsonb_build_object('hide_matches',coalesce(p_hide_matches,v_s.hide_matches),'hide_standings',coalesce(p_hide_standings,v_s.hide_standings)));
end $$;
revoke all on function public.tournament_admin_set_stage_visibility(uuid,boolean,boolean) from public, anon;
grant execute on function public.tournament_admin_set_stage_visibility(uuid,boolean,boolean) to authenticated;

-- Read policies
drop policy if exists tournament_matches_view on public.tournament_matches;
create policy tournament_matches_view on public.tournament_matches for select to authenticated
  using (public.tournament_can_view(tournament_id) and not public.tournament_stage_matches_hidden(stage_id));
drop policy if exists tournament_standings_view on public.tournament_standings_snapshots;
create policy tournament_standings_view on public.tournament_standings_snapshots for select to authenticated
  using (public.tournament_can_view(tournament_id) and (stage_id is null or not public.tournament_stage_standings_hidden(stage_id)));

-- Security-definer readers: patch the live definitions in place (each replacement must hit).
do $mig$
declare d text; n text;
begin
  -- standings for a stage
  d := pg_get_functiondef('public.tournament_standings_for_stage(uuid)'::regprocedure);
  n := replace(d, 'where s.id=p_stage_id and public.tournament_can_view(s.tournament_id))',
                  'where s.id=p_stage_id and public.tournament_can_view(s.tournament_id) and not public.tournament_stage_standings_hidden(s.id))');
  if n = d then raise exception 'standings_for_stage: pattern not found'; end if; execute n;

  -- World Cup group tables (also used by tournament_wc_advance, which runs as an admin)
  d := pg_get_functiondef('public.tournament_wc_group_table(uuid)'::regprocedure);
  n := replace(d, 'where se.stage_id = p_stage_id and se.entry_status in (''active'',''qualified'',''eliminated'')',
                  'where se.stage_id = p_stage_id and se.entry_status in (''active'',''qualified'',''eliminated'') and not public.tournament_stage_standings_hidden(p_stage_id)');
  if n = d then raise exception 'wc_group_table: pattern not found'; end if; execute n;

  -- a player's own fixtures (dashboard, notifications)
  d := pg_get_functiondef('public.tournament_my_matches()'::regprocedure);
  n := replace(d, 'join public.tournament_stages s on s.id=b.stage_id',
                  'join public.tournament_stages s on s.id=b.stage_id and not public.tournament_stage_matches_hidden(s.id)');
  if n = d then raise exception 'my_matches: pattern not found'; end if; execute n;

  -- Head to Head and all-time profile totals
  d := pg_get_functiondef('public.get_head_to_head_all(uuid,uuid)'::regprocedure);
  n := replace(d, 'where p_a <> p_b and m.status in (''approved'',''completed'')',
                  'where p_a <> p_b and not public.tournament_stage_matches_hidden(m.stage_id) and m.status in (''approved'',''completed'')');
  n := replace(n, 'where p_a <> p_b and bd.status = ''approved''',
                  'where p_a <> p_b and not public.tournament_stage_matches_hidden(m.stage_id) and bd.status = ''approved''');
  if n = d then raise exception 'h2h: pattern not found'; end if; execute n;

  d := pg_get_functiondef('public.get_player_alltime(uuid)'::regprocedure);
  n := replace(d, 'where p.user_id is not null and m.status in (''approved'',''completed'')',
                  'where p.user_id is not null and not public.tournament_stage_matches_hidden(m.stage_id) and m.status in (''approved'',''completed'')');
  n := replace(n, 'where p.user_id is not null and bd.status = ''approved''',
                  'where p.user_id is not null and not public.tournament_stage_matches_hidden(m.stage_id) and bd.status = ''approved''');
  if n = d then raise exception 'alltime: pattern not found'; end if; execute n;
end $mig$;
