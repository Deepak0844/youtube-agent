-- Reference-channel metadata for idea framing inspiration (refreshed alongside research_watch).
alter table research_watch add column if not exists description text not null default '' check (char_length(description) <= 400);
alter table research_watch add column if not exists default_language text not null default '' check (char_length(default_language) <= 20);
