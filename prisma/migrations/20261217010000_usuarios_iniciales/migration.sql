-- Usuarios con los que arranca el spa. "admin" ya existe y siempre puede abonar.
-- Se crean SIN contraseña válida ('!' no coincide con ninguna): nadie puede entrar con ellos
-- hasta que el administrador les asigne una en Administración → Usuarios → Contraseña.
INSERT INTO "Usuario" ("usuario", "nombre", "claveHash", "rol", "activo", "puedeAbonar")
VALUES ('ana', 'Ana', '!', 'VENDEDOR', true, true)
ON CONFLICT ("usuario") DO UPDATE SET "puedeAbonar" = true;

-- Si "caja" ya existe se deja como está, con su contraseña.
INSERT INTO "Usuario" ("usuario", "nombre", "claveHash", "rol", "activo", "puedeAbonar")
VALUES ('caja', 'Caja Recepción', '!', 'VENDEDOR', true, false)
ON CONFLICT ("usuario") DO NOTHING;
