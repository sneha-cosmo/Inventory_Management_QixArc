-- Run on a disposable migrated Supabase database. All fixtures roll back.
begin;
insert into auth.users (id, email) values
  ('8a22f101-71de-48a0-8d83-83211445ec01', 'category-manager@example.test'),
  ('8a22f101-71de-48a0-8d83-83211445ec02', 'category-viewer@example.test');
insert into public.staff (id, name, email, role) values
  ('8a22f101-71de-48a0-8d83-83211445ec01', 'Test Manager', 'category-manager@example.test', 'inventory_manager'),
  ('8a22f101-71de-48a0-8d83-83211445ec02', 'Test Viewer', 'category-viewer@example.test', 'viewer');
insert into public.warehouses (id, name) values ('hierarchy-test-warehouse', 'Hierarchy Fixture Warehouse');
insert into public.items (id, name, sku) values ('hierarchy-test-item', 'Hierarchy Fixture Item', 'HIERARCHY-FIXTURE-SKU');
insert into public.stock_levels (item_id, warehouse_id, quantity)
  values ('hierarchy-test-item', 'hierarchy-test-warehouse', 17);

set local role authenticated;
select set_config('request.jwt.claim.sub', '8a22f101-71de-48a0-8d83-83211445ec01', true);
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"8a22f101-71de-48a0-8d83-83211445ec01"}', true);
do $$
declare
  root public.categories%rowtype;
  child public.categories%rowtype;
begin
  root := public.save_item_category('hierarchy-test-root', 'Hierarchy Fixture Parent', null, 'Description', true, false, null);
  perform public.save_item_category('hierarchy-test-other', 'Hierarchy Fixture Other Parent', null, null, true, false, null);
  child := public.save_item_category('hierarchy-test-child', 'Fixture Child', root.id, null, true, false, null);
  perform public.save_item_category('hierarchy-test-other-child', 'Fixture Child', 'hierarchy-test-other', null, true, false, null);
  begin
    perform public.save_item_category('hierarchy-test-duplicate', ' fixture CHILD ', root.id, null, true, false, null);
    raise exception 'Accepted duplicate sibling name';
  exception when unique_violation then null; end;
  begin
    perform public.save_item_category('hierarchy-test-depth', 'Fixture Grandchild', child.id, null, true, false, null);
    raise exception 'Accepted third level';
  exception when check_violation then null; end;
  begin
    perform public.save_item_category('hierarchy-test-cycle', 'Cycle Fixture', 'hierarchy-test-cycle', null, true, false, null);
    raise exception 'Accepted self parent';
  exception when check_violation then null; end;
  begin
    perform public.set_item_classification('hierarchy-test-item', 'hierarchy-test-other', child.id, null, null);
    raise exception 'Accepted child of another root';
  exception when check_violation then null; end;

  perform public.set_item_classification('hierarchy-test-item', root.id, child.id, null, null);
  begin
    perform public.set_item_classification('hierarchy-test-item', root.id, null, null, null);
    raise exception 'Accepted stale item edit';
  exception when serialization_failure then null; end;
  begin
    perform public.save_item_category(child.id, child.name, 'hierarchy-test-other', null, true, true, child.updated_at);
    raise exception 'Moved referenced subcategory';
  exception when foreign_key_violation then null; end;
  perform public.save_item_category(root.id, root.name, null, root.description, false, true, root.updated_at);
  begin
    perform public.save_item_category(root.id, 'Stale name', null, null, true, true, root.updated_at);
    raise exception 'Accepted stale category edit';
  exception when serialization_failure then null; end;
  if not exists (select 1 from public.items where id = 'hierarchy-test-item' and category_id = root.id and subcategory_id = child.id) then
    raise exception 'Archiving changed an existing item link';
  end if;
  begin
    insert into public.items (id, name, sku, category_id, subcategory_id)
      values ('hierarchy-test-denied-item', 'Denied', 'HIERARCHY-DENIED-SKU', root.id, child.id);
    raise exception 'Accepted a new assignment to an archived parent';
  exception when check_violation then null; end;
  begin
    delete from public.categories where id = child.id;
    raise exception 'Authenticated manager could delete category data';
  exception when insufficient_privilege then null; end;
  if (select quantity from public.stock_levels where item_id = 'hierarchy-test-item') is distinct from 17 then
    raise exception 'Classification changed the fixture stock';
  end if;
end $$;

select set_config('request.jwt.claim.sub', '8a22f101-71de-48a0-8d83-83211445ec02', true);
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"8a22f101-71de-48a0-8d83-83211445ec02"}', true);
do $$
begin
  if not exists (select 1 from public.categories where id = 'hierarchy-test-child') then
    raise exception 'Staff viewer lost category read access';
  end if;
  begin
    perform public.save_item_category('hierarchy-test-forbidden', 'Forbidden', null, null, true, false, null);
    raise exception 'Viewer wrote a category';
  exception when insufficient_privilege then null; end;
  begin
    perform public.set_item_classification('hierarchy-test-item', null, null, null, null);
    raise exception 'Viewer changed classification';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$
begin
  begin
    delete from public.categories where id = 'hierarchy-test-child';
    raise exception 'Foreign key allowed deleting a referenced category';
  exception when foreign_key_violation then null; end;
end $$;
rollback;
