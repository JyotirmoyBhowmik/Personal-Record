-- Migration 0042: Configurable Dashboard Widgets per device class (desktop, mobile)
-- Follows docs/MERGE-RULES.md (idempotent, deploy-time safe, includes tested ROLLBACK block).

create table if not exists dashboard_widget_layouts (
  device_class text primary key check (device_class in ('desktop', 'mobile')),
  widgets jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create index if not exists dashboard_widget_layouts_updated_idx
  on dashboard_widget_layouts (updated_at desc);

-- Seed default layouts only if absent (idempotent)
insert into dashboard_widget_layouts (device_class, widgets)
values
  (
    'desktop',
    '[
      {"id":"needs_attention","visible":true,"span":"half"},
      {"id":"next_7_days","visible":true,"span":"half"},
      {"id":"pinned","visible":true,"span":"full"},
      {"id":"net_worth_trend","visible":true,"span":"half"},
      {"id":"month_spend","visible":true,"span":"half"},
      {"id":"cloud_cost_budget","visible":true,"span":"half"},
      {"id":"system_health","visible":true,"span":"half"},
      {"id":"recent","visible":true,"span":"full"}
    ]'::jsonb
  ),
  (
    'mobile',
    '[
      {"id":"needs_attention","visible":true,"span":"full"},
      {"id":"next_7_days","visible":true,"span":"full"},
      {"id":"pinned","visible":true,"span":"full"},
      {"id":"month_spend","visible":true,"span":"full"},
      {"id":"net_worth_trend","visible":true,"span":"full"},
      {"id":"cloud_cost_budget","visible":true,"span":"full"},
      {"id":"system_health","visible":true,"span":"full"},
      {"id":"recent","visible":true,"span":"full"}
    ]'::jsonb
  )
on conflict (device_class) do nothing;

-- ROLLBACK
-- drop index if exists dashboard_widget_layouts_updated_idx;
-- drop table if exists dashboard_widget_layouts;
