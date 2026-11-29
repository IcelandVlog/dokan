-- ============================================================
-- DOKAN — guest checkout
--
-- Run once in Supabase SQL Editor (after schema.sql). Safe to re-run.
-- Lets a visitor who is not signed in place an order. Such orders have
-- no user_id. Guests can only insert; they can't read orders back. The
-- site keeps a copy for the success page. Admins still see every order.
-- ============================================================

drop policy if exists "orders: guest inserts" on public.orders;
create policy "orders: guest inserts"
  on public.orders for insert
  to anon, authenticated
  with check (user_id is null);
