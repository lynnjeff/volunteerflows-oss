# Local Auth probe

Talks to a local `supabase start` only (fake data). URLs and keys are read from `supabase status` at run time. Run it once the stack has been up for about 10 seconds; the script waits for mail itself. Do not point it at a hosted project, and do not commit its output.

```bash
# from the repo root
supabase start
python3 tests/auth-probe/tests.py
supabase stop --no-backup
```

If your stack was started from another directory, set `SUPABASE_WORKDIR` to that directory. The script copies the current `src/` sign-in code into `.work/` (gitignored) so the tests always run the committed tree, not a stale copy.
