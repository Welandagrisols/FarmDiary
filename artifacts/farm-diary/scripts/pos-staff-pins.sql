-- Farm Diary, Step 5: staff PINs on the POS. Changes nothing in poultry tables.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.pos_staff (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farm_id text NOT NULL REFERENCES public.farms(id) ON DELETE CASCADE,
  name text NOT NULL,
  pin_hash text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS pos_staff_farm_name ON public.pos_staff (farm_id, lower(name));
-- No direct access: the app uses the functions below, so PINs are never readable.
ALTER TABLE public.pos_staff ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_staff FROM anon, authenticated;

ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS staff_id uuid REFERENCES public.pos_staff(id),
  ADD COLUMN IF NOT EXISTS staff_name text;

-- Add a person, or give an existing name a new PIN. Owner and manager only.
CREATE OR REPLACE FUNCTION public.save_pos_staff(p_farm_id text, p_name text, p_pin text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public, extensions AS $$
BEGIN
  IF public.get_farm_role(p_farm_id) NOT IN ('admin','owner','manager') THEN
    RAISE EXCEPTION 'Owner or manager access required';
  END IF;
  IF NULLIF(btrim(p_name), '') IS NULL THEN RAISE EXCEPTION 'Enter the staff name'; END IF;
  IF p_pin IS NULL OR p_pin !~ '^[0-9]{4}$' THEN RAISE EXCEPTION 'PIN must be 4 digits'; END IF;
  IF EXISTS (SELECT 1 FROM public.pos_staff WHERE farm_id = p_farm_id AND active
      AND lower(name) <> lower(btrim(p_name)) AND pin_hash = crypt(p_pin, pin_hash)) THEN
    RAISE EXCEPTION 'Choose a different PIN';
  END IF;
  INSERT INTO public.pos_staff (farm_id, name, pin_hash)
    VALUES (p_farm_id, btrim(p_name), crypt(p_pin, gen_salt('bf')))
  ON CONFLICT (farm_id, lower(name))
    DO UPDATE SET pin_hash = EXCLUDED.pin_hash, active = true;
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_pos_staff(p_staff_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.pos_staff WHERE id = p_staff_id
      AND public.get_farm_role(farm_id) IN ('admin','owner','manager')) THEN
    RAISE EXCEPTION 'Owner or manager access required';
  END IF;
  -- Kept, not erased, so old sales still show who served.
  UPDATE public.pos_staff SET active = false WHERE id = p_staff_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_pos_staff(p_farm_id text)
RETURNS TABLE(id uuid, name text) LANGUAGE sql SECURITY DEFINER SET search_path TO public AS $$
  SELECT s.id, s.name FROM public.pos_staff s
  WHERE s.farm_id = p_farm_id AND s.active
    AND public.get_farm_role(p_farm_id) IN ('admin','owner','manager','cashier','seller')
  ORDER BY s.name;
$$;

CREATE OR REPLACE FUNCTION public.pos_staff_login(p_farm_id text, p_pin text)
RETURNS TABLE(id uuid, name text) LANGUAGE sql SECURITY DEFINER SET search_path TO public, extensions AS $$
  SELECT s.id, s.name FROM public.pos_staff s
  WHERE s.farm_id = p_farm_id AND s.active AND s.pin_hash = crypt(p_pin, s.pin_hash)
    AND public.get_farm_role(p_farm_id) IN ('admin','owner','manager','cashier','seller')
  LIMIT 1;
$$;

-- The name on a sale always comes from the staff list of that farm.
CREATE OR REPLACE FUNCTION public.set_sale_staff_name()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public AS $$
BEGIN
  IF NEW.staff_id IS NULL THEN
    NEW.staff_name := NULL;
  ELSE
    SELECT name INTO NEW.staff_name FROM public.pos_staff
      WHERE id = NEW.staff_id AND farm_id = NEW.farm_id;
    IF NEW.staff_name IS NULL THEN RAISE EXCEPTION 'Unknown staff member'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS set_sale_staff_name_trg ON public.sales;
CREATE TRIGGER set_sale_staff_name_trg BEFORE INSERT ON public.sales
  FOR EACH ROW EXECUTE FUNCTION public.set_sale_staff_name();

REVOKE ALL ON FUNCTION public.save_pos_staff(text,text,text), public.remove_pos_staff(uuid),
  public.list_pos_staff(text), public.pos_staff_login(text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_pos_staff(text,text,text), public.remove_pos_staff(uuid),
  public.list_pos_staff(text), public.pos_staff_login(text,text) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
