-- Farm Diary, Step 3: vegetable sales the way the counter book records them.
-- Changes only sales rules. Poultry tables are not touched. No sales are deleted.
-- Runs all together: if any line fails, nothing changes.
BEGIN;

ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS unit text NOT NULL DEFAULT 'kg',
  ADD COLUMN IF NOT EXISTS variety text,
  ADD COLUMN IF NOT EXISTS sale_date date,
  ADD COLUMN IF NOT EXISTS payment_status text,
  ADD COLUMN IF NOT EXISTS paid_method text,
  ADD COLUMN IF NOT EXISTS paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS paid_by uuid REFERENCES auth.users(id);

-- Fill the new columns for sales already recorded.
UPDATE public.sales SET sale_date = (created_at AT TIME ZONE 'Africa/Nairobi')::date
  WHERE sale_date IS NULL;
UPDATE public.sales SET payment_status = 'paid' WHERE payment_status IS NULL;

ALTER TABLE public.sales
  ALTER COLUMN sale_date SET DEFAULT ((now() AT TIME ZONE 'Africa/Nairobi')::date),
  ALTER COLUMN sale_date SET NOT NULL,
  ALTER COLUMN payment_status SET NOT NULL;

ALTER TABLE public.sales
  DROP CONSTRAINT IF EXISTS sales_payment_method_check,
  DROP CONSTRAINT IF EXISTS sales_unit_check,
  DROP CONSTRAINT IF EXISTS sales_variety_check,
  DROP CONSTRAINT IF EXISTS sales_payment_status_check,
  DROP CONSTRAINT IF EXISTS sales_paid_method_check,
  DROP CONSTRAINT IF EXISTS sales_debt_buyer_check;
ALTER TABLE public.sales
  ADD CONSTRAINT sales_payment_method_check CHECK (payment_method IN ('mpesa','cash','bank','debt')),
  ADD CONSTRAINT sales_unit_check CHECK (unit IN ('kg','pieces','bunches')),
  ADD CONSTRAINT sales_variety_check CHECK (variety IN ('A','B')),
  ADD CONSTRAINT sales_payment_status_check CHECK (payment_status IN ('paid','unpaid')),
  ADD CONSTRAINT sales_paid_method_check CHECK (paid_method IN ('mpesa','cash','bank')),
  ADD CONSTRAINT sales_debt_buyer_check CHECK (
    payment_method <> 'debt'
    OR lower(btrim(buyer_name)) NOT IN ('', 'walk-in buyer'));

-- A normal sale is now complete at once (no second person).
CREATE OR REPLACE FUNCTION public.bind_sale_to_signed_in_seller()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.seller_id := auth.uid();
    NEW.seller_email := COALESCE(auth.jwt() ->> 'email', 'Farm staff');
    NEW.created_at := NOW();
    NEW.status := CASE WHEN NEW.discount_kes > 0 THEN 'discount_pending' ELSE 'recorded' END;
    NEW.payment_status := CASE WHEN NEW.payment_method = 'debt' THEN 'unpaid' ELSE 'paid' END;
    NEW.paid_method := NULL; NEW.paid_at := NULL; NEW.paid_by := NULL;
    NEW.checked_by := NULL; NEW.checked_by_email := NULL;
    NEW.checked_at := NULL; NEW.check_note := NULL;
    NEW.discount_approved_by := NULL; NEW.discount_approved_by_email := NULL;
    NEW.discount_approved_at := NULL; NEW.discount_approval_reason := NULL;
    NEW.void_requested_by := NULL; NEW.void_requested_by_email := NULL;
    NEW.void_requested_at := NULL; NEW.void_request_reason := NULL;
    NEW.voided_by := NULL; NEW.voided_by_email := NULL;
    NEW.voided_at := NULL; NEW.void_reason := NULL;
  ELSIF NEW.payment_status IS NULL THEN
    -- Old book entries loaded from the SQL Editor.
    NEW.payment_status := CASE WHEN NEW.payment_method = 'debt' THEN 'unpaid' ELSE 'paid' END;
  END IF;
  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS sales_insert ON public.sales;
