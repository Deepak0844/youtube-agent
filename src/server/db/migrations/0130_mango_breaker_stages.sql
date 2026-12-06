-- The circuit breaker watched draft, build and voice: build and voice belong to the removed routes. A Mango film's paid
-- steps are draft, look and render. A stored list that is still the old default moves to the new one (a list the owner
-- changed is left alone), and the breaker rows of the removed steps go.
update settings set value = '["draft", "look", "render"]'::jsonb
  where key = 'breaker.stages' and value = '["draft", "build", "voice"]'::jsonb;
delete from breakers where stage in ('build', 'voice');
