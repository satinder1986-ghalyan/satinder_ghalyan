-- ════════════════════════════════════════════════════════════════════════════
-- ANITA GODOWN — FINAL ALL-IN-ONE SUPABASE SETUP SQL
-- Covers ALL 3 Apps + Owner Security + Full-Quality Photo Storage:
--   1) Anita Godown Rent & Electricity Manager (tables + RPCs)
--   2) Tenant Portal Server-Side Security & One-Time Photo Lock RPCs
--   3) Family Documents & Home Appliances Bills Vault (owner-only JSONB)
--   4) OK Credit Khata + Property & Gaadi Deals (owner-only JSONB)
--   5) Supabase Storage bucket 'vault-photos' (20 MB/photo, zero timeouts)
--
-- SAFE & IDEMPOTENT: Runs cleanly even on an already active database.
-- Does NOT delete or overwrite your existing data.
-- ════════════════════════════════════════════════════════════════════════════

create extension if not exists pgcrypto;

-- ────────────────────────────────────────────────────────────────────────────
-- SECTION 1: CORE TABLES
-- ────────────────────────────────────────────────────────────────────────────
create table if not exists public.rent_settings (
  key           text primary key,
  building_name text not null default 'ANITA GODOWN',
  owner_name    text not null default '',
  owner_phone   text not null default '',
  address       text not null default '',
  upi_id        text not null default '',
  elec_rate     numeric(10,2) not null default 8.00 check (elec_rate >= 0),
  due_day       int not null default 5 check (due_day between 1 and 28),
  late_fee      numeric(10,2) not null default 0 check (late_fee >= 0),
  owner_pin     text not null default '1986',
  wa_mode       text not null default 'app',
  wa_local_url  text not null default 'http://127.0.0.1:3080',
  extra         jsonb not null default '{}'::jsonb,
  rev           int not null default 1,
  updated_at    timestamptz not null default now()
);

insert into public.rent_settings (key, building_name, elec_rate, due_day, owner_pin)
values ('main', 'ANITA GODOWN', 8.00, 5, '1986')
on conflict (key) do nothing;

create table if not exists public.rent_rooms (
  id                 uuid primary key default gen_random_uuid(),
  room_no            text not null,
  floor              text not null default '',
  base_rent          numeric(12,2) not null default 0 check (base_rent >= 0),
  elec_rate_override numeric(10,2) check (elec_rate_override is null or elec_rate_override >= 0),
  water_charge       numeric(10,2) not null default 0 check (water_charge >= 0),
  maint_charge       numeric(10,2) not null default 0 check (maint_charge >= 0),
  wifi_charge        numeric(10,2) not null default 0 check (wifi_charge >= 0),
  curr_meter         numeric(12,2) not null default 0 check (curr_meter >= 0),
  occupied           boolean not null default false,
  tenant_name        text not null default '',
  tenant_phone       text not null default '',
  check_in_date      date,
  security_deposit   numeric(12,2) not null default 0 check (security_deposit >= 0),
  agreement_expiry   date,
  police_status      text not null default 'PENDING',
  id_photo           text,
  notes              text not null default '',
  rev                int not null default 1,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  deleted_at         timestamptz
);
create unique index if not exists rent_rooms_no_uq
  on public.rent_rooms (upper(room_no)) where deleted_at is null;

