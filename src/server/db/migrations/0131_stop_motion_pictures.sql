-- Stop-motion films draw every puppet and set as a picture with the image model (OpenAI, the owner's saved key). One row holds the
-- price CEILING of one picture: it is what each picture is reserved at and counted as, whatever the real bill is (OpenAI's current
-- image models are priced per token, so no per-image figure exists to copy). 250000 micro-USD = $0.25, the figure the owner agreed to
-- plan around; the nearest published price (a high-quality 1536x1024 picture) is about $0.165. Off until the owner switches it on.
insert into media_providers (id, kind, label, word_timings, local, price) values
  ('openai_puppet', 'image', 'Stop-motion pictures (OpenAI)', null, false, '{"unit":"per_image","microUsd":250000}')
on conflict (id) do nothing;
