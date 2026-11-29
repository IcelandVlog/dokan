-- ============================================================
-- DOKAN — seller bans (temporary or permanent)
--
-- Run AFTER schema.sql and product-messages.sql (this file replaces
-- some functions and policies they define). Safe to re-run.
--
-- What a ban does to a seller:
--   - cannot sign in (the app signs them out),
--   - their products disappear from the shop,
--   - they cannot add, edit or delete products, or reply to customers.
-- A temporary ban ends by itself when its time runs out.
-- Only admins can ban or unban, through admin_set_ban().
-- ============================================================

alter table public.profiles add column if not exists banned_until timestamptz;
alter table public.profiles add column if not exists ban_permanent boolean not null default false;

-- True while the user is banned (permanent, or a temporary ban not yet over).
create or replace function public.is_banned(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = uid
      and (ban_permanent or (banned_until is not null and banned_until > now()))
  );
$$;

-- Sellers who are not banned. Used by the product policies.
create or replace function public.is_seller()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'seller'
  ) and not public.is_banned(auth.uid());
$$;

-- Replaces the version from product-messages.sql: banned sellers cannot reply.
create or replace function public.owns_product(pid text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.products
    where id = pid and seller_id = auth.uid()
  ) and not public.is_banned(auth.uid());
$$;

-- Products of banned sellers are hidden from everyone except admins.
drop policy if exists "products: public read" on public.products;
create policy "products: public read"
  on public.products for select
  to anon, authenticated
  using (
    seller_id is null
    or not public.is_banned(seller_id)
    or public.is_admin()
  );

-- Admin-only: ban a seller for N days, ban permanently, or unban.
-- mode: 'temp' (uses days), 'permanent', 'unban'.
create or replace function public.admin_set_ban(target uuid, mode text, days int default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can ban sellers.';
  end if;
  if not exists (select 1 from public.profiles where id = target and role = 'seller') then
    raise exception 'That account is not a seller.';
  end if;

  if mode = 'temp' then
    if days is null or days < 1 then
      raise exception 'Choose how many days to ban for.';
    end if;
    update public.profiles
       set banned_until = now() + make_interval(days => days), ban_permanent = false
     where id = target;
  elsif mode = 'permanent' then
    update public.profiles
       set ban_permanent = true, banned_until = null
     where id = target;
  elsif mode = 'unban' then
    update public.profiles
       set ban_permanent = false, banned_until = null
     where id = target;
  else
    raise exception 'Unknown ban type.';
  end if;
end;
$$;
