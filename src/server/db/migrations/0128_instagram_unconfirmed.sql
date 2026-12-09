-- Instagram accounts found through a Facebook login wait as 'unconfirmed' until the owner confirms them in Settings, as new
-- YouTube channels do: one login can bring in every Page-linked account, including ones the owner only helps manage.
alter table instagram_accounts drop constraint if exists instagram_accounts_status_check;
alter table instagram_accounts add constraint instagram_accounts_status_check check (status in ('ok', 'reconnect', 'disconnected', 'unconfirmed'));
