-- Removes the short-lived stage hiding (migration bpc_tournaments_hide_stages, 2026-12-20).
-- Restores the original read policies and function bodies, then drops the helpers and columns.
do $mig$
declare d text; n text;
begin
  d := pg_get_functiondef('public.tournament_standings_for_stage(uuid)'::regprocedure);
  n := replace(d, ' and not public.tournament_stage_standings_hidden(s.id))', ')');
  if n = d then raise exception 'standings_for_stage: pattern not found'; end if; execute n;

  d := pg_get_functiondef('public.tournament_wc_group_table(uuid)'::regprocedure);
  n := replace(d, ' and not public.tournament_stage_standings_hidden(p_stage_id)', '');
  if n = d then raise exception 'wc_group_table: pattern not found'; end if; execute n;

  d := pg_get_functiondef('public.tournament_my_matches()'::regprocedure);
  n := replace(d, ' and not public.tournament_stage_matches_hidden(s.id)', '');
  if n = d then raise exception 'my_matches: pattern not found'; end if; execute n;

  d := pg_get_functiondef('public.get_head_to_head_all(uuid,uuid)'::regprocedure);
  n := replace(d, ' and not public.tournament_stage_matches_hidden(m.stage_id)', '');
  if n = d then raise exception 'h2h: pattern not found'; end if; execute n;

  d := pg_get_functiondef('public.get_player_alltime(uuid)'::regprocedure);
  n := replace(d, ' and not public.tournament_stage_matches_hidden(m.stage_id)', '');
  if n = d then raise exception 'alltime: pattern not found'; end if; execute n;
end $mig$;

drop policy if exists tournament_matches_view on public.tournament_matches;
create policy tournament_matches_view on public.tournament_matches for select to authenticated
  using (public.tournament_can_view(tournament_id));
drop policy if exists tournament_standings_view on public.tournament_standings_snapshots;
create policy tournament_standings_view on public.tournament_standings_snapshots for select to authenticated
  using (public.tournament_can_view(tournament_id));

drop function if exists public.tournament_admin_set_stage_visibility(uuid,boolean,boolean);
drop function if exists public.tournament_stage_matches_hidden(uuid);
drop function if exists public.tournament_stage_standings_hidden(uuid);
alter table public.tournament_stages drop column if exists hide_matches, drop column if exists hide_standings;
