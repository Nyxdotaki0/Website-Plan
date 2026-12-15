-- Provider-neutral billing foundation. No checkout, webhook, or entitlement grant is enabled.
-- Existing nv_has_premium and user_entitlements are deliberately untouched.
begin;
create table public.nv_billing_plans (
  id text primary key check (id in ('premium_monthly','premium_annual')),
  amount_minor integer not null check (amount_minor > 0),
  currency text not null check (currency = 'USD'),
  billing_interval text not null check (billing_interval in ('month','year')),
  enabled boolean not null default false,
  check ((id='premium_monthly' and billing_interval='month') or (id='premium_annual' and billing_interval='year'))
);
insert into public.nv_billing_plans(id,amount_minor,currency,billing_interval,enabled) values
 ('premium_monthly',999,'USD','month',false),('premium_annual',9999,'USD','year',false);
-- A future checkout adapter creates a server-owned, expiring correlation record BEFORE redirect.
create table public.nv_billing_checkout_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  plan_id text not null references public.nv_billing_plans(id),
  provider text not null check (provider ~ '^[a-z][a-z0-9_-]{1,49}$'),
  amount_minor integer not null check (amount_minor>0),
  currency text not null check (currency='USD'),
  provider_checkout_id text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  check (expires_at>created_at),
  unique(provider,provider_checkout_id)
);
create index nv_billing_checkout_user_idx on public.nv_billing_checkout_sessions(user_id);
create table public.nv_billing_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  checkout_session_id uuid not null unique references public.nv_billing_checkout_sessions(id),
  plan_id text not null references public.nv_billing_plans(id),
  provider text not null,
  provider_subscription_id text not null,
  status text not null check (status in ('pending','active','past_due','canceled','expired','refunded','disputed')),
  paid_through timestamptz,
  auto_renews boolean not null default false,
  -- Adapter must establish a trustworthy monotonic revision from authoritative provider state.
  source_revision bigint not null check(source_revision>0),
  updated_at timestamptz not null default now(),
  unique(provider,provider_subscription_id)
);
create index nv_billing_subscription_user_idx on public.nv_billing_subscriptions(user_id);
create table public.nv_billing_events (
  provider text not null,
  provider_event_id text not null,
  subscription_id uuid not null references public.nv_billing_subscriptions(id),
  source_revision bigint not null check(source_revision>0),
  event_kind text not null check(event_kind in ('purchase','renewal','decline','cancel','expire','refund','dispute','reactivate','reconcile')),
  recorded_at timestamptz not null default now(),
  primary key(provider,provider_event_id)
);
-- No raw card data, provider payloads, or secrets in these tables.
-- Explicit grants plus RLS: ordinary API roles cannot read or mutate billing records.
alter table public.nv_billing_plans enable row level security;
alter table public.nv_billing_checkout_sessions enable row level security;
alter table public.nv_billing_subscriptions enable row level security;
alter table public.nv_billing_events enable row level security;
revoke all on public.nv_billing_plans,public.nv_billing_checkout_sessions,public.nv_billing_subscriptions,public.nv_billing_events from public,anon,authenticated;
grant select,insert,update,delete on public.nv_billing_plans,public.nv_billing_checkout_sessions,public.nv_billing_subscriptions,public.nv_billing_events to service_role;
commit;
