-- Ejecuta este archivo completo en Supabase > SQL Editor.
create table if not exists public.autopro_app_state (
    id text primary key check (id = 'main'),
    payload jsonb not null,
    updated_at timestamptz not null default now()
);

create table if not exists public.autopro_publicaciones (
    id uuid primary key,
    titulo text not null check (char_length(titulo) between 1 and 150),
    contenido text not null check (char_length(contenido) <= 10000),
    marca text not null default '' check (char_length(marca) <= 100),
    categoria text not null check (char_length(categoria) between 1 and 100),
    modelo text not null default '' check (char_length(modelo) <= 100),
    anio smallint check (anio is null or anio between 1886 and 2100),
    motor text not null default '' check (char_length(motor) <= 100),
    modulo text not null default '' check (char_length(modulo) <= 500),
    conectores text not null default '' check (char_length(conectores) <= 2000),
    imagen_url text,
    archivos_por_modulo jsonb not null default '[]'::jsonb,
    created_at timestamptz not null default now()
);

alter table public.autopro_publicaciones
    add column if not exists modelo text not null default '',
    add column if not exists anio smallint,
    add column if not exists motor text not null default '',
    add column if not exists modulo text not null default '',
    add column if not exists conectores text not null default '',
    add column if not exists archivos_por_modulo jsonb not null default '[]'::jsonb;

alter table public.autopro_publicaciones
    drop constraint if exists autopro_publicaciones_contenido_check;
alter table public.autopro_publicaciones
    add constraint autopro_publicaciones_contenido_check check (char_length(contenido) <= 10000);
alter table public.autopro_publicaciones
    drop constraint if exists autopro_publicaciones_anio_check;
alter table public.autopro_publicaciones
    add constraint autopro_publicaciones_anio_check
    check (anio is null or anio between 1886 and 2100);
alter table public.autopro_publicaciones
    drop constraint if exists autopro_publicaciones_modelo_check,
    drop constraint if exists autopro_publicaciones_motor_check,
    drop constraint if exists autopro_publicaciones_modulo_check,
    drop constraint if exists autopro_publicaciones_conectores_check;
alter table public.autopro_publicaciones
    add constraint autopro_publicaciones_modelo_check check (char_length(modelo) <= 100),
    add constraint autopro_publicaciones_motor_check check (char_length(motor) <= 100),
    add constraint autopro_publicaciones_modulo_check check (char_length(modulo) <= 500),
    add constraint autopro_publicaciones_conectores_check check (char_length(conectores) <= 2000);

create table if not exists public.autopro_usuarios (
    id uuid primary key,
    nombre text not null check (char_length(nombre) between 1 and 100),
    email text not null,
    rol text not null check (rol in ('Administrador', 'Técnico', 'Colaborador')),
    activo boolean not null default true,
    password_salt text not null,
    password_hash text not null,
    created_at timestamptz not null default now()
);

alter table public.autopro_usuarios
    add column if not exists activo boolean not null default true;

update public.autopro_usuarios
set rol = 'Técnico'
where rol in ('Dueño de taller', 'Aprendiz');

alter table public.autopro_usuarios
    drop constraint if exists autopro_usuarios_rol_check;
alter table public.autopro_usuarios
    add constraint autopro_usuarios_rol_check
    check (rol in ('Administrador', 'Técnico', 'Colaborador'));

create unique index if not exists autopro_usuarios_email_lower_unique
on public.autopro_usuarios (lower(email));

create table if not exists public.autopro_sesiones (
    token_hash text primary key check (char_length(token_hash) = 64),
    user_id uuid not null,
    user_data jsonb not null,
    created_at timestamptz not null default now(),
    last_seen_at timestamptz not null default now(),
    expires_at timestamptz not null
);

alter table public.autopro_sesiones
    add column if not exists last_seen_at timestamptz;
update public.autopro_sesiones
    set last_seen_at = created_at
    where last_seen_at is null;
alter table public.autopro_sesiones
    alter column last_seen_at set default now(),
    alter column last_seen_at set not null;

create index if not exists autopro_sesiones_expires_at_idx
on public.autopro_sesiones (expires_at);

create index if not exists autopro_sesiones_user_id_expires_at_idx
on public.autopro_sesiones (user_id, expires_at);

create index if not exists autopro_sesiones_last_seen_at_idx
on public.autopro_sesiones (last_seen_at);

