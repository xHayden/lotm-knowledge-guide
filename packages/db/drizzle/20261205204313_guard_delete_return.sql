-- The published-row guards fire BEFORE UPDATE OR DELETE and ended with
-- `return new`. On DELETE, NEW is null, and a BEFORE row trigger that returns
-- null silently skips the operation: deleting any unpublished row reported
-- success and kept the row. Return OLD for DELETE so unpublished rows delete,
-- and keep raising for published ones exactly as before.
create or replace function knowledge.prevent_published_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.publication_state = 'published' then
    raise exception using
      errcode = '55000',
      message = 'SPOILER_GUARD_PUBLISHED_ROWS_ARE_IMMUTABLE';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;
--> statement-breakpoint

create or replace function knowledge.prevent_published_asset_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.visibility_state = 'published' then
    raise exception using
      errcode = '55000',
      message = 'SPOILER_GUARD_PUBLISHED_IMAGES_ARE_IMMUTABLE';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;