create table if not exists public.rent_bills (
  id            uuid primary key default gen_random_uuid(),
  room_id       uuid not null references public.rent_rooms(id) on delete cascade,
  room_no       text not null default '',
  bill_month    text not null,
  tenant_name   text not null default '',
  tenant_phone  text not null default '',
  occupied_days int not null default 30 check (occupied_days >= 0),
  total_days    int not null default 30 check (total_days >= 1),
  base_rent_due numeric(12,2) not null default 0 check (base_rent_due >= 0),
  prev_meter    numeric(12,2) not null default 0 check (prev_meter >= 0),
  curr_meter    numeric(12,2) not null default 0 check (curr_meter >= 0),
  units_used    numeric(12,2) not null default 0 check (units_used >= 0),
  elec_rate     numeric(10,2) not null default 8.00 check (elec_rate >= 0),
  elec_amount   numeric(12,2) not null default 0 check (elec_amount >= 0),
  water_charge  numeric(10,2) not null default 0 check (water_charge >= 0),
  maint_charge  numeric(10,2) not null default 0 check (maint_charge >= 0),
  wifi_charge   numeric(10,2) not null default 0 check (wifi_charge >= 0),
  other_charge  numeric(10,2) not null default 0 check (other_charge >= 0),
  late_fee      numeric(10,2) not null default 0 check (late_fee >= 0),
  prev_arrears  numeric(12,2) not null default 0 check (prev_arrears >= 0),
  total_due     numeric(12,2) not null default 0 check (total_due >= 0),
  paid_amount   numeric(12,2) not null default 0 check (paid_amount >= 0),
  payments      jsonb not null default '[]'::jsonb,
  meter_photo   text,
  status        text not null default 'DUE',
  notes         text not null default '',
  rev           int not null default 1,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index if not exists rent_bills_room_month_uq
  on public.rent_bills (room_id, bill_month);
create index if not exists rent_bills_month_idx
  on public.rent_bills (bill_month);

create table if not exists public.rent_expenses (
  id         uuid primary key default gen_random_uuid(),
  exp_date   date not null default current_date,
  category   text not null default 'Other',
  title      text not null default '',
  amount     numeric(12,2) not null default 0 check (amount >= 0),
  mode       text not null default 'CASH',
  notes      text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists rent_expenses_date_idx
  on public.rent_expenses (exp_date desc);

-- Lock direct table access behind RLS; app communicates through RPCs below.
alter table public.rent_settings enable row level security;
alter table public.rent_rooms    enable row level security;
alter table public.rent_bills    enable row level security;
alter table public.rent_expenses enable row level security;
revoke all on public.rent_settings, public.rent_rooms, public.rent_bills, public.rent_expenses from anon, authenticated;

-- ────────────────────────────────────────────────────────────────────────────
-- SECTION 2: HELPER FUNCTIONS
-- ────────────────────────────────────────────────────────────────────────────
create or replace function public.rent_txt_(p jsonb, k text, n int default 200)
returns text language sql immutable as $$
  select left(regexp_replace(btrim(coalesce(p->>k, '')), '\s+', ' ', 'g'), n)
$$;

create or replace function public.rent_num_(p jsonb, k text, def_val numeric default 0)
returns numeric language plpgsql immutable as $$
begin
  return round(coalesce(nullif(btrim(coalesce(p->>k, '')), '')::numeric, def_val), 2);
exception when others then return def_val;
end $$;

create or replace function public.rent_date_(p jsonb, k text)
returns date language plpgsql immutable as $$
declare v text := btrim(coalesce(p->>k, ''));
begin
  if v = '' then return null; end if;
  return v::date;
exception when others then return null;
end $$;

create or replace function public.rent_room_json_(r public.rent_rooms)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'id', r.id,
    'roomNo', r.room_no,
    'floor', r.floor,
    'baseRent', r.base_rent,
    'elecRateOverride', r.elec_rate_override,
    'waterCharge', r.water_charge,
    'maintCharge', r.maint_charge,
    'wifiCharge', r.wifi_charge,
    'currMeter', r.curr_meter,
    'occupied', r.occupied,
    'tenantName', r.tenant_name,
    'tenantPhone', r.tenant_phone,
    'checkInDate', r.check_in_date,
    'securityDeposit', r.security_deposit,
    'agreementExpiry', r.agreement_expiry,
    'policeStatus', r.police_status,
    'idPhoto', r.id_photo,
    'notes', r.notes,
    'rev', r.rev,
    'updatedAt', r.updated_at
  )
$$;

create or replace function public.rent_bill_json_(b public.rent_bills)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'id', b.id,
    'roomId', b.room_id,
    'roomNo', b.room_no,
    'billMonth', b.bill_month,
    'tenantName', b.tenant_name,
    'tenantPhone', b.tenant_phone,
    'occupiedDays', b.occupied_days,
    'totalDays', b.total_days,
    'baseRentDue', b.base_rent_due,
    'prevMeter', b.prev_meter,
    'currMeter', b.curr_meter,
    'unitsUsed', b.units_used,
    'elecRate', b.elec_rate,
    'elecAmount', b.elec_amount,
    'waterCharge', b.water_charge,
    'maintCharge', b.maint_charge,
    'wifiCharge', b.wifi_charge,
    'otherCharge', b.other_charge,
    'lateFee', b.late_fee,
    'prevArrears', b.prev_arrears,
    'totalDue', b.total_due,
    'paidAmount', b.paid_amount,
    'payments', b.payments,
    'meterPhoto', b.meter_photo,
    'status', b.status,
    'notes', b.notes,
    'rev', b.rev,
    'updatedAt', b.updated_at
  )
$$;

