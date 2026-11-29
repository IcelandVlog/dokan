-- ============================================================
-- DOKAN — product messages (WhatsApp-style chat on each product page)
--
-- Run this once in Supabase: SQL Editor → New query → paste → Run.
--
-- Who can do what:
--   - A signed-in customer can message about any product, and can
--     see only their own conversation for that product.
--   - The seller who owns the product, and any admin, can see every
--     conversation about that product and reply in any of them.
--   - Anyone can delete their own message. The product's seller and
--     admins can delete any message in their product's chats.
--     Deleted messages stay in the table, shown as "This message was deleted".
-- ============================================================

create table if not exists public.product_messages (
  id            uuid primary key default gen_random_uuid(),
  product_id    text not null references public.products (id) on delete cascade,
  customer_id   uuid not null references auth.users (id) on delete cascade, -- owner of the conversation
  customer_name text not null default '',
  sender_id     uuid not null references auth.users (id) on delete cascade,
  sender_name   text not null default '',
  body          text not null default '' check (char_length(body) <= 1000),
  created_at    timestamptz not null default now(),
  deleted_at    timestamptz
);

create index if not exists product_messages_product_idx
  on public.product_messages (product_id, created_at);

alter table public.product_messages enable row level security;

-- True when the signed-in user is the seller who owns this product.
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
  );
$$;

drop policy if exists "product messages: read" on public.product_messages;
create policy "product messages: read"
  on public.product_messages for select
  to authenticated
  using (
    customer_id = auth.uid()
    or public.is_admin()
    or public.owns_product(product_id)
  );

drop policy if exists "product messages: send" on public.product_messages;
create policy "product messages: send"
  on public.product_messages for insert
  to authenticated
  with check (
    sender_id = auth.uid()
    and (
      customer_id = auth.uid()                -- a customer writing in their own conversation
      or public.is_admin()                     -- staff replying
      or public.owns_product(product_id)
    )
  );

drop policy if exists "product messages: delete" on public.product_messages;
drop policy if exists "product messages: delete own" on public.product_messages;
drop policy if exists "product messages: delete staff" on public.product_messages;
create policy "product messages: delete" -- soft delete: the sender, or staff, may mark a message deleted
  on public.product_messages for update
  to authenticated
  using (
    sender_id = auth.uid()
    or public.is_admin()
    or public.owns_product(product_id)
  )
  with check (
    sender_id = auth.uid()
    or public.is_admin()
    or public.owns_product(product_id)
  );

-- ---------- "Delete for me" ----------
-- Each user can hide a message from their own view only. The message
-- stays for everyone else. Run this file again after updating (it is safe to re-run).
create table if not exists public.product_message_hides (
  message_id uuid not null references public.product_messages (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  primary key (message_id, user_id)
);

alter table public.product_message_hides enable row level security;

drop policy if exists "message hides: own read" on public.product_message_hides;
create policy "message hides: own read"
  on public.product_message_hides for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "message hides: own insert" on public.product_message_hides;
create policy "message hides: own insert"
  on public.product_message_hides for insert
  to authenticated
  with check (user_id = auth.uid());

-- Real-time updates are optional; the page also polls every few seconds.
do $$
begin
  alter publication supabase_realtime add table public.product_messages;
exception when others then
  null; -- already added, or realtime not enabled on this project
end $$;
