-- Límite diario de uso de Google Maps (para no pasar de la capa gratuita).
-- La función get-maps-key reserva un cupo antes de cada carga de mapa o búsqueda:
--   carga    = cada mapa de Google que se crea en la página (máx. 100 al día)
--   busqueda = cada búsqueda de lugar con Google (máx. 50 al día)
-- Además limita por conexión (IP cifrada) para que una sola persona no gaste el cupo de todos.
-- Si no hay cupo, la web usa OpenStreetMap, que es gratis.

create table if not exists public.maps_uso (
  dia  date not null,
  tipo text not null check (tipo in ('carga', 'busqueda')),
  n    int  not null default 0,
  primary key (dia, tipo)
);

create table if not exists public.maps_uso_ip (
  dia  date not null,
  tipo text not null check (tipo in ('carga', 'busqueda')),
  ip   text not null, -- hash SHA-256 de la IP con la fecha: no se guarda la IP real
  n    int  not null default 0,
  primary key (dia, tipo, ip)
);

alter table public.maps_uso enable row level security;
alter table public.maps_uso_ip enable row level security;
-- Sin políticas: nadie con la clave pública puede leer ni escribir; solo las funciones de abajo.
revoke all on public.maps_uso, public.maps_uso_ip from anon, authenticated;

-- Reserva un cupo. Devuelve true si hay cupo (y lo descuenta). Atómico: nunca pasa del máximo.
create or replace function public.maps_reservar(p_tipo text, p_ip text, p_max int, p_max_ip int)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  d date := (now() at time zone 'America/Guayaquil')::date;
  n_ip int;
  n_total int;
begin
  insert into maps_uso_ip as u (dia, tipo, ip, n) values (d, p_tipo, p_ip, 1)
  on conflict (dia, tipo, ip) do update set n = u.n + 1
  returning n into n_ip;
  if n_ip > p_max_ip then
    return false;
  end if;

  insert into maps_uso as u (dia, tipo, n) values (d, p_tipo, 1)
  on conflict (dia, tipo) do update set n = u.n + 1 where u.n < p_max
  returning n into n_total;

  -- Limpieza ocasional de días viejos
  if random() < 0.05 then
    delete from maps_uso_ip where dia < d - 2;
    delete from maps_uso where dia < d - 90;
  end if;

  return n_total is not null;
end;
$$;

revoke all on function public.maps_reservar(text, text, int, int) from public, anon, authenticated;
grant execute on function public.maps_reservar(text, text, int, int) to service_role;

-- Uso de hoy y de los últimos días, para el panel de administración
create or replace function public.admin_maps_uso(p_dias int default 7)
returns table (dia date, cargas int, busquedas int)
language sql
stable
security definer
set search_path = public
as $$
  select u.dia,
         coalesce(sum(u.n) filter (where u.tipo = 'carga'), 0)::int,
         coalesce(sum(u.n) filter (where u.tipo = 'busqueda'), 0)::int
  from maps_uso u
  where is_admin()
    and u.dia > (now() at time zone 'America/Guayaquil')::date - greatest(1, least(p_dias, 90))
  group by u.dia
  order by u.dia desc;
$$;

revoke all on function public.admin_maps_uso(int) from public, anon;
grant execute on function public.admin_maps_uso(int) to authenticated;