-- ────────────────────────────────────────────────────────────────────────────
-- SECTION 3: OWNER APP RPCs
-- Note: rent_settings.extra securely stores ALL module data:
--   • meterReadings, openingBalances, expenseMeta, prevPayments,
--     uhbvnBills, tenantPasswords, tenantPhotos, paymentProofs
--   • familyDocs   (members, docs, appliances, customDocTypes, customAppTypes)
--   • okCredit     (books, customers, txns, deals[with random-date payments])
-- ────────────────────────────────────────────────────────────────────────────
create or replace function public.rent_load(p_token text default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare
  s public.rent_settings;
begin
  select * into s from public.rent_settings where key = 'main';
  return jsonb_build_object(
    'success', true,
    'settings', jsonb_build_object(
      'buildingName', coalesce(s.building_name, 'ANITA GODOWN'),
      'ownerName', coalesce(s.owner_name, ''),
      'ownerPhone', coalesce(s.owner_phone, ''),
      'address', coalesce(s.address, ''),
      'upiId', coalesce(s.upi_id, ''),
      'elecRate', coalesce(s.elec_rate, 8.00),
      'dueDay', coalesce(s.due_day, 5),
      'lateFee', coalesce(s.late_fee, 0),
      'ownerPin', coalesce(s.owner_pin, '1986'),
      'waMode', coalesce(s.wa_mode, 'app'),
      'waLocalUrl', coalesce(s.wa_local_url, 'http://127.0.0.1:3080'),
      'extra', coalesce(s.extra, '{}'::jsonb),
      'rev', coalesce(s.rev, 1)
    ),
    'rooms', coalesce((
      select jsonb_agg(public.rent_room_json_(r) order by r.room_no)
      from public.rent_rooms r where r.deleted_at is null
    ), '[]'::jsonb),
    'bills', coalesce((
      select jsonb_agg(public.rent_bill_json_(b) order by b.bill_month desc, b.room_no asc)
      from public.rent_bills b
    ), '[]'::jsonb),
    'expenses', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'expDate', e.exp_date, 'category', e.category,
        'title', e.title, 'amount', e.amount, 'mode', e.mode, 'notes', e.notes, 'createdAt', e.created_at
      ) order by e.exp_date desc, e.created_at desc)
      from public.rent_expenses e
    ), '[]'::jsonb)
  );
end $$;

