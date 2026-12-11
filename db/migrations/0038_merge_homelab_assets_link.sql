-- =============================================================================
-- Migration 0038: Merge F — Homelab Link (homelab_nodes <-> asset_items)
--
-- Links `homelab_nodes` to network-device assets in `asset_items` (`is_device = true`)
-- so each physical/virtual device is entered once in Assets & Items.
-- 1. Adds `homelab_nodes.asset_item_id` FK -> `asset_items(id)`.
-- 2. Matches existing `homelab_nodes` to `asset_items` by case-insensitive name
--    or IP address (`host(ip_address) = trim(lan_ip)`), flags matched assets
--    `is_device = true`, and populates missing `lan_ip`/`vlan`.
-- 3. Creates a new `asset_items` row (`is_device = true`) for any unmatched
--    `homelab_nodes` row and links `asset_item_id` idempotently.
-- Preserves `homelab_nodes.ingest_token_hash` and `/api/ingest/homelab`.
-- =============================================================================

alter table homelab_nodes
  add column if not exists asset_item_id uuid references asset_items(id) on delete set null;

create index if not exists homelab_nodes_asset_item_idx
  on homelab_nodes (asset_item_id)
  where archived_at is null;

do $$
declare
  rec record;
  v_ip text;
  v_vlan text;
  v_asset_id uuid;
begin
  for rec in
    select id, node_name, node_role, ip_address, meta, tags, created_at, updated_at, archived_at
    from homelab_nodes
    where asset_item_id is null
  loop
    v_ip := case when rec.ip_address is not null then host(rec.ip_address) else null end;
    v_vlan := nullif(trim(coalesce(rec.meta->>'vlan', '')), '');
    v_asset_id := null;

    -- 1. Try matching existing asset_items by exact IP first, then case-insensitive name
    if v_ip is not null then
      select id into v_asset_id
      from asset_items
      where archived_at is null
        and nullif(trim(coalesce(lan_ip, '')), '') = v_ip
      order by is_device desc, created_at asc
      limit 1;
    end if;

    if v_asset_id is null then
      select id into v_asset_id
      from asset_items
      where archived_at is null
        and lower(trim(name)) = lower(trim(rec.node_name))
      order by is_device desc, created_at asc
      limit 1;
    end if;

    if v_asset_id is not null then
      update asset_items
      set
        is_device = true,
        lan_ip = coalesce(nullif(trim(lan_ip), ''), v_ip),
        vlan = coalesce(nullif(trim(vlan), ''), v_vlan),
        meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('linkedHomelabNodeId', rec.id::text)
      where id = v_asset_id;
    else
      -- Check if already created by a prior run using meta.legacyHomelabNodeId
      select id into v_asset_id
      from asset_items
      where meta->>'legacyHomelabNodeId' = rec.id::text
      limit 1;

      if v_asset_id is null then
        insert into asset_items (
          scope,
          name,
          category,
          is_device,
          lan_ip,
          vlan,
          notes,
          status,
          source_legacy_table,
          meta,
          tags,
          created_at,
          updated_at,
          archived_at
        )
        values (
          'home',
          trim(rec.node_name),
          'Network and IT',
          true,
          v_ip,
          v_vlan,
          'Migrated from Homelab node (' || coalesce(rec.node_role, 'server') || ')',
          'active',
          'homelab_nodes',
          jsonb_build_object(
            'legacy_source', 'homelab_nodes',
            'legacyHomelabNodeId', rec.id::text,
            'nodeRole', rec.node_role
          ),
          coalesce(rec.tags, '{}'::text[]),
          rec.created_at,
          rec.updated_at,
          rec.archived_at
        )
        returning id into v_asset_id;
      end if;
    end if;

    update homelab_nodes
    set asset_item_id = v_asset_id
    where id = rec.id;
  end loop;
end $$;

-- =============================================================================
-- ROLLBACK (tested manually before deploy; preserves all asset_items & homelab_nodes):
--   drop index if exists homelab_nodes_asset_item_idx;
--   alter table homelab_nodes drop column if exists asset_item_id;
-- =============================================================================
