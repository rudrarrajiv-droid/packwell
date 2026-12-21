-- Atomic RPC to save Job Costing P/L (Dec 2026+ workflow), mark Job Card COMPLETED,
-- and idempotently sync Manufactured Box Qty to Active Finish Goods on Manf Date.

create or replace function public.sync_job_costing_completion_and_fg(
  p_job_id text,
  p_costing_data jsonb,
  p_sync_fg boolean,
  p_fg_product_id text,
  p_fg_product_name text,
  p_fg_customer_id text,
  p_fg_customer_name text,
  p_fg_rate numeric,
  p_manf_qty numeric,
  p_manf_date text,
  p_mark_completed boolean,
  p_user text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_user text := coalesce(nullif(btrim(p_user), ''), 'System');
  v_job_id text := nullif(btrim(coalesce(p_job_id, '')), '');
  v_job_card public.job_cards%rowtype;
  v_jc_no text;
  v_prev_costing jsonb;
  v_final_costing jsonb;
  v_prev_tx_id text;
  v_prev_qty numeric;
  v_prev_date text;
  v_prev_fg_id text;
  v_eff_date text;
  v_existing_tx public.finish_good_transactions%rowtype;
  v_prev_fg public.finish_goods%rowtype;
  v_fg public.finish_goods%rowtype;
  v_net_bal numeric;
  v_new_in_qty numeric;
  v_new_closing numeric;
  v_eff_rate numeric;
  v_new_tx_id text;
  v_completion_status text;
  v_completed_at timestamptz;
  v_completed_by text;
begin
  if v_job_id is null then
    raise exception 'Job Card ID is required';
  end if;

  select *
    into v_job_card
  from public.job_cards
  where firestore_document_id = v_job_id
  for update;

  if not found then
    raise exception 'Job Card not found: %', v_job_id;
  end if;

  v_jc_no := coalesce(nullif(v_job_card.job_card_no, ''), v_job_card.raw_data ->> 'jobCardNo', v_job_id);
  v_prev_costing := coalesce(v_job_card.raw_data -> 'costingData', '{}'::jsonb);
  v_final_costing := coalesce(p_costing_data, '{}'::jsonb);

  v_prev_tx_id := nullif(btrim(coalesce(v_prev_costing ->> 'fgSyncedTxId', v_final_costing ->> 'fgSyncedTxId', '')), '');
  v_prev_qty := coalesce(
    nullif(v_prev_costing ->> 'fgSyncedQty', '')::numeric,
    nullif(v_final_costing ->> 'fgSyncedQty', '')::numeric,
    0
  );
  v_prev_date := nullif(btrim(coalesce(v_prev_costing ->> 'fgSyncedDate', v_final_costing ->> 'fgSyncedDate', '')), '');
  v_prev_fg_id := nullif(btrim(coalesce(v_prev_costing ->> 'fgSyncedProductId', v_final_costing ->> 'fgSyncedProductId', '')), '');

  if p_sync_fg then
    v_eff_date := coalesce(nullif(btrim(coalesce(p_manf_date, '')), ''), to_char(v_now, 'YYYY-MM-DD'));

    if v_prev_tx_id is not null then
      select *
        into v_existing_tx
      from public.finish_good_transactions
      where firestore_document_id = v_prev_tx_id
        and coalesce(is_archived, false) = false
      for update;
    end if;

    if v_prev_tx_id is not null
       and v_existing_tx.firestore_document_id is not null
       and coalesce(p_manf_qty, 0) > 0
       and v_prev_fg_id = nullif(btrim(coalesce(p_fg_product_id, '')), '')
       and v_prev_qty = p_manf_qty
       and v_prev_date = v_eff_date then
      -- Already synced with identical product, qty, and date: preserve sync metadata without duplicating stock
      v_final_costing := v_final_costing || jsonb_build_object(
        'fgSyncedTxId', v_prev_tx_id,
        'fgSyncedQty', v_prev_qty,
        'fgSyncedDate', v_prev_date,
        'fgSyncedProductId', v_prev_fg_id
      );
    else
      -- Reverse any prior Job-Costing-synced FG transaction if present
      if v_existing_tx.firestore_document_id is not null then
        select *
          into v_prev_fg
        from public.finish_goods
        where firestore_document_id = coalesce(v_prev_fg_id, v_existing_tx.finish_good_id)
        for update;

        if found then
          if coalesce(p_manf_qty, 0) > 0 and v_prev_fg.firestore_document_id = nullif(btrim(coalesce(p_fg_product_id, '')), '') then
            v_net_bal := coalesce(v_prev_fg.closing_balance, 0) - v_prev_qty + p_manf_qty;
          else
            v_net_bal := coalesce(v_prev_fg.closing_balance, 0) - v_prev_qty;
          end if;

          if v_net_bal < 0 then
            raise exception 'Cannot reduce/reverse Manf Qty: % pcs already dispatched from Finish Goods stock.', abs(v_net_bal);
          end if;

          update public.finish_goods
          set in_qty = greatest(0, coalesce(in_qty, 0) - v_prev_qty),
              closing_balance = coalesce(closing_balance, 0) - v_prev_qty,
              updated_at = v_now,
              updated_by = v_user,
              raw_data = coalesce(raw_data, '{}'::jsonb) || jsonb_build_object(
                'inQty', greatest(0, coalesce(in_qty, 0) - v_prev_qty),
                'closingBalance', coalesce(closing_balance, 0) - v_prev_qty,
                'updatedAt', v_now,
                'updatedBy', v_user
              )
          where firestore_document_id = v_prev_fg.firestore_document_id;
        end if;

        delete from public.finish_good_transactions
        where firestore_document_id = v_existing_tx.firestore_document_id;
      end if;

      v_final_costing := v_final_costing || jsonb_build_object(
        'fgSyncedTxId', null,
        'fgSyncedQty', null,
        'fgSyncedDate', null,
        'fgSyncedProductId', null
      );

      -- Insert new FG inward if p_manf_qty > 0
      if coalesce(p_manf_qty, 0) > 0 then
        if nullif(btrim(coalesce(p_fg_product_id, '')), '') is null then
          raise exception 'Active Finish Good Product ID is required for FG inward';
        end if;

        select *
          into v_fg
        from public.finish_goods
        where firestore_document_id = p_fg_product_id
        for update;

        if found then
          v_new_in_qty := coalesce(v_fg.in_qty, 0) + p_manf_qty;
          v_new_closing := coalesce(v_fg.closing_balance, 0) + p_manf_qty;
          v_eff_rate := case when coalesce(v_fg.rate, 0) > 0 then v_fg.rate else coalesce(p_fg_rate, 0) end;

          update public.finish_goods
          set product_id = p_fg_product_id,
              product_name = coalesce(nullif(btrim(p_fg_product_name), ''), product_name),
              customer_id = coalesce(nullif(btrim(p_fg_customer_id), ''), customer_id),
              customer_name = coalesce(nullif(btrim(p_fg_customer_name), ''), customer_name),
              in_qty = v_new_in_qty,
              closing_balance = v_new_closing,
              rate = v_eff_rate,
              is_archived = false,
              updated_at = v_now,
              updated_by = v_user,
              raw_data = coalesce(raw_data, '{}'::jsonb) || jsonb_build_object(
                'productId', p_fg_product_id,
                'productName', coalesce(nullif(btrim(p_fg_product_name), ''), v_fg.product_name),
                'customerId', coalesce(nullif(btrim(p_fg_customer_id), ''), v_fg.customer_id),
                'customerName', coalesce(nullif(btrim(p_fg_customer_name), ''), v_fg.customer_name),
                'inQty', v_new_in_qty,
                'closingBalance', v_new_closing,
                'rate', v_eff_rate,
                'isArchived', false,
                'updatedAt', v_now,
                'updatedBy', v_user
              )
          where firestore_document_id = p_fg_product_id;
        else
          v_new_in_qty := p_manf_qty;
          v_new_closing := p_manf_qty;
          v_eff_rate := coalesce(p_fg_rate, 0);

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
            p_fg_product_id,
            p_fg_product_id,
            nullif(btrim(p_fg_product_name), ''),
            nullif(btrim(p_fg_customer_id), ''),
            nullif(btrim(p_fg_customer_name), ''),
            0,
            v_new_in_qty,
            0,
            v_new_closing,
            0,
            v_eff_rate,
            false,
            v_user,
            v_user,
            v_now,
            v_now,
            jsonb_build_object(
              'productId', p_fg_product_id,
              'productName', nullif(btrim(p_fg_product_name), ''),
              'customerId', nullif(btrim(p_fg_customer_id), ''),
              'customerName', nullif(btrim(p_fg_customer_name), ''),
              'openingQty', 0,
              'inQty', v_new_in_qty,
              'outQty', 0,
              'closingBalance', v_new_closing,
              'nonMovingBalance', 0,
              'rate', v_eff_rate,
              'isArchived', false,
              'createdAt', v_now,
              'createdBy', v_user,
              'updatedAt', v_now,
              'updatedBy', v_user
            ),
            v_now,
            v_now
          );
        end if;

        v_new_tx_id := gen_random_uuid()::text;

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
          v_new_tx_id,
          p_fg_product_id,
          'IN',
          'REGULAR',
          p_manf_qty,
          v_new_closing,
          v_eff_rate,
          v_eff_date,
          v_job_id,
          v_jc_no,
          v_user,
          v_user,
          v_user,
          v_now,
          v_now,
          false,
          jsonb_build_object(
            'finishGoodId', p_fg_product_id,
            'type', 'IN',
            'category', 'REGULAR',
            'quantity', p_manf_qty,
            'remainingBalance', v_new_closing,
            'rate', v_eff_rate,
            'date', v_eff_date,
            'referenceId', v_job_id,
            'referenceNo', v_jc_no,
            'productName', nullif(btrim(p_fg_product_name), ''),
            'customerName', nullif(btrim(p_fg_customer_name), ''),
            'remarks', 'Auto-inward from Job Costing (JC #' || v_jc_no || ')',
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

        v_final_costing := v_final_costing || jsonb_build_object(
          'fgSyncedTxId', v_new_tx_id,
          'fgSyncedQty', p_manf_qty,
          'fgSyncedDate', v_eff_date,
          'fgSyncedProductId', p_fg_product_id
        );
      end if;
    end if;
  end if;

  -- Update job_cards costingData (+ mark COMPLETED when Manf Qty entered for Dec+ job cards)
  if p_mark_completed and coalesce(p_manf_qty, 0) > 0 and coalesce(v_job_card.status, '') <> 'DELETED' then
    v_completed_at := coalesce(v_job_card.completed_at, v_now);
    v_completed_by := coalesce(nullif(v_job_card.completed_by, ''), v_user);
    v_completion_status := coalesce(
      nullif(v_job_card.completion_status, ''),
      case
        when v_job_card.expected_delivery_at is not null and v_now > v_job_card.expected_delivery_at then 'DELAYED'
        else 'ON TIME'
      end
    );

    update public.job_cards
    set status = 'COMPLETED',
        produced_qty = p_manf_qty,
        completed_at = v_completed_at,
        completed_by = v_completed_by,
        completion_status = v_completion_status,
        updated_at = v_now,
        updated_by = v_user,
        raw_data = coalesce(raw_data, '{}'::jsonb) || jsonb_build_object(
          'costingData', v_final_costing,
          'status', 'COMPLETED',
          'producedQty', p_manf_qty,
          'producedQuantity', p_manf_qty,
          'completedAt', v_completed_at,
          'completedBy', v_completed_by,
          'completionStatus', v_completion_status,
          'updatedAt', v_now,
          'updatedBy', v_user
        )
    where firestore_document_id = v_job_id;

    -- Ensure completed Job Card does not hold stale reel reservations
    update public.reels
    set reserved_for_jc = null,
        active_reserved_weight = 0,
        updated_at = v_now,
        updated_by = v_user,
        raw_data = coalesce(raw_data, '{}'::jsonb) || jsonb_build_object(
          'reservedForJC', null,
          'activeReservedWeight', 0,
          'updatedAt', v_now,
          'updatedBy', v_user
        )
    where reserved_for_jc = v_job_id;
  else
    update public.job_cards
    set updated_at = v_now,
        updated_by = v_user,
        raw_data = coalesce(raw_data, '{}'::jsonb) || jsonb_build_object(
          'costingData', v_final_costing,
          'updatedAt', v_now,
          'updatedBy', v_user
        )
    where firestore_document_id = v_job_id;
  end if;

  return v_final_costing;
end;
$$;

grant execute on function public.sync_job_costing_completion_and_fg(
  text, jsonb, boolean, text, text, text, text, numeric, numeric, text, boolean, text
) to anon, authenticated;