CREATE POLICY sales_insert ON public.sales FOR INSERT TO authenticated
WITH CHECK (
  seller_id = auth.uid()
  AND seller_email = COALESCE(auth.jwt() ->> 'email', '')
  AND public.get_farm_role(farm_id) IN ('admin','owner','manager','seller','cashier')
  AND ((discount_kes = 0 AND status = 'recorded')
    OR (discount_kes > 0 AND status = 'discount_pending'))
  AND checked_by IS NULL AND checked_at IS NULL AND check_note IS NULL
  AND discount_kes <= quantity_kg * unit_price_kes + 0.01
  -- Small allowance so a typed amount such as KES 100 for 3 kg is accepted.
  AND abs(total_kes - GREATEST(0, quantity_kg * unit_price_kes - discount_kes)) < 0.01
  AND discount_approved_by IS NULL AND discount_approved_at IS NULL
  AND discount_approval_reason IS NULL
  AND void_requested_by IS NULL AND void_requested_at IS NULL
  AND void_request_reason IS NULL
  AND voided_by IS NULL AND voided_at IS NULL AND void_reason IS NULL
  AND sale_date <= (now() AT TIME ZONE 'Africa/Nairobi')::date
);

CREATE OR REPLACE FUNCTION public.approve_sale_discount(p_sale_id text, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE sale_row public.sales%ROWTYPE;
BEGIN
  SELECT * INTO sale_row FROM public.sales WHERE id = p_sale_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sale not found'; END IF;
  IF public.get_farm_role(sale_row.farm_id) NOT IN ('admin','owner','manager') THEN
    RAISE EXCEPTION 'Manager approval required';
  END IF;
  IF sale_row.seller_id = auth.uid() THEN
    RAISE EXCEPTION 'A different person must approve the discount';
  END IF;
  IF sale_row.status NOT IN ('discount_pending','pending_check') OR sale_row.discount_kes <= 0
     OR sale_row.discount_approved_at IS NOT NULL THEN
    RAISE EXCEPTION 'Sale is not awaiting discount approval';
  END IF;
  IF NULLIF(BTRIM(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Approval reason is required'; END IF;
  UPDATE public.sales SET status = 'recorded', discount_approved_by = auth.uid(),
    discount_approved_by_email = COALESCE(auth.jwt() ->> 'email', 'Farm staff'),
    discount_approved_at = NOW(), discount_approval_reason = BTRIM(p_reason)
    WHERE id = p_sale_id;
  INSERT INTO public.sales_audit (sale_id, farm_id, actor_id, action, reason, previous_status, new_status)
    VALUES (p_sale_id, sale_row.farm_id, auth.uid(), 'discount_approved', BTRIM(p_reason),
      sale_row.status, 'recorded');
END;
$$;

-- Delete a wrong sale: it stays on record as voided, with the reason.
-- Sellers and cashiers: their own sales entered today. Owner and manager: any sale.
CREATE OR REPLACE FUNCTION public.void_sale(p_sale_id text, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  sale_row public.sales%ROWTYPE;
  my_role text;
BEGIN
  SELECT * INTO sale_row FROM public.sales WHERE id = p_sale_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sale not found'; END IF;
  my_role := public.get_farm_role(sale_row.farm_id);
  IF my_role NOT IN ('admin','owner','manager','seller','cashier') THEN
    RAISE EXCEPTION 'Sales access required';
  END IF;
  IF my_role IN ('seller','cashier') AND (sale_row.seller_id <> auth.uid()
     OR (sale_row.created_at AT TIME ZONE 'Africa/Nairobi')::date
        <> (now() AT TIME ZONE 'Africa/Nairobi')::date) THEN
    RAISE EXCEPTION 'Ask the owner or manager to delete this sale';
  END IF;
  IF sale_row.status = 'voided' THEN RAISE EXCEPTION 'Sale is already deleted'; END IF;
  IF NULLIF(BTRIM(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Reason is required'; END IF;
  UPDATE public.sales SET status = 'voided', voided_by = auth.uid(),
    voided_by_email = COALESCE(auth.jwt() ->> 'email', 'Farm staff'),
    voided_at = NOW(), void_reason = BTRIM(p_reason) WHERE id = p_sale_id;
  INSERT INTO public.sales_audit (sale_id, farm_id, actor_id, action, reason, previous_status, new_status)
    VALUES (p_sale_id, sale_row.farm_id, auth.uid(), 'sale_voided', BTRIM(p_reason),
      sale_row.status, 'voided');
END;
$$;

-- A debtor pays.
CREATE OR REPLACE FUNCTION public.mark_sale_paid(p_sale_id text, p_method text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE sale_row public.sales%ROWTYPE;
BEGIN
  SELECT * INTO sale_row FROM public.sales WHERE id = p_sale_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sale not found'; END IF;
  IF public.get_farm_role(sale_row.farm_id) NOT IN ('admin','owner','manager','seller','cashier') THEN
    RAISE EXCEPTION 'Sales access required';
  END IF;
  IF sale_row.payment_status <> 'unpaid' OR sale_row.status = 'voided' THEN
    RAISE EXCEPTION 'This sale has no debt to pay';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('cash','mpesa','bank') THEN
    RAISE EXCEPTION 'Choose Cash, M-Pesa or Bank';
  END IF;
  UPDATE public.sales SET payment_status = 'paid', paid_method = p_method,
    paid_at = NOW(), paid_by = auth.uid() WHERE id = p_sale_id;
  INSERT INTO public.sales_audit (sale_id, farm_id, actor_id, action, reason, previous_status, new_status)
    VALUES (p_sale_id, sale_row.farm_id, auth.uid(), 'debt_paid', p_method,
      sale_row.status, sale_row.status);
END;
$$;

REVOKE ALL ON FUNCTION public.void_sale(text,text), public.mark_sale_paid(text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.void_sale(text,text), public.mark_sale_paid(text,text) TO authenticated;

-- Stock totals: only kg counts as weight; use the date of the sale.
CREATE OR REPLACE FUNCTION public.get_season_stock_totals(p_farm_id text, p_season_id text, p_today date)
RETURNS TABLE(harvested_kg numeric, sold_kg numeric, lost_kg numeric, issued_kg numeric,
  today_harvested_kg numeric, today_sold_kg numeric, today_lost_kg numeric,
  today_sales_count bigint, today_sales_kes numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF public.get_farm_role(p_farm_id) NOT IN ('admin','owner','manager','storekeeper') THEN
    RAISE EXCEPTION 'Stock totals access required';
  END IF;
  RETURN QUERY SELECT
    COALESCE((SELECT SUM(h.total_kg) FROM public.harvest_records h
      WHERE h.farm_id = p_farm_id AND h.season_id = p_season_id), 0),
    COALESCE((SELECT SUM(s.quantity_kg) FROM public.sales s
      WHERE s.farm_id = p_farm_id AND s.season_id = p_season_id AND s.status <> 'voided'
        AND s.unit = 'kg'), 0),
    COALESCE((SELECT SUM(l.quantity_kg) FROM public.stock_losses l
      WHERE l.farm_id = p_farm_id AND l.season_id = p_season_id), 0),
    COALESCE((SELECT SUM(i.quantity_kg) FROM public.stock_issues i
      WHERE i.farm_id = p_farm_id AND i.season_id = p_season_id
        AND i.status IN ('issued','confirmed')), 0),
    COALESCE((SELECT SUM(h.total_kg) FROM public.harvest_records h
      WHERE h.farm_id = p_farm_id AND h.season_id = p_season_id AND h.harvest_date = p_today), 0),
    COALESCE((SELECT SUM(s.quantity_kg) FROM public.sales s
      WHERE s.farm_id = p_farm_id AND s.season_id = p_season_id AND s.status <> 'voided'
        AND s.unit = 'kg' AND s.sale_date = p_today), 0),
    COALESCE((SELECT SUM(l.quantity_kg) FROM public.stock_losses l
      WHERE l.farm_id = p_farm_id AND l.season_id = p_season_id AND l.loss_date = p_today), 0),
    COALESCE((SELECT COUNT(*) FROM public.sales s
      WHERE s.farm_id = p_farm_id AND s.season_id = p_season_id AND s.status <> 'voided'
        AND s.sale_date = p_today), 0),
    COALESCE((SELECT SUM(s.total_kes) FROM public.sales s
      WHERE s.farm_id = p_farm_id AND s.season_id = p_season_id AND s.status <> 'voided'
        AND s.sale_date = p_today), 0);
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
