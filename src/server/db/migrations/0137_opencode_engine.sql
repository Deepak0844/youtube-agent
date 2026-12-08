-- OpenCode as a second film engine (ADR 0016). Both steps stay on Claude Code until the owner picks otherwise. Reseeding never
-- overwrites an edit.
insert into settings (key, value, updated_by) values
  ('engine.research_runner', '"claude_code"', 'system'),
  ('engine.build_runner', '"claude_code"', 'system'),
  ('engine.opencode_research_model', '"opencode/big-pickle"', 'system'),
  ('engine.opencode_build_model', '"opencode/mimo-v2.6-flash-free"', 'system'),
  ('engine.opencode_path', '""', 'system'),
  ('engine.opencode_sees_pictures', '{}', 'system')
on conflict (key) do nothing;
