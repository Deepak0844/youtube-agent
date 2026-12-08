-- The director check is one more AI run per film. Only the seeded 400 moves: a limit the owner picked stays.
update settings set value = '500' where key = 'film.stop_inr' and value = '400';
