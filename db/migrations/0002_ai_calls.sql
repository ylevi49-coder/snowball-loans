-- How many times each person used the AI on each day. Kept here so that a restart doesn't start the count over.
create table ai_calls (
  user_id text not null references users (id) on delete cascade,
  day date not null,
  calls integer not null,
  primary key (user_id, day)
);