alter table public.autopro_app_state enable row level security;
alter table public.autopro_publicaciones enable row level security;
alter table public.autopro_usuarios enable row level security;
alter table public.autopro_sesiones enable row level security;

revoke all on public.autopro_app_state from anon, authenticated;
revoke all on public.autopro_publicaciones from anon, authenticated;
revoke all on public.autopro_usuarios from anon, authenticated;
revoke all on public.autopro_sesiones from anon, authenticated;
grant select, insert, update, delete on public.autopro_app_state to service_role;
grant select, insert, update, delete on public.autopro_publicaciones to service_role;
grant select, insert, update, delete on public.autopro_usuarios to service_role;
grant select, insert, update, delete on public.autopro_sesiones to service_role;

create or replace function public.create_autopro_session(
    p_token_hash text,
    p_user_id uuid,
    p_user_data jsonb,
    p_expires_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    active_sessions integer;
begin
    perform pg_advisory_xact_lock(
        hashtextextended('autopro_sesiones:' || p_user_id::text, 0)
    );

    delete from public.autopro_sesiones
    where user_id = p_user_id
        and expires_at <= now();

    select count(*) into active_sessions
    from public.autopro_sesiones
    where user_id = p_user_id
        and expires_at > now();

    if active_sessions >= 2 then
        return false;
    end if;

    insert into public.autopro_sesiones (
        token_hash,
        user_id,
        user_data,
        expires_at,
        last_seen_at
    )
    values (p_token_hash, p_user_id, p_user_data, p_expires_at, now());

    return true;
end;
$$;

revoke all on function public.create_autopro_session(text, uuid, jsonb, timestamptz)
from public, anon, authenticated;
grant execute on function public.create_autopro_session(text, uuid, jsonb, timestamptz)
to service_role;

create or replace function public.save_autopro_state(p_state jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    insert into public.autopro_app_state (id, payload, updated_at)
    values ('main', p_state - 'publicaciones' - 'usuarios', now())
    on conflict (id) do update
        set payload = excluded.payload,
            updated_at = excluded.updated_at;

    delete from public.autopro_publicaciones where true;
    delete from public.autopro_usuarios where true;

    insert into public.autopro_publicaciones (
        id, titulo, contenido, marca, categoria, modelo, anio, motor, modulo,
        conectores, imagen_url, archivos_por_modulo, created_at
    )
    select
        (item ->> 'id')::uuid,
        item ->> 'titulo',
        coalesce(item ->> 'contenido', ''),
        coalesce(item ->> 'marca', ''),
        coalesce(nullif(item ->> 'categoria', ''), 'General'),
        coalesce(item ->> 'modelo', ''),
        nullif(item ->> 'anio', '')::smallint,
        coalesce(item ->> 'motor', ''),
        coalesce(item ->> 'modulo', ''),
        coalesce(item ->> 'conectores', ''),
        nullif(item ->> 'imagen', ''),
        coalesce(item -> 'archivosPorModulo', '[]'::jsonb),
        coalesce((item ->> 'fechaPublicacion')::timestamptz, now())
    from jsonb_array_elements(coalesce(p_state -> 'publicaciones', '[]'::jsonb)) as publications(item);

    insert into public.autopro_usuarios (
        id, nombre, email, rol, activo, password_salt, password_hash, created_at
    )
    select
        (item ->> 'id')::uuid,
        item ->> 'nombre',
        lower(item ->> 'email'),
        item ->> 'rol',
        coalesce((item ->> 'activo')::boolean, true),
        item ->> 'passwordSalt',
        item ->> 'passwordHash',
        coalesce((item ->> 'fechaRegistro')::timestamptz, now())
    from jsonb_array_elements(coalesce(p_state -> 'usuarios', '[]'::jsonb)) as users(item);
end;
$$;

revoke all on function public.save_autopro_state(jsonb) from public, anon, authenticated;
grant execute on function public.save_autopro_state(jsonb) to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
    'autopro-media',
    'autopro-media',
    false,
    5242880,
    array[
        'image/png', 'image/jpeg', 'image/webp', 'image/gif',
        'application/pdf', 'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    ]
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Autopro media is publicly readable" on storage.objects;

drop policy if exists "Autopro service role manages media" on storage.objects;
create policy "Autopro service role manages media"
on storage.objects for all
to service_role
using (bucket_id = 'autopro-media')
with check (bucket_id = 'autopro-media');
