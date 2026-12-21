-- Atomic RPC for Bulk PO Dispatch from PO Management:
-- Updates multiple PO lines in one invoice/vehicle, deducts Active Finish Goods stock,
-- and records a single Freight entry on finish_good_transactions for the invoice.

create or replace function public.execute_po_bulk_dispatch(
  p_logistics jsonb,
  p_items jsonb,
  p_allow_negative_fg boolean,
  p_user text
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_user text := coalesce(nullif(btrim(p_user), ''), 'System');
  v_date text := coalesce(nullif(btrim(coalesce(p_logistics ->> 'date', '')), ''), to_char(v_now, 'YYYY-MM-DD'));
  v_invoice_no text := nullif(btrim(coalesce(p_logistics ->> 'invoiceNo', '')), '');
  v_place text := nullif(btrim(coalesce(p_logistics ->> 'place', '')), '');
  v_transporter text := nullif(btrim(coalesce(p_logistics ->> 'transporterName', '')), '');
  v_vehicle_no text := nullif(btrim(upper(coalesce(p_logistics ->> 'vehicleNo', ''))), '');
  v_vehicle_size text := nullif(btrim(coalesce(p_logistics ->> 'vehicleSize', '')), '');
  v_freight numeric := coalesce(nullif(p_logistics ->> 'freight', '')::numeric, 0);
  v_holding numeric := coalesce(nullif(p_logistics ->> 'holding', '')::numeric, 0);
  v_point text := coalesce(nullif(btrim(coalesce(p_logistics ->> 'point', '')), ''), '0');
  v_others text := coalesce(nullif(btrim(coalesce(p_logistics ->> 'others', '')), ''), '0');
  v_remarks text := nullif(btrim(coalesce(p_logistics ->> 'remarks', '')), '');

  v_item jsonb;
  v_idx integer := 0;
  v_po_id text;
  v_qty numeric;
  v_po public.purchase_orders%rowtype;
  v_new_out numeric;
  v_new_bal numeric;
  v_new_status text;

  v_prod_id text;
  v_active_prod public.products%rowtype;
  v_fg public.finish_goods%rowtype;
  v_fg_found boolean := false;
  v_fg_id text;
  v_fg_new_out numeric;
  v_fg_new_close numeric;

  v_row_freight numeric;
  v_row_holding numeric;
  v_row_point text;
  v_row_others text;
  v_log_remarks text;
begin
  if v_invoice_no is null then
    raise exception 'Invoice No. is required for Bulk PO Dispatch.';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'At least one PO item row is required.';
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_idx := v_idx + 1;
    v_po_id := nullif(btrim(coalesce(v_item ->> 'poId', '')), '');
    v_qty := coalesce(nullif(v_item ->> 'quantity', '')::numeric, 0);

    if v_po_id is null or v_qty <= 0 then
      raise exception 'Valid PO ID and dispatch quantity > 0 are required for row %.', v_idx;
    end if;

    -- 1. Lock and update Purchase Order
    select *
      into v_po
    from public.purchase_orders
    where firestore_document_id = v_po_id
    for update;

    if not found then
      raise exception 'Purchase Order % not found.', v_po_id;
    end if;

    v_new_out := coalesce(v_po.out_qty, 0) + v_qty;
    v_new_bal := coalesce(v_po.order_qty, 0) + coalesce(v_po.in_qty, 0) - v_new_out;
    v_new_status := case
      when v_new_bal <= 0 or coalesce(v_po.status, '') = 'CLOSED' then 'CLOSED'
      else 'PARTIAL'
    end;

    update public.purchase_orders
    set out_qty = v_new_out,
        status = v_new_status,
        updated_at = v_now,
        updated_by = v_user,
        raw_data = coalesce(raw_data, '{}'::jsonb) || jsonb_build_object(
          'outQty', v_new_out,
          'status', v_new_status,
          'updatedAt', v_now,
          'updatedBy', v_user
        )
    where firestore_document_id = v_po_id;

    -- 2. Insert PO OUT transaction
    v_log_remarks := coalesce(
      v_remarks,
      'Bulk Dispatch (Inv: ' || v_invoice_no || coalesce(', Veh: ' || v_vehicle_no, '') || coalesce(', Trans: ' || v_transporter, '') || ')'
    );

    insert into public.po_transactions (
      firestore_document_id,
      po_id,
      type,
      quantity,
      transaction_date,
      remarks,
      reference_id,
      performed_by,
      created_at,
      raw_data,
      imported_at,
      synced_at
    ) values (
      gen_random_uuid()::text,
      v_po_id,
      'OUT',
      v_qty,
      v_date,
      v_log_remarks,
      v_invoice_no,
      v_user,
      v_now,
      jsonb_build_object(
        'poId', v_po_id,
        'poNo', v_po.po_no,
        'invoiceNo', v_invoice_no,
        'place', v_place,
        'vehicleNo', v_vehicle_no,
        'vehicleSize', v_vehicle_size,
        'transporterName', v_transporter,
        'freight', case when v_idx = 1 then v_freight else 0 end
      ),
      v_now,
      v_now
    );

    -- 3. Resolve Active Master Data product -> Finish Goods row
    v_prod_id := coalesce(nullif(btrim(coalesce(v_po.resolved_product_id, '')), ''), nullif(btrim(coalesce(v_po.product_id_raw, '')), ''));
    v_fg_found := false;
    v_fg_id := null;

    if v_prod_id is not null then
      select *
        into v_fg
      from public.finish_goods
      where (firestore_document_id = v_prod_id or product_id = v_prod_id)
        and coalesce(is_archived, false) = false
      limit 1
      for update;

      if found then
        v_fg_found := true;
        v_fg_id := v_fg.firestore_document_id;
      end if;
    end if;

    if not v_fg_found and nullif(btrim(coalesce(v_po.product_name, '')), '') is not null then
      -- Try matching Active Master Data product first
      select *
        into v_active_prod
      from public.products
      where lower(btrim(item_name)) = lower(btrim(v_po.product_name))
        and coalesce(is_archived, false) = false
        and coalesce((raw_data ->> 'isLegacy')::boolean, false) = false
        and (
          raw_data ->> 'catalogVersion' = '2026_NEW'
          or created_at >= '2026-11-26T00:00:00Z'::timestamptz
        )
      order by case when lower(btrim(coalesce(customer_name, ''))) = lower(btrim(coalesce(v_po.customer_name, ''))) then 0 else 1 end
      limit 1;

      if found then
        v_prod_id := v_active_prod.firestore_document_id;
        select *
          into v_fg
        from public.finish_goods
        where (firestore_document_id = v_prod_id or product_id = v_prod_id)
          and coalesce(is_archived, false) = false
        limit 1
        for update;

        if found then
          v_fg_found := true;
          v_fg_id := v_fg.firestore_document_id;
        end if;
      end if;
    end if;

    if not v_fg_found and v_prod_id is not null then
      -- Create Active Finish Goods row starting from 0 if missing
      v_fg_id := v_prod_id;
      insert into public.finish_goods (
        firestore_document_id,
        product_id,
        product_name,
        customer_id,
        customer_name,
        opening_qty,
        in_qty,
        out_qty,
        closing_balance,
        non_moving_balance,
        rate,
        is_archived,
        created_by,
        updated_by,
        created_at,
        updated_at,
        raw_data,
        imported_at,
        synced_at
      ) values (
        v_fg_id,
        v_fg_id,
        v_po.product_name,
        v_po.customer_id_raw,
        v_po.customer_name,
        0,
        0,
        0,
        0,
        0,
        coalesce(v_po.rate, 0),
        false,
        v_user,
        v_user,
        v_now,
        v_now,
        jsonb_build_object(
          'productId', v_fg_id,
          'productName', v_po.product_name,
          'customerId', v_po.customer_id_raw,
          'customerName', v_po.customer_name,
          'openingQty', 0,
          'inQty', 0,
          'outQty', 0,
          'closingBalance', 0,
          'nonMovingBalance', 0,
          'rate', coalesce(v_po.rate, 0),
          'isArchived', false,
          'createdAt', v_now,
          'createdBy', v_user,
          'updatedAt', v_now,
          'updatedBy', v_user
        ),
        v_now,
        v_now
      )
      on conflict (firestore_document_id) do nothing;

      select *
        into v_fg
      from public.finish_goods
      where firestore_document_id = v_fg_id
      for update;

      v_fg_found := found;
    end if;

    if not v_fg_found then
      raise exception 'Active Finish Goods item not found for PO #% (%).', coalesce(v_po.po_no, v_po_id), coalesce(v_po.product_name, 'Item');
    end if;

    v_fg_new_out := coalesce(v_fg.out_qty, 0) + v_qty;
    v_fg_new_close := coalesce(v_fg.closing_balance, 0) - v_qty;

    if not coalesce(p_allow_negative_fg, false) and v_fg_new_close < 0 then
      raise exception 'Insufficient FG Stock for "%" (Available: %, Dispatch: %). Enable "Allow Short FG" or add FG stock first.',
        coalesce(v_fg.product_name, v_po.product_name, v_fg_id),
        coalesce(v_fg.closing_balance, 0),
        v_qty;
    end if;

    update public.finish_goods
    set out_qty = v_fg_new_out,
        closing_balance = v_fg_new_close,
        updated_at = v_now,
        updated_by = v_user,
        raw_data = coalesce(raw_data, '{}'::jsonb) || jsonb_build_object(
          'outQty', v_fg_new_out,
          'closingBalance', v_fg_new_close,
          'updatedAt', v_now,
          'updatedBy', v_user
        )
    where firestore_document_id = v_fg_id;

    -- Put invoice freight charges on the first row only (FreightCharge deduplicates by invoiceNo and avoids sum double-count)
    v_row_freight := case when v_idx = 1 then v_freight else 0 end;
    v_row_holding := case when v_idx = 1 then v_holding else 0 end;
    v_row_point := case when v_idx = 1 then v_point else '0' end;
    v_row_others := case when v_idx = 1 then v_others else '0' end;

    insert into public.finish_good_transactions (
      firestore_document_id,
      finish_good_id,
      type,
      category,
      quantity,
      remaining_balance,
      rate,
      transaction_date,
      reference_id,
      reference_no,
      invoice_no,
      place,
      transporter_name,
      vehicle_no,
      vehicle_size,
      freight,
      holding,
      point,
      others,
      receiving_status,
      performed_by,
      created_by,
      updated_by,
      created_at,
      updated_at,
      is_archived,
      raw_data,
      imported_at,
      synced_at
    ) values (
      gen_random_uuid()::text,
      v_fg_id,
      'OUT',
      'DISPATCH',
      v_qty,
      v_fg_new_close,
      coalesce(v_po.rate, v_fg.rate, 0),
      v_date,
      v_po_id,
      v_po.po_no,
      v_invoice_no,
      v_place,
      v_transporter,
      v_vehicle_no,
      v_vehicle_size,
      v_row_freight,
      v_row_holding,
      nullif(v_row_point, '')::text,
      nullif(v_row_others, '')::text,
      'PENDING',
      v_user,
      v_user,
      v_user,
      v_now,
      v_now,
      false,
      jsonb_build_object(
        'finishGoodId', v_fg_id,
        'type', 'OUT',
        'category', 'DISPATCH',
        'quantity', v_qty,
        'remainingBalance', v_fg_new_close,
        'rate', coalesce(v_po.rate, v_fg.rate, 0),
        'date', v_date,
        'referenceId', v_po_id,
        'referenceNo', v_po.po_no,
        'poId', v_po_id,
        'poNo', v_po.po_no,
        'customerName', coalesce(v_po.customer_name, v_fg.customer_name),
        'productName', coalesce(v_po.product_name, v_fg.product_name),
        'invoiceNo', v_invoice_no,
        'place', v_place,
        'transporterName', v_transporter,
        'vehicleNo', v_vehicle_no,
        'vehicleSize', v_vehicle_size,
        'freight', v_row_freight,
        'holding', v_row_holding,
        'point', v_row_point,
        'others', v_row_others,
        'receivingStatus', 'PENDING',
        'remarks', v_log_remarks,
        'performedBy', v_user,
        'createdAt', v_now,
        'createdBy', v_user,
        'updatedAt', v_now,
        'updatedBy', v_user,
        'isArchived', false
      ),
      v_now,
      v_now
    );
  end loop;

  return true;
end;
$$;

grant execute on function public.execute_po_bulk_dispatch(jsonb, jsonb, boolean, text) to anon, authenticated;
