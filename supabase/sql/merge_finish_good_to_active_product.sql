create or replace function public.merge_finish_good_to_active_product(
  p_old_fg_id text,
  p_target_product_id text,
  p_target_product_name text,
  p_target_customer_id text,
  p_target_customer_name text,
  p_fallback_rate numeric,
  p_user text
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_user text := coalesce(nullif(btrim(p_user), ''), 'System');
  v_old public.finish_goods%rowtype;
  v_target public.finish_goods%rowtype;
  v_target_fg_id text;
  v_has_target boolean := false;
  v_new_opening numeric;
  v_new_in numeric;
  v_new_out numeric;
  v_new_closing numeric;
  v_new_non_moving numeric;
  v_resolved_rate numeric;
begin
  if nullif(btrim(coalesce(p_old_fg_id, '')), '') is null
     or nullif(btrim(coalesce(p_target_product_id, '')), '') is null then
    raise exception 'Source Finish Good ID and Target Active Product ID are required';
  end if;

  select *
    into v_old
  from public.finish_goods
  where firestore_document_id = p_old_fg_id
  for update;

  if not found then
    raise exception 'Source Finish Good record not found (%)', p_old_fg_id;
  end if;

  -- Case 1: Same ID (just refresh canonical Active Master Data names)
  if p_old_fg_id = p_target_product_id then
    update public.finish_goods
    set product_id = p_target_product_id,
        product_name = p_target_product_name,
        customer_id = coalesce(nullif(p_target_customer_id, ''), customer_id),
        customer_name = coalesce(nullif(p_target_customer_name, ''), customer_name),
        is_archived = false,
        updated_at = v_now,
        updated_by = v_user,
        raw_data = coalesce(raw_data, '{}'::jsonb) || jsonb_build_object(
          'productId', p_target_product_id,
          'productName', p_target_product_name,
          'customerId', coalesce(nullif(p_target_customer_id, ''), customer_id),
          'customerName', coalesce(nullif(p_target_customer_name, ''), customer_name),
          'isArchived', false,
          'updatedAt', v_now,
          'updatedBy', v_user
        )
    where firestore_document_id = p_old_fg_id;

    return true;
  end if;

  -- Check if an active target finish_goods row already exists (by doc ID or product_id)
  select *
    into v_target
  from public.finish_goods
  where (firestore_document_id = p_target_product_id or product_id = p_target_product_id)
    and coalesce(is_archived, false) = false
    and firestore_document_id <> p_old_fg_id
  order by case when firestore_document_id = p_target_product_id then 0 else 1 end
  limit 1
  for update;

  v_has_target := found;

  if v_has_target then
    v_target_fg_id := v_target.firestore_document_id;
    v_new_opening := coalesce(v_target.opening_qty, 0) + coalesce(v_old.opening_qty, 0);
    v_new_in := coalesce(v_target.in_qty, 0) + coalesce(v_old.in_qty, 0);
    v_new_out := coalesce(v_target.out_qty, 0) + coalesce(v_old.out_qty, 0);
    v_new_closing := coalesce(v_target.closing_balance, 0) + coalesce(v_old.closing_balance, 0);
    v_new_non_moving := coalesce(v_target.non_moving_balance, 0) + coalesce(v_old.non_moving_balance, 0);
    v_resolved_rate := case
      when coalesce(v_target.rate, 0) > 0 then v_target.rate
      when coalesce(v_old.rate, 0) > 0 then v_old.rate
      else coalesce(p_fallback_rate, 0)
    end;

    update public.finish_goods
    set product_id = p_target_product_id,
        product_name = p_target_product_name,
        customer_id = coalesce(nullif(p_target_customer_id, ''), v_target.customer_id, v_old.customer_id),
        customer_name = coalesce(nullif(p_target_customer_name, ''), v_target.customer_name, v_old.customer_name),
        opening_qty = v_new_opening,
        in_qty = v_new_in,
        out_qty = v_new_out,
        closing_balance = v_new_closing,
        non_moving_balance = v_new_non_moving,
        rate = v_resolved_rate,
        updated_at = v_now,
        updated_by = v_user,
        raw_data = coalesce(raw_data, '{}'::jsonb) || jsonb_build_object(
          'productId', p_target_product_id,
          'productName', p_target_product_name,
          'customerId', coalesce(nullif(p_target_customer_id, ''), v_target.customer_id, v_old.customer_id),
          'customerName', coalesce(nullif(p_target_customer_name, ''), v_target.customer_name, v_old.customer_name),
          'openingQty', v_new_opening,
          'inQty', v_new_in,
          'outQty', v_new_out,
          'closingBalance', v_new_closing,
          'nonMovingBalance', v_new_non_moving,
          'rate', v_resolved_rate,
          'updatedAt', v_now,
          'updatedBy', v_user
        )
    where firestore_document_id = v_target_fg_id;
  else
    v_target_fg_id := p_target_product_id;
    v_resolved_rate := case
      when coalesce(v_old.rate, 0) > 0 then v_old.rate
      else coalesce(p_fallback_rate, 0)
    end;

    perform 1 from public.finish_goods where firestore_document_id = p_target_product_id;
    if found then
      update public.finish_goods
      set product_id = p_target_product_id,
          product_name = p_target_product_name,
          customer_id = coalesce(nullif(p_target_customer_id, ''), v_old.customer_id),
          customer_name = coalesce(nullif(p_target_customer_name, ''), v_old.customer_name),
          opening_qty = coalesce(v_old.opening_qty, 0),
          in_qty = coalesce(v_old.in_qty, 0),
          out_qty = coalesce(v_old.out_qty, 0),
          closing_balance = coalesce(v_old.closing_balance, 0),
          non_moving_balance = coalesce(v_old.non_moving_balance, 0),
          rate = v_resolved_rate,
          is_archived = false,
          updated_at = v_now,
          updated_by = v_user,
          raw_data = coalesce(v_old.raw_data, '{}'::jsonb) || jsonb_build_object(
            'productId', p_target_product_id,
            'productName', p_target_product_name,
            'customerId', coalesce(nullif(p_target_customer_id, ''), v_old.customer_id),
            'customerName', coalesce(nullif(p_target_customer_name, ''), v_old.customer_name),
            'openingQty', coalesce(v_old.opening_qty, 0),
            'inQty', coalesce(v_old.in_qty, 0),
            'outQty', coalesce(v_old.out_qty, 0),
            'closingBalance', coalesce(v_old.closing_balance, 0),
            'nonMovingBalance', coalesce(v_old.non_moving_balance, 0),
            'rate', v_resolved_rate,
            'isArchived', false,
            'updatedAt', v_now,
            'updatedBy', v_user
          )
      where firestore_document_id = p_target_product_id;
    else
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
        p_target_product_id,
        p_target_product_id,
        p_target_product_name,
        coalesce(nullif(p_target_customer_id, ''), v_old.customer_id),
        coalesce(nullif(p_target_customer_name, ''), v_old.customer_name),
        coalesce(v_old.opening_qty, 0),
        coalesce(v_old.in_qty, 0),
        coalesce(v_old.out_qty, 0),
        coalesce(v_old.closing_balance, 0),
        coalesce(v_old.non_moving_balance, 0),
        v_resolved_rate,
        false,
        coalesce(v_old.created_by, v_user),
        v_user,
        coalesce(v_old.created_at, v_now),
        v_now,
        coalesce(v_old.raw_data, '{}'::jsonb) || jsonb_build_object(
          'productId', p_target_product_id,
          'productName', p_target_product_name,
          'customerId', coalesce(nullif(p_target_customer_id, ''), v_old.customer_id),
          'customerName', coalesce(nullif(p_target_customer_name, ''), v_old.customer_name),
          'openingQty', coalesce(v_old.opening_qty, 0),
          'inQty', coalesce(v_old.in_qty, 0),
          'outQty', coalesce(v_old.out_qty, 0),
          'closingBalance', coalesce(v_old.closing_balance, 0),
          'nonMovingBalance', coalesce(v_old.non_moving_balance, 0),
          'rate', v_resolved_rate,
          'isArchived', false,
          'updatedAt', v_now,
          'updatedBy', v_user
        ),
        now(),
        now()
      );
    end if;
  end if;

  -- Re-point all transactions from old finish_good_id to target finish_good_id
  update public.finish_good_transactions
  set finish_good_id = v_target_fg_id,
      updated_at = v_now,
      updated_by = v_user,
      raw_data = coalesce(raw_data, '{}'::jsonb) || jsonb_build_object(
        'finishGoodId', v_target_fg_id,
        'productId', p_target_product_id,
        'productName', p_target_product_name,
        'customerName', coalesce(nullif(p_target_customer_name, ''), v_old.customer_name),
        'updatedAt', v_now,
        'updatedBy', v_user
      )
  where finish_good_id = p_old_fg_id;

  -- Archive & zero-out the old legacy finish_goods row
  update public.finish_goods
  set opening_qty = 0,
      in_qty = 0,
      out_qty = 0,
      closing_balance = 0,
      non_moving_balance = 0,
      is_archived = true,
      updated_at = v_now,
      updated_by = v_user,
      raw_data = coalesce(raw_data, '{}'::jsonb) || jsonb_build_object(
        'mergedIntoProductId', p_target_product_id,
        'mergedIntoFinishGoodId', v_target_fg_id,
        'mergedAt', v_now,
        'mergedBy', v_user,
        'isArchived', true
      )
  where firestore_document_id = p_old_fg_id;

  return true;
end;
$$;

grant execute on function public.merge_finish_good_to_active_product(text, text, text, text, text, numeric, text) to anon, authenticated;
