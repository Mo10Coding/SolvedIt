-- SolvedIt: public community knowledge, with authors controlling their own contributions.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Community member',
  created_at timestamptz not null default now()
);

create table if not exists public.problems (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 8 and 140),
  body text not null check (char_length(body) between 20 and 4000),
  category text not null check (category in ('Technology', 'Education', 'Careers', 'Everyday life')),
  created_at timestamptz not null default now()
);

create table if not exists public.solutions (
  id uuid primary key default gen_random_uuid(),
  problem_id uuid not null references public.problems(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 20 and 4000),
  created_at timestamptz not null default now()
);

create table if not exists public.solution_feedback (
  id uuid primary key default gen_random_uuid(),
  solution_id uuid not null references public.solutions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  worked boolean not null,
  created_at timestamptz not null default now(),
  unique (solution_id, user_id)
);

create index if not exists problems_category_created_idx on public.problems (category, created_at desc);
create index if not exists solutions_problem_created_idx on public.solutions (problem_id, created_at desc);
create index if not exists solution_feedback_solution_idx on public.solution_feedback (solution_id);

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), 'Community member')
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
  after insert on auth.users
  for each row execute procedure public.create_profile_for_new_user();

alter table public.profiles enable row level security;
alter table public.problems enable row level security;
alter table public.solutions enable row level security;
alter table public.solution_feedback enable row level security;

drop policy if exists "Profiles are publicly readable" on public.profiles;
create policy "Profiles are publicly readable" on public.profiles for select using (true);
drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile" on public.profiles for update to authenticated
  using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "Problems are publicly readable" on public.problems;
create policy "Problems are publicly readable" on public.problems for select using (true);
drop policy if exists "Signed-in users can create problems" on public.problems;
create policy "Signed-in users can create problems" on public.problems for insert to authenticated
  with check (auth.uid() = author_id);
drop policy if exists "Authors can update their own problems" on public.problems;
create policy "Authors can update their own problems" on public.problems for update to authenticated
  using (auth.uid() = author_id) with check (auth.uid() = author_id);
drop policy if exists "Authors can delete their own problems" on public.problems;
create policy "Authors can delete their own problems" on public.problems for delete to authenticated
  using (auth.uid() = author_id);

drop policy if exists "Solutions are publicly readable" on public.solutions;
create policy "Solutions are publicly readable" on public.solutions for select using (true);
drop policy if exists "Signed-in users can add solutions" on public.solutions;
create policy "Signed-in users can add solutions" on public.solutions for insert to authenticated
  with check (auth.uid() = author_id);
drop policy if exists "Authors can update their own solutions" on public.solutions;
create policy "Authors can update their own solutions" on public.solutions for update to authenticated
  using (auth.uid() = author_id) with check (auth.uid() = author_id);
drop policy if exists "Authors can delete their own solutions" on public.solutions;
create policy "Authors can delete their own solutions" on public.solutions for delete to authenticated
  using (auth.uid() = author_id);

drop policy if exists "Feedback is publicly readable" on public.solution_feedback;
create policy "Feedback is publicly readable" on public.solution_feedback for select using (true);
drop policy if exists "Users can respond once per solution" on public.solution_feedback;
create policy "Users can respond once per solution" on public.solution_feedback for insert to authenticated
  with check (auth.uid() = user_id);
drop policy if exists "Users can change their own response" on public.solution_feedback;
create policy "Users can change their own response" on public.solution_feedback for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users can remove their own response" on public.solution_feedback;
create policy "Users can remove their own response" on public.solution_feedback for delete to authenticated
  using (auth.uid() = user_id);

grant usage on schema public to anon, authenticated;
grant select on public.profiles, public.problems, public.solutions, public.solution_feedback to anon, authenticated;
grant insert, update, delete on public.profiles, public.problems, public.solutions, public.solution_feedback to authenticated;