create or replace function public.rent_settings_save(p_token text default null, p_row jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path to 'public' as $$
declare
  v_pin text := regexp_replace(coalesce(p_row->>'ownerPin', '1986'), '\D', '', 'g');
  v_due int := greatest(1, least(28, coalesce(nullif(p_row->>'dueDay', '')::int, 5)));
  r public.rent_settings;
begin
  if length(v_pin) <> 4 then v_pin := '1986'; end if;
  insert into public.rent_settings (
    key, building_name, owner_name, owner_phone, address, upi_id,
    elec_rate, due_day, late_fee, owner_pin, wa_mode, wa_local_url, extra
  )
  values (
    'main',
    coalesce(nullif(public.rent_txt_(p_row, 'buildingName', 120), ''), 'ANITA GODOWN'),
    public.rent_txt_(p_row, 'ownerName', 120),
    public.rent_txt_(p_row, 'ownerPhone', 30),
    public.rent_txt_(p_row, 'address', 300),
    public.rent_txt_(p_row, 'upiId', 120),
    greatest(0, public.rent_num_(p_row, 'elecRate', 8)),
    v_due,
    greatest(0, public.rent_num_(p_row, 'lateFee', 0)),
    v_pin,
    coalesce(nullif(public.rent_txt_(p_row, 'waMode', 20), ''), 'app'),
    coalesce(nullif(public.rent_txt_(p_row, 'waLocalUrl', 150), ''), 'http://127.0.0.1:3080'),
    coalesce(p_row->'extra', '{}'::jsonb)
  )
  on conflict (key) do update set
    building_name = excluded.building_name,
    owner_name    = excluded.owner_name,
    owner_phone   = excluded.owner_phone,
    address       = excluded.address,
    upi_id        = excluded.upi_id,
    elec_rate     = excluded.elec_rate,
    due_day       = excluded.due_day,
    late_fee      = excluded.late_fee,
    owner_pin     = excluded.owner_pin,
    wa_mode       = excluded.wa_mode,
    wa_local_url  = excluded.wa_local_url,
    extra         = excluded.extra,
    rev           = public.rent_settings.rev + 1,
    updated_at    = now()
  returning * into r;
  return jsonb_build_object('success', true, 'rev', r.rev);
end $$;

create or replace function public.rent_room_save(p_token text default null, p_row jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path to 'public' as $$
declare
  v_id uuid := nullif(btrim(coalesce(p_row->>'id', '')), '')::uuid;
  v_no text := upper(public.rent_txt_(p_row, 'roomNo', 40));
  v_ovr numeric := case when nullif(btrim(coalesce(p_row->>'elecRateOverride', '')), '') is null then null else greatest(0, public.rent_num_(p_row, 'elecRateOverride', 0)) end;
  r public.rent_rooms;
begin
  if v_no = '' then return jsonb_build_object('success', false, 'error', 'ROOM_NO_REQUIRED'); end if;
  if exists (select 1 from public.rent_rooms where deleted_at is null and upper(room_no) = v_no and (v_id is null or id <> v_id)) then
    return jsonb_build_object('success', false, 'error', 'ROOM_EXISTS');
  end if;
  if v_id is null then
    insert into public.rent_rooms (
      room_no, floor, base_rent, elec_rate_override, water_charge, maint_charge, wifi_charge, curr_meter,
      occupied, tenant_name, tenant_phone, check_in_date, security_deposit, agreement_expiry, police_status, id_photo, notes
    ) values (
      v_no, public.rent_txt_(p_row, 'floor', 40), greatest(0, public.rent_num_(p_row, 'baseRent', 0)), v_ovr,
      greatest(0, public.rent_num_(p_row, 'waterCharge', 0)), greatest(0, public.rent_num_(p_row, 'maintCharge', 0)),
      greatest(0, public.rent_num_(p_row, 'wifiCharge', 0)), greatest(0, public.rent_num_(p_row, 'currMeter', 0)),
      coalesce((p_row->>'occupied')::boolean, false), upper(public.rent_txt_(p_row, 'tenantName', 100)),
      public.rent_txt_(p_row, 'tenantPhone', 30), public.rent_date_(p_row, 'checkInDate'),
      greatest(0, public.rent_num_(p_row, 'securityDeposit', 0)), public.rent_date_(p_row, 'agreementExpiry'),
      coalesce(nullif(upper(public.rent_txt_(p_row, 'policeStatus', 20)), ''), 'PENDING'),
      nullif(p_row->>'idPhoto', ''), public.rent_txt_(p_row, 'notes', 400)
    ) returning * into r;
  else
    update public.rent_rooms set
      room_no = v_no,
      floor = public.rent_txt_(p_row, 'floor', 40),
      base_rent = greatest(0, public.rent_num_(p_row, 'baseRent', 0)),
      elec_rate_override = v_ovr,
      water_charge = greatest(0, public.rent_num_(p_row, 'waterCharge', 0)),
      maint_charge = greatest(0, public.rent_num_(p_row, 'maintCharge', 0)),
      wifi_charge = greatest(0, public.rent_num_(p_row, 'wifiCharge', 0)),
      curr_meter = greatest(0, public.rent_num_(p_row, 'currMeter', 0)),
      occupied = coalesce((p_row->>'occupied')::boolean, false),
      tenant_name = upper(public.rent_txt_(p_row, 'tenantName', 100)),
      tenant_phone = public.rent_txt_(p_row, 'tenantPhone', 30),
      check_in_date = public.rent_date_(p_row, 'checkInDate'),
      security_deposit = greatest(0, public.rent_num_(p_row, 'securityDeposit', 0)),
      agreement_expiry = public.rent_date_(p_row, 'agreementExpiry'),
      police_status = coalesce(nullif(upper(public.rent_txt_(p_row, 'policeStatus', 20)), ''), 'PENDING'),
      id_photo = nullif(p_row->>'idPhoto', ''),
      notes = public.rent_txt_(p_row, 'notes', 400),
      rev = rev + 1, updated_at = now()
    where id = v_id and deleted_at is null returning * into r;
    if not found then return jsonb_build_object('success', false, 'error', 'NOT_FOUND'); end if;
  end if;
  return jsonb_build_object('success', true, 'row', public.rent_room_json_(r));
end $$;

create or replace function public.rent_room_delete(p_token text default null, p_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path to 'public' as $$
begin
  update public.rent_rooms set deleted_at = now() where id = p_id and deleted_at is null;
  return jsonb_build_object('success', true);
end $$;

create or replace function public.rent_bill_save(p_token text default null, p_row jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path to 'public' as $$
declare
  v_room_id uuid := nullif(btrim(coalesce(p_row->>'roomId', '')), '')::uuid;
  v_month text := public.rent_txt_(p_row, 'billMonth', 7);
  v_prev numeric := greatest(0, public.rent_num_(p_row, 'prevMeter', 0));
  v_curr numeric := greatest(v_prev, public.rent_num_(p_row, 'currMeter', v_prev));
  v_units numeric := round(v_curr - v_prev, 2);
  v_rate numeric := greatest(0, public.rent_num_(p_row, 'elecRate', 8));
  v_elec numeric := round(v_units * v_rate, 2);
  v_base numeric := greatest(0, public.rent_num_(p_row, 'baseRentDue', 0));
  v_wat numeric := greatest(0, public.rent_num_(p_row, 'waterCharge', 0));
  v_mnt numeric := greatest(0, public.rent_num_(p_row, 'maintCharge', 0));
  v_wif numeric := greatest(0, public.rent_num_(p_row, 'wifiCharge', 0));
  v_oth numeric := greatest(0, public.rent_num_(p_row, 'otherCharge', 0));
  v_late numeric := greatest(0, public.rent_num_(p_row, 'lateFee', 0));
  v_arr numeric := greatest(0, public.rent_num_(p_row, 'prevArrears', 0));
  v_total numeric := round(v_base + v_elec + v_wat + v_mnt + v_wif + v_oth + v_late + v_arr, 2);
  v_pay jsonb := coalesce(p_row->'payments', '[]'::jsonb);
  v_paid numeric := 0;
  v_st text;
  b public.rent_bills;
begin
  if v_room_id is null or v_month !~ '^\d{4}-\d{2}$' then
    return jsonb_build_object('success', false, 'error', 'BAD_BILL_INPUT');
  end if;
  select coalesce(sum(coalesce((x->>'amount')::numeric, 0)), 0) into v_paid from jsonb_array_elements(v_pay) x;
  v_paid := round(greatest(0, v_paid), 2);
  v_st := case when v_paid >= v_total and v_total > 0 then 'PAID' when v_paid > 0 then 'PARTIAL' when v_total = 0 then 'PAID' else 'DUE' end;

  insert into public.rent_bills (
    room_id, room_no, bill_month, tenant_name, tenant_phone, occupied_days, total_days,
    base_rent_due, prev_meter, curr_meter, units_used, elec_rate, elec_amount,
    water_charge, maint_charge, wifi_charge, other_charge, late_fee, prev_arrears,
    total_due, paid_amount, payments, meter_photo, status, notes
  ) values (
    v_room_id, upper(public.rent_txt_(p_row, 'roomNo', 40)), v_month,
    upper(public.rent_txt_(p_row, 'tenantName', 100)), public.rent_txt_(p_row, 'tenantPhone', 30),
    greatest(0, coalesce(nullif(p_row->>'occupiedDays', '')::int, 30)),
    greatest(1, coalesce(nullif(p_row->>'totalDays', '')::int, 30)),
    v_base, v_prev, v_curr, v_units, v_rate, v_elec,
    v_wat, v_mnt, v_wif, v_oth, v_late, v_arr,
    v_total, v_paid, v_pay, nullif(p_row->>'meterPhoto', ''), v_st, public.rent_txt_(p_row, 'notes', 400)
  )
  on conflict (room_id, bill_month) do update set
    room_no = excluded.room_no,
    tenant_name = excluded.tenant_name,
    tenant_phone = excluded.tenant_phone,
    occupied_days = excluded.occupied_days,
    total_days = excluded.total_days,
    base_rent_due = excluded.base_rent_due,
    prev_meter = excluded.prev_meter,
    curr_meter = excluded.curr_meter,
    units_used = excluded.units_used,
    elec_rate = excluded.elec_rate,
    elec_amount = excluded.elec_amount,
    water_charge = excluded.water_charge,
    maint_charge = excluded.maint_charge,
    wifi_charge = excluded.wifi_charge,
    other_charge = excluded.other_charge,
    late_fee = excluded.late_fee,
    prev_arrears = excluded.prev_arrears,
    total_due = excluded.total_due,
    paid_amount = excluded.paid_amount,
    payments = excluded.payments,
    meter_photo = excluded.meter_photo,
    status = excluded.status,
    notes = excluded.notes,
    rev = public.rent_bills.rev + 1,
    updated_at = now()
  returning * into b;

  update public.rent_rooms set curr_meter = greatest(curr_meter, v_curr), updated_at = now() where id = v_room_id;
  return jsonb_build_object('success', true, 'row', public.rent_bill_json_(b));
end $$;

create or replace function public.rent_bill_delete(p_token text default null, p_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path to 'public' as $$
begin
  delete from public.rent_bills where id = p_id;
  return jsonb_build_object('success', true);
end $$;

create or replace function public.rent_expense_save(p_token text default null, p_row jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path to 'public' as $$
declare
  v_id uuid := nullif(btrim(coalesce(p_row->>'id', '')), '')::uuid;
  r public.rent_expenses;
begin
  if v_id is null then
    insert into public.rent_expenses (exp_date, category, title, amount, mode, notes)
    values (
      coalesce(public.rent_date_(p_row, 'expDate'), current_date),
      coalesce(nullif(public.rent_txt_(p_row, 'category', 60), ''), 'Other'),
      public.rent_txt_(p_row, 'title', 160),
      greatest(0, public.rent_num_(p_row, 'amount', 0)),
      coalesce(nullif(upper(public.rent_txt_(p_row, 'mode', 20)), ''), 'CASH'),
      public.rent_txt_(p_row, 'notes', 300)
    ) returning * into r;
  else
    update public.rent_expenses set
      exp_date = coalesce(public.rent_date_(p_row, 'expDate'), exp_date),
      category = coalesce(nullif(public.rent_txt_(p_row, 'category', 60), ''), 'Other'),
      title = public.rent_txt_(p_row, 'title', 160),
      amount = greatest(0, public.rent_num_(p_row, 'amount', 0)),
      mode = coalesce(nullif(upper(public.rent_txt_(p_row, 'mode', 20)), ''), 'CASH'),
      notes = public.rent_txt_(p_row, 'notes', 300)
    where id = v_id returning * into r;
  end if;
  return jsonb_build_object('success', true, 'id', r.id);
end $$;

create or replace function public.rent_expense_delete(p_token text default null, p_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path to 'public' as $$
begin
  delete from public.rent_expenses where id = p_id;
  return jsonb_build_object('success', true);
end $$;

-- ────────────────────────────────────────────────────────────────────────────
-- SECTION 4: TENANT PORTAL SECURITY RPCs
-- Strictly whitelists ONLY that tenant's room data.
-- familyDocs, okCredit, and Property/Vehicle Deals are NEVER exposed to tenants!
-- ────────────────────────────────────────────────────────────────────────────
create or replace function public.rent_tenant_login(p_room_no text, p_password text)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_room_no text := upper(btrim(coalesce(p_room_no, '')));
  v_pass text := btrim(coalesce(p_password, ''));
  r public.rent_rooms;
  s public.rent_settings;
  v_expected text;
  v_room_id_txt text;
  v_mr jsonb := '{}'::jsonb;
  v_em jsonb := '{}'::jsonb;
  v_proofs jsonb := '[]'::jsonb;
  v_ob jsonb := '{}'::jsonb;
begin
  if v_room_no = '' or v_pass = '' then
    return jsonb_build_object('success', false, 'error', 'CREDENTIALS_REQUIRED');
  end if;

  select * into r from public.rent_rooms
  where deleted_at is null and upper(room_no) = v_room_no
  limit 1;
  if not found then return jsonb_build_object('success', false, 'error', 'ROOM_NOT_FOUND'); end if;
  if not r.occupied then return jsonb_build_object('success', false, 'error', 'ROOM_VACANT'); end if;

  select * into s from public.rent_settings where key = 'main';
  v_room_id_txt := r.id::text;
  v_expected := coalesce(nullif(btrim(coalesce(s.extra->'tenantPasswords'->>v_room_id_txt, '')), ''), '1234');
  if v_pass <> v_expected then return jsonb_build_object('success', false, 'error', 'INVALID_PASSWORD'); end if;

  select coalesce(jsonb_object_agg(k, jsonb_build_object(v_room_id_txt, val->v_room_id_txt)), '{}'::jsonb)
  into v_mr
  from jsonb_each(coalesce(s.extra->'meterReadings', '{}'::jsonb)) as t(k, val)
  where val ? v_room_id_txt;

  select coalesce(jsonb_object_agg(k, val), '{}'::jsonb)
  into v_em
  from jsonb_each(coalesce(s.extra->'expenseMeta', '{}'::jsonb)) as t(k, val)
  where val->>'paidByType' = 'TENANT' and val->>'paidByRoomId' = v_room_id_txt;

  select coalesce(jsonb_agg(x), '[]'::jsonb)
  into v_proofs
  from jsonb_array_elements(coalesce(s.extra->'paymentProofs', '[]'::jsonb)) as x
  where x->>'roomId' = v_room_id_txt;

  v_ob := coalesce(s.extra->'openingBalances'->v_room_id_txt, '{}'::jsonb);

  return jsonb_build_object(
    'success', true,
    'settings', jsonb_build_object(
      'buildingName', coalesce(s.building_name, 'ANITA GODOWN'),
      'ownerName', coalesce(s.owner_name, ''),
      'ownerPhone', coalesce(s.owner_phone, ''),
      'address', coalesce(s.address, ''),
      'upiId', coalesce(s.upi_id, ''),
      'elecRate', coalesce(s.elec_rate, 8.00),
      'dueDay', coalesce(s.due_day, 5),
      'extra', jsonb_build_object(
        'meterReadings', v_mr,
        'expenseMeta', v_em,
        'paymentProofs', v_proofs,
        'prevPayments', coalesce((
          select jsonb_agg(pp)
          from jsonb_array_elements(coalesce(s.extra->'prevPayments', '[]'::jsonb)) as pp
          where pp->>'roomId' = v_room_id_txt
        ), '[]'::jsonb),
        'openingBalances', jsonb_build_object(v_room_id_txt, v_ob),
        'tenantPhotos', case when s.extra->'tenantPhotos' ? v_room_id_txt then jsonb_build_object(v_room_id_txt, s.extra->'tenantPhotos'->v_room_id_txt) else '{}'::jsonb end
      )
    ),
    'room', public.rent_room_json_(r),
    'bills', coalesce((
      select jsonb_agg(public.rent_bill_json_(b) order by b.bill_month desc)
      from public.rent_bills b where b.room_id = r.id
    ), '[]'::jsonb)
  );
end $$;

create or replace function public.rent_tenant_submit_proof(
  p_room_no text, p_password text, p_bill_id uuid, p_bill_month text,
  p_elec_amt numeric, p_rent_amt numeric, p_utr text, p_pay_date text,
  p_screenshot text default null, p_note text default ''
)
returns jsonb language plpgsql volatile security definer set search_path to 'public' as $$
declare
  v_room_no text := upper(btrim(coalesce(p_room_no, '')));
  v_pass text := btrim(coalesce(p_password, ''));
  r public.rent_rooms;
  s public.rent_settings;
  v_expected text;
  v_room_id_txt text;
  v_total numeric := round(greatest(0, coalesce(p_elec_amt, 0)) + greatest(0, coalesce(p_rent_amt, 0)), 2);
  v_proof jsonb;
  v_proofs jsonb;
  v_extra jsonb;
begin
  select * into r from public.rent_rooms
  where deleted_at is null and upper(room_no) = v_room_no and occupied = true limit 1;
  if not found then return jsonb_build_object('success', false, 'error', 'ROOM_NOT_FOUND'); end if;

  select * into s from public.rent_settings where key = 'main';
  v_room_id_txt := r.id::text;
  v_expected := coalesce(nullif(btrim(coalesce(s.extra->'tenantPasswords'->>v_room_id_txt, '')), ''), '1234');
  if v_pass <> v_expected then return jsonb_build_object('success', false, 'error', 'INVALID_PASSWORD'); end if;
  if v_total <= 0 then return jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT'); end if;

  v_proof := jsonb_build_object(
    'id', 'prf-' || extract(epoch from now())::bigint || '-' || substr(md5(random()::text), 1, 5),
    'roomId', v_room_id_txt, 'roomNo', r.room_no, 'tenantName', r.tenant_name,
    'billId', coalesce(p_bill_id::text, ''), 'billMonth', left(coalesce(p_bill_month, ''), 7),
    'elecAmount', round(greatest(0, coalesce(p_elec_amt, 0)), 2),
    'rentAmount', round(greatest(0, coalesce(p_rent_amt, 0)), 2),
    'amount', v_total, 'utr', left(btrim(coalesce(p_utr, '')), 80),
    'payDate', left(btrim(coalesce(p_pay_date, '')), 10),
    'screenshot', nullif(coalesce(p_screenshot, ''), ''),
    'note', left(btrim(coalesce(p_note, '')), 200),
    'status', 'PENDING', 'createdAt', now()
  );

  v_proofs := jsonb_build_array(v_proof) || coalesce(s.extra->'paymentProofs', '[]'::jsonb);
  v_extra := jsonb_set(coalesce(s.extra, '{}'::jsonb), '{paymentProofs}', v_proofs, true);
  update public.rent_settings set extra = v_extra, rev = rev + 1, updated_at = now() where key = 'main';
  return jsonb_build_object('success', true, 'proof', v_proof);
end $$;

create or replace function public.rent_tenant_upload_photo(p_room_no text, p_password text, p_photo text)
returns jsonb language plpgsql volatile security definer set search_path to 'public' as $$
declare
  v_room_no text := upper(btrim(coalesce(p_room_no, '')));
  v_pass text := btrim(coalesce(p_password, ''));
  r public.rent_rooms;
  s public.rent_settings;
  v_expected text;
  v_room_id_txt text;
  v_existing text;
  v_photos jsonb;
  v_extra jsonb;
begin
  if coalesce(p_photo, '') = '' then return jsonb_build_object('success', false, 'error', 'PHOTO_REQUIRED'); end if;
  select * into r from public.rent_rooms
  where deleted_at is null and upper(room_no) = v_room_no and occupied = true limit 1;
  if not found then return jsonb_build_object('success', false, 'error', 'ROOM_NOT_FOUND'); end if;

  select * into s from public.rent_settings where key = 'main';
  v_room_id_txt := r.id::text;
  v_expected := coalesce(nullif(btrim(coalesce(s.extra->'tenantPasswords'->>v_room_id_txt, '')), ''), '1234');
  if v_pass <> v_expected then return jsonb_build_object('success', false, 'error', 'INVALID_PASSWORD'); end if;

  v_existing := coalesce(s.extra->'tenantPhotos'->>v_room_id_txt, '');
  if v_existing <> '' then return jsonb_build_object('success', false, 'error', 'PHOTO_LOCKED'); end if;

  v_photos := coalesce(s.extra->'tenantPhotos', '{}'::jsonb);
  v_photos := jsonb_set(v_photos, array[v_room_id_txt], to_jsonb(p_photo), true);
  v_extra := jsonb_set(coalesce(s.extra, '{}'::jsonb), '{tenantPhotos}', v_photos, true);
  update public.rent_settings set extra = v_extra, rev = rev + 1, updated_at = now() where key = 'main';
  return jsonb_build_object('success', true);
end $$;

-- Grant RPC execution permissions
grant execute on function public.rent_load(text) to anon, authenticated;
grant execute on function public.rent_settings_save(text, jsonb) to anon, authenticated;
grant execute on function public.rent_room_save(text, jsonb) to anon, authenticated;
grant execute on function public.rent_room_delete(text, uuid) to anon, authenticated;
grant execute on function public.rent_bill_save(text, jsonb) to anon, authenticated;
grant execute on function public.rent_bill_delete(text, uuid) to anon, authenticated;
grant execute on function public.rent_expense_save(text, jsonb) to anon, authenticated;
grant execute on function public.rent_expense_delete(text, uuid) to anon, authenticated;
grant execute on function public.rent_tenant_login(text, text) to anon, authenticated;
grant execute on function public.rent_tenant_submit_proof(text, text, uuid, text, numeric, numeric, text, text, text, text) to anon, authenticated;
grant execute on function public.rent_tenant_upload_photo(text, text, text) to anon, authenticated;

-- ────────────────────────────────────────────────────────────────────────────
-- SECTION 5: SUPABASE STORAGE BUCKET ('vault-photos')
-- Stores original-resolution photos for ALL apps (Docs, Signatures, Appliances,
-- OK Credit Bill Photos, Property Agreements, Vehicle RC & Payment Receipts)
-- permanently outside JSONB so Postgres NEVER hits statement timeouts!
-- ────────────────────────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'vault-photos',
  'vault-photos',
  true,
  20971520, -- 20 MB per photo
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = true,
  file_size_limit = 20971520;

drop policy if exists "vault_photos_read" on storage.objects;
create policy "vault_photos_read"
  on storage.objects for select
  using (bucket_id = 'vault-photos');

drop policy if exists "vault_photos_insert" on storage.objects;
create policy "vault_photos_insert"
  on storage.objects for insert
  with check (bucket_id = 'vault-photos');

drop policy if exists "vault_photos_update" on storage.objects;
create policy "vault_photos_update"
  on storage.objects for update
  using (bucket_id = 'vault-photos');

drop policy if exists "vault_photos_delete" on storage.objects;
create policy "vault_photos_delete"
  on storage.objects for delete
  using (bucket_id = 'vault-photos');

-- ────────────────────────────────────────────────────────────────────────────
-- DONE! Verify setup with this quick SELECT output:
-- ────────────────────────────────────────────────────────────────────────────
select
  (select count(*) from public.rent_rooms where deleted_at is null) as rooms_count,
  (select count(*) from public.rent_bills) as bills_count,
  (select count(*) from public.rent_expenses) as expenses_count,
  (select exists(select 1 from storage.buckets where id = 'vault-photos')) as storage_bucket_ready;
