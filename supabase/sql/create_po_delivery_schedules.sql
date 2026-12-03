-- Bulk PO Part-by-Part Delivery Schedule Table
-- Links 1:N to public.purchase_orders.firestore_document_id (one PO item can have multiple dispatch batches)

create table if not exists public.po_delivery_schedules (
  id text primary key,
  po_id text not null,
  po_no text,
  customer_name text,
  product_id text,
  product_name text,
  schedule_seq integer not null default 1,
  dispatch_date date not null,
  lead_days integer not null default 3,
  scheduled_qty numeric not null default 0,
  job_card_id text,
  job_card_no text,
  dispatched_qty numeric not null default 0,
  status text not null default 'UPCOMING',
  remarks text,
  created_by text,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_po_delivery_schedules_po_id
  on public.po_delivery_schedules (po_id);

create index if not exists idx_po_delivery_schedules_po_no
  on public.po_delivery_schedules (po_no);

create index if not exists idx_po_delivery_schedules_dispatch_date
  on public.po_delivery_schedules (dispatch_date);

create index if not exists idx_po_delivery_schedules_job_card_id
  on public.po_delivery_schedules (job_card_id);

alter table public.po_delivery_schedules enable row level security;

revoke all on table public.po_delivery_schedules from anon, authenticated;
grant select, insert, update, delete on table public.po_delivery_schedules to anon, authenticated;
revoke truncate, references, trigger on table public.po_delivery_schedules from anon, authenticated;

drop policy if exists po_delivery_schedules_select on public.po_delivery_schedules;
create policy po_delivery_schedules_select
  on public.po_delivery_schedules
  for select
  to anon, authenticated
  using (true);

drop policy if exists po_delivery_schedules_insert on public.po_delivery_schedules;
create policy po_delivery_schedules_insert
  on public.po_delivery_schedules
  for insert
  to anon, authenticated
  with check (true);

drop policy if exists po_delivery_schedules_update on public.po_delivery_schedules;
create policy po_delivery_schedules_update
  on public.po_delivery_schedules
  for update
  to anon, authenticated
  using (true)
  with check (true);

drop policy if exists po_delivery_schedules_delete on public.po_delivery_schedules;
create policy po_delivery_schedules_delete
  on public.po_delivery_schedules
  for delete
  to anon, authenticated
  using (true);
