-- ════════════════════════════════════════════════════════════════════════════
-- ANITA GODOWN — SERVER-SIDE TENANT LOGIN & PAYMENT PROOF RPCs
-- Run once in Supabase SQL Editor. Idempotent (safe to run multiple times).
-- ════════════════════════════════════════════════════════════════════════════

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

  if not found then
    return jsonb_build_object('success', false, 'error', 'ROOM_NOT_FOUND');
  end if;

  if not r.occupied then
    return jsonb_build_object('success', false, 'error', 'ROOM_VACANT');
  end if;

  select * into s from public.rent_settings where key = 'main';
  v_room_id_txt := r.id::text;
  v_expected := coalesce(nullif(btrim(coalesce(s.extra->'tenantPasswords'->>v_room_id_txt, '')), ''), '1234');

  if v_pass <> v_expected then
    return jsonb_build_object('success', false, 'error', 'INVALID_PASSWORD');
  end if;

  -- Filter ONLY this room's meter readings
  select coalesce(jsonb_object_agg(k, jsonb_build_object(v_room_id_txt, val->v_room_id_txt)), '{}'::jsonb)
  into v_mr
  from jsonb_each(coalesce(s.extra->'meterReadings', '{}'::jsonb)) as t(k, val)
  where val ? v_room_id_txt;

  -- Filter ONLY this room's tenant-paid expense credits
  select coalesce(jsonb_object_agg(k, val), '{}'::jsonb)
  into v_em
  from jsonb_each(coalesce(s.extra->'expenseMeta', '{}'::jsonb)) as t(k, val)
  where val->>'paidByType' = 'TENANT' and val->>'paidByRoomId' = v_room_id_txt;

  -- Filter ONLY this room's payment proofs
  select coalesce(jsonb_agg(x), '[]'::jsonb)
  into v_proofs
  from jsonb_array_elements(coalesce(s.extra->'paymentProofs', '[]'::jsonb)) as x
  where x->>'roomId' = v_room_id_txt;

  v_ob := coalesce(s.extra->'openingBalances'->v_room_id_txt, '{}'::jsonb);

  -- Filter ONLY this room's previous payments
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
  p_room_no text,
  p_password text,
  p_bill_id uuid,
  p_bill_month text,
  p_elec_amt numeric,
  p_rent_amt numeric,
  p_utr text,
  p_pay_date text,
  p_screenshot text default null,
  p_note text default ''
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
  where deleted_at is null and upper(room_no) = v_room_no and occupied = true
  limit 1;
  if not found then
    return jsonb_build_object('success', false, 'error', 'ROOM_NOT_FOUND');
  end if;

  select * into s from public.rent_settings where key = 'main';
  v_room_id_txt := r.id::text;
  v_expected := coalesce(nullif(btrim(coalesce(s.extra->'tenantPasswords'->>v_room_id_txt, '')), ''), '1234');
  if v_pass <> v_expected then
    return jsonb_build_object('success', false, 'error', 'INVALID_PASSWORD');
  end if;
  if v_total <= 0 then
    return jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT');
  end if;

  v_proof := jsonb_build_object(
    'id', 'prf-' || extract(epoch from now())::bigint || '-' || substr(md5(random()::text), 1, 5),
    'roomId', v_room_id_txt,
    'roomNo', r.room_no,
    'tenantName', r.tenant_name,
    'billId', coalesce(p_bill_id::text, ''),
    'billMonth', left(coalesce(p_bill_month, ''), 7),
    'elecAmount', round(greatest(0, coalesce(p_elec_amt, 0)), 2),
    'rentAmount', round(greatest(0, coalesce(p_rent_amt, 0)), 2),
    'amount', v_total,
    'utr', left(btrim(coalesce(p_utr, '')), 80),
    'payDate', left(btrim(coalesce(p_pay_date, '')), 10),
    'screenshot', nullif(coalesce(p_screenshot, ''), ''),
    'note', left(btrim(coalesce(p_note, '')), 200),
    'status', 'PENDING',
    'createdAt', now()
  );

  v_proofs := jsonb_build_array(v_proof) || coalesce(s.extra->'paymentProofs', '[]'::jsonb);
  v_extra := jsonb_set(coalesce(s.extra, '{}'::jsonb), '{paymentProofs}', v_proofs, true);

  update public.rent_settings set extra = v_extra, rev = rev + 1, updated_at = now() where key = 'main';
  return jsonb_build_object('success', true, 'proof', v_proof);
end $$;

grant execute on function public.rent_tenant_login(text, text) to anon, authenticated;
grant execute on function public.rent_tenant_submit_proof(text, text, uuid, text, numeric, numeric, text, text, text, text) to anon, authenticated;

-- One-time tenant profile photo upload (tenants cannot replace/remove once saved; only Owner can)
create or replace function public.rent_tenant_upload_photo(
  p_room_no text,
  p_password text,
  p_photo text
)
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
  if coalesce(p_photo, '') = '' then
    return jsonb_build_object('success', false, 'error', 'PHOTO_REQUIRED');
  end if;
  select * into r from public.rent_rooms
  where deleted_at is null and upper(room_no) = v_room_no and occupied = true
  limit 1;
  if not found then
    return jsonb_build_object('success', false, 'error', 'ROOM_NOT_FOUND');
  end if;
  select * into s from public.rent_settings where key = 'main';
  v_room_id_txt := r.id::text;
  v_expected := coalesce(nullif(btrim(coalesce(s.extra->'tenantPasswords'->>v_room_id_txt, '')), ''), '1234');
  if v_pass <> v_expected then
    return jsonb_build_object('success', false, 'error', 'INVALID_PASSWORD');
  end if;
  v_existing := coalesce(s.extra->'tenantPhotos'->>v_room_id_txt, '');
  if v_existing <> '' then
    return jsonb_build_object('success', false, 'error', 'PHOTO_LOCKED');
  end if;
  v_photos := coalesce(s.extra->'tenantPhotos', '{}'::jsonb);
  v_photos := jsonb_set(v_photos, array[v_room_id_txt], to_jsonb(p_photo), true);
  v_extra := jsonb_set(coalesce(s.extra, '{}'::jsonb), '{tenantPhotos}', v_photos, true);
  update public.rent_settings set extra = v_extra, rev = rev + 1, updated_at = now() where key = 'main';
  return jsonb_build_object('success', true);
end $$;

grant execute on function public.rent_tenant_upload_photo(text, text, text) to anon, authenticated;
