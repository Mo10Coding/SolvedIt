# SolvedIt

**Someone has solved it before.**

SolvedIt helps people find practical solutions to everyday problems through real experiences from the community.

Search combines the SolvedIt community feed with existing answered posts from the Stack Exchange Network. Search Reddit opens Reddit’s own results for the same query. External answer previews link to the original answer and its author.

## Features

- Search and browse community problems by category.
- Share a problem or contribute a solution with a Supabase account.
- Report whether a solution worked for you.
- Rank solutions with the Wilson lower confidence bound, so a handful of votes do not automatically outrank a solution with stronger evidence.
- Store profiles, problems, solutions, and feedback in Supabase PostgreSQL with Row Level Security.

## Run locally

1. Install dependencies with npm install.
2. Copy .env.example to .env.local and set your Supabase project URL and anon key.
3. Apply supabase/migrations/001_initial_schema.sql in the Supabase SQL Editor.
4. Start the app with npm run dev.

The database setup creates the tables, profile trigger, indexes, and RLS policies. Only the public anon key belongs in the browser; never use a service-role key in this app.
