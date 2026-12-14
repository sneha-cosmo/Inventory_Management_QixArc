begin;

-- Fail before changing any data if existing root names need a decision.
lock table public.categories, public.items in share row exclusive mode;
do $$
begin
  if exists (
    select 1 from public.categories
    group by lower(regexp_replace(name, '^[[:space:]]+|[[:space:]]+$', '', 'g'))
    having count(*) > 1
  ) then
    raise exception 'Category hierarchy preflight: duplicate root names require review';
  end if;
  if exists (
    select 1 from public.categories
    where char_length(regexp_replace(name, '^[[:space:]]+|[[:space:]]+$', '', 'g')) not between 1 and 100
  ) then
    raise exception 'Category hierarchy preflight: invalid root names require review';
  end if;
end $$;

alter table public.categories
  add column parent_id text references public.categories(id) on delete restrict,
  add column description text,
  add column active boolean not null default true,
  add column updated_at timestamptz not null default now(),
  add constraint category_not_own_parent check (id is distinct from parent_id),
  add constraint category_name_length
    check (char_length(regexp_replace(name, '^[[:space:]]+|[[:space:]]+$', '', 'g')) between 1 and 100),
  add constraint category_description_length check (char_length(description) <= 500),
  add constraint category_id_parent_unique unique (id, parent_id);

create unique index categories_root_name_unique on public.categories
  (lower(regexp_replace(name, '^[[:space:]]+|[[:space:]]+$', '', 'g'))) where parent_id is null;
create unique index categories_sibling_name_unique on public.categories
  (parent_id, lower(regexp_replace(name, '^[[:space:]]+|[[:space:]]+$', '', 'g'))) where parent_id is not null;

alter table public.items
  drop constraint items_category_id_fkey,
  add constraint items_category_id_fkey foreign key (category_id) references public.categories(id) on delete restrict,
  add column subcategory_id text,
  add constraint items_subcategory_needs_category check (subcategory_id is null or category_id is not null),
  add constraint items_subcategory_matches_category foreign key (subcategory_id, category_id)
    references public.categories(id, parent_id) on update restrict on delete restrict;
create index items_category_id_idx on public.items (category_id);
create index items_subcategory_category_idx on public.items (subcategory_id, category_id) where subcategory_id is not null;

create function public.guard_item_category_hierarchy() returns trigger
language plpgsql set search_path = '' as $$
declare parent public.categories%rowtype;
begin
  if tg_op = 'UPDATE' then
    if (old.parent_id is null) <> (new.parent_id is null) then
      raise exception 'categories.invalidParent' using errcode = '23514';
    end if;
    if old.parent_id is distinct from new.parent_id and exists (
      select 1 from public.items where subcategory_id = old.id
    ) then
      raise exception 'categories.referenced' using errcode = '23503';
    end if;
    new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
  else
    new.updated_at := clock_timestamp();
  end if;
  if new.parent_id is not null then
    select * into parent from public.categories where id = new.parent_id for share;
    if not found or parent.parent_id is not null or new.parent_id = new.id then
      raise exception 'categories.invalidParent' using errcode = '23514';
    end if;
    if not parent.active then
      if tg_op = 'INSERT' then
        raise exception 'categories.invalidParent' using errcode = '23514';
      elsif old.parent_id is distinct from new.parent_id then
        raise exception 'categories.invalidParent' using errcode = '23514';
      end if;
    end if;
  end if;
  return new;
end $$;

create trigger categories_guard_hierarchy before insert or update on public.categories
  for each row execute function public.guard_item_category_hierarchy();

create function public.guard_item_classification() returns trigger
language plpgsql set search_path = '' as $$
declare root public.categories%rowtype;
        child public.categories%rowtype;
begin
  if tg_op = 'UPDATE' then
    if old.category_id is not distinct from new.category_id and old.subcategory_id is not distinct from new.subcategory_id then
      return new;
    end if;
  end if;
  if new.category_id is null and new.subcategory_id is null then return new; end if;
  -- Share locks coordinate new assignments with archive and parent updates.
  select * into root from public.categories where id = new.category_id for share;
  if not found or root.parent_id is not null then
    raise exception 'categories.invalidClassification' using errcode = '23514';
  end if;
  if not root.active then
    raise exception 'categories.inactiveSelection' using errcode = '23514';
  end if;
  if new.subcategory_id is not null then
    select * into child from public.categories where id = new.subcategory_id for share;
    if not found or child.parent_id is distinct from root.id then
      raise exception 'categories.invalidClassification' using errcode = '23514';
    end if;
    if not child.active then
      raise exception 'categories.inactiveSelection' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;

create trigger items_guard_classification before insert or update of category_id, subcategory_id on public.items
  for each row execute function public.guard_item_classification();

drop policy "master write" on public.categories;
create policy "category insert" on public.categories for insert to authenticated
  with check (public.app_role() in ('admin','inventory_manager'));
create policy "category update" on public.categories for update to authenticated
  using (public.app_role() in ('admin','inventory_manager'))
  with check (public.app_role() in ('admin','inventory_manager'));
revoke delete on public.categories from authenticated;

create function public.save_item_category(
  p_id text, p_name text, p_parent_id text, p_description text, p_active boolean,
  p_editing boolean, p_expected_updated_at timestamptz
) returns public.categories
language plpgsql security invoker set search_path = '' as $$
declare saved public.categories%rowtype;
        clean_name text := regexp_replace(p_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
        clean_description text := nullif(regexp_replace(p_description, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
begin
  if coalesce(public.app_role(), '') not in ('admin','inventory_manager') then
    raise exception 'categories.permissionDenied' using errcode = '42501';
  end if;
  if clean_name is null or char_length(clean_name) not between 1 and 100 then
    raise exception 'categories.invalidName' using errcode = '23514';
  end if;
  if char_length(clean_description) > 500 then
    raise exception 'categories.invalidDescription' using errcode = '23514';
  end if;
  if p_editing then
    update public.categories set name = clean_name, parent_id = p_parent_id,
      description = clean_description, active = p_active
      where id = p_id and updated_at = p_expected_updated_at
      returning * into saved;
    if not found then raise exception 'categories.stale' using errcode = '40001'; end if;
  else
    insert into public.categories (id, name, parent_id, description, active)
      values (p_id, clean_name, p_parent_id, clean_description, p_active)
      returning * into saved;
  end if;
  return saved;
exception when unique_violation then
  raise exception 'categories.duplicate' using errcode = '23505';
end $$;

create function public.set_item_classification(
  p_id text, p_category_id text, p_subcategory_id text,
  p_previous_category_id text, p_previous_subcategory_id text
) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if coalesce(public.app_role(), '') not in ('admin','inventory_manager') then
    raise exception 'categories.permissionDenied' using errcode = '42501';
  end if;
  update public.items set category_id = p_category_id, subcategory_id = p_subcategory_id
    where id = p_id and category_id is not distinct from p_previous_category_id
      and subcategory_id is not distinct from p_previous_subcategory_id;
  if not found then raise exception 'categories.stale' using errcode = '40001'; end if;
end $$;

revoke execute on function public.guard_item_category_hierarchy(), public.guard_item_classification() from public, anon, authenticated;
revoke execute on function public.save_item_category(text,text,text,text,boolean,boolean,timestamptz),
  public.set_item_classification(text,text,text,text,text) from public, anon;
grant execute on function public.save_item_category(text,text,text,text,boolean,boolean,timestamptz),
  public.set_item_classification(text,text,text,text,text) to authenticated;

commit;
