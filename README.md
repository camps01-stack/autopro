# Autopro

Sitio de asistencia técnica automotriz con panel de administración, publicaciones y archivos técnicos.

## Requisitos

- Node.js 22 o superior
- npm
## Ejecución local

Desde la carpeta del proyecto:

```powershell
npm.cmd install
npm.cmd start
```

Abre `http://localhost:3000`. El servidor local escucha solo en la computadora actual.

## Cuentas técnicas

1. Inicia el servidor desde PowerShell con `npm.cmd start` y abre `http://localhost:3000/acceso.html`.
2. Si aún no tienes cuenta, usa **Crear cuenta**. Ingresa nombre, correo y una contraseña de 6 a 128 caracteres. El registro público solo crea cuentas **Técnico**.
3. Después de crear la cuenta, escribe la contraseña y selecciona **Entrar a la biblioteca**. Si el administrador ya creó tu cuenta, omite el registro e inicia sesión con el correo y la contraseña que te proporcionó.
4. Cada cuenta Técnico nueva incluye 1 día de prueba y puede estar abierta en hasta 2 dispositivos a la vez; un tercer inicio se rechaza mientras haya dos sesiones activas. Las sesiones de todos los usuarios se cierran tras 5 minutos sin actividad. En el portal verás los días que quedan; el aviso de renovación aparece dentro de los últimos 3 días. Al vencer el plan se bloquean la biblioteca y el soporte hasta que el Administrador lo renueve.
5. Una vez dentro, podrás explorar la biblioteca organizada por vehículo y módulo; cada publicación muestra solo el diagrama o imagen y su nombre. También puedes enviar dudas, sugerencias de mejora o solicitudes de información a soporte, seguir la conversación y responder en el mismo ticket. El plazo estimado de respuesta es desde el momento hasta aproximadamente 48 horas corridas; no es un tiempo garantizado.
6. Selecciona **Cerrar sesión** al terminar. Si olvidaste la contraseña, solicita ayuda al administrador; el portal no ofrece recuperación automática para cuentas básicas.

## Panel de administración

Abre `http://localhost:3000/admin.html`. Si todavía no hay una cuenta administradora, el panel permite crear la primera.

- **Administrador:** puede publicar, editar y eliminar publicaciones; crear cuentas de los tres tipos; administrar usuarios, sus roles y suscripciones de 1, 3, 6 o 12 meses, suspender planes y definir vigencias personalizadas en días o por fecha; consultar usuarios en línea y sesiones activas, y cerrar todas las sesiones de otra cuenta; gestionar tickets desde la bandeja independiente de soporte; e importar y exportar respaldos.
- **Colaborador:** puede publicar contenido nuevo, crear cuentas Técnico y responder tickets desde la bandeja independiente. No puede editar ni eliminar publicaciones, administrar cuentas existentes ni usar respaldos.
- **Técnico:** consulta la biblioteca y puede crear y responder sus propios tickets de soporte.

Las cuentas Técnico nuevas, ya sean de registro público o creadas desde el panel, reciben 1 día de prueba. Los planes se calculan por meses calendario; renovar el mismo plan suma tiempo al vencimiento vigente, mientras cambiar a otro plan comienza hoy sin sumar el plan anterior. Al suspender un plan se bloquea el acceso y se pausa el contador; al reactivarlo se conservan los días restantes. El Administrador también puede asignar una cantidad personalizada de días o elegir una fecha de vencimiento. Las cuentas antiguas sin suscripción conservan acceso hasta que se les asigne su primer plan.

En **Cuentas registradas**, el Administrador ve cuántas cuentas están en línea y cuántas sesiones vigentes tiene cada usuario. Se considera en línea si el portal ha enviado actividad en los últimos 2 minutos; las sesiones que no registran actividad durante 5 minutos se cierran y dejan de contar como dispositivos activos. La actividad se comparte entre pestañas del mismo navegador para que una pestaña inactiva no cierre otra que sí está en uso. Las sesiones activas también vencen después de 8 horas.

Las respuestas de Administradores y Colaboradores se muestran como **Soporte Técnico**, sin exponer sus nombres personales.
En la bandeja, Administradores y Colaboradores pueden marcar cada consulta como vista o pendiente; el contador indica las consultas sin revisar y un nuevo mensaje de un Técnico vuelve a marcar el ticket como pendiente. Los Técnicos también pueden marcar las respuestas como leídas/recibidas; las nuevas respuestas aparecen en el contador del botón de soporte.

El panel protege la cuenta administradora con la que iniciaste sesión y requiere que quede al menos un administrador activo. Si un usuario suspendido ingresa su contraseña correcta, verá un aviso para comunicarse con el administrador; las credenciales incorrectas siguen recibiendo un mensaje genérico.

### Restablecer la contraseña de administrador

Configura `AUTOPRO_ADMIN_RESET_TOKEN` con un valor aleatorio de al menos 32 caracteres y `AUTOPRO_ADMIN_RESET_TOKEN_EXPIRES_AT` con una fecha ISO 8601 futura. Reinicia el servidor y utiliza el token en el formulario de restablecimiento de `admin.html` antes de su vencimiento. Al caducar, el servidor lo rechaza; elimina ambos valores después del restablecimiento.

Las publicaciones y sus referencias se guardan en `data.json`; los medios se guardan en `uploads/`. Se aceptan imágenes, PDF y documentos Word/Excel (DOC, DOCX, XLS, XLSX) de hasta 5 MB en local. Cada módulo admite hasta 10 adjuntos y cada publicación hasta 50.

El portal de usuarios está separado de la página principal: abre `http://localhost:3000/acceso.html` para crear una cuenta Técnico o iniciar sesión. Tras autenticarse, los usuarios pueden consultar la biblioteca en modo de solo lectura, organizada en carpetas virtuales por marca, modelo, año, motor y módulo. Si una publicación incluye varios módulos, aparecerá en cada carpeta correspondiente. El diagrama o imagen de la publicación y los archivos adjuntos de cada módulo se muestran dentro de su carpeta; las imágenes se previsualizan y los demás archivos se pueden abrir o descargar. Las marcas se ordenan por cantidad global de aperturas de sus carpetas; los empates se resuelven alfabéticamente. Solo se guarda la marca y su contador, sin registrar la identidad de quien la abre. Los datos del vehículo y del módulo siguen disponibles para la búsqueda, aunque no se muestran como ficha pública. Estas carpetas son una vista: no mueven archivos ni requieren cambios en la base de datos. Chevrolet, Honda, Toyota y Ford/Explorer muestran los logos entregados en `brand-logos/`; otras marcas conservan insignias visuales. Administradores y Colaboradores pueden crear publicaciones; solo el Administrador puede editarlas o eliminarlas. Los artículos no se envían a la página principal ni a su API pública.

## Importar y exportar respaldos

El panel ofrece estas opciones:

- **Exportar respaldo ZIP:** descarga `data.json` y los medios vinculados a las publicaciones. Incluye cuentas con hashes de contraseña y registros de clientes; no incluye contraseñas en texto plano.
- **Importar respaldo ZIP:** restaura todos esos datos. La importación reemplaza la base actual y exige que el respaldo conserve la cuenta administradora con la que se inició sesión. El límite es 50 MB en local y 4 MB en Vercel.

Conserva el ZIP en un lugar privado: puede contener datos personales de clientes y hashes de credenciales.

## Datos y configuración

- `data.json`: almacenamiento local de cuentas, registros y publicaciones. No debe subirse a GitHub.
- `data.seed.json`: datos iniciales públicos usados cuando se crea un almacén vacío.
- `uploads/`: imágenes y documentos cargados. No debe subirse a GitHub.
- `supabase/schema.sql`: esquema SQL, permisos y bucket de archivos para Supabase.
- `AUTOPRO_DATA_DIR`: carpeta persistente para `data.json` y `uploads/`; por defecto se usa la carpeta del proyecto.
- `HOST` y `PORT`: dirección y puerto del servidor. Por defecto, `HOST` es `127.0.0.1` y `PORT` es `3000`.

## Conectar con Supabase

Las publicaciones se organizan por marca, modelo, año, motor y módulos repetibles; cada módulo puede tener varios archivos adjuntos. También se puede conservar un diagrama o imagen opcional. Los campos heredados de categoría, conectores e información técnica se mantienen en el almacenamiento para compatibilidad, pero ya no aparecen en el editor ni en las fichas. La aplicación puede trabajar en modo local o usar Supabase para guardar sus datos y medios. El servidor guarda perfiles (con roles) en `autopro_usuarios`, publicaciones en `autopro_publicaciones` y otros datos del sitio en `autopro_app_state`; imágenes, PDF y documentos Word/Excel se guardan en el bucket privado `autopro-media` (máximo 5 MB en local y 4 MB por archivo en Vercel). En Vercel se entregan mediante enlaces firmados temporales tras verificar la sesión.

1. Crea un proyecto en [Supabase](https://supabase.com/) y guarda la contraseña de la base de datos en un lugar seguro.
2. En el proyecto, abre **SQL Editor > New query**. Copia y ejecuta el contenido completo de `supabase/schema.sql`. También debes volver a ejecutar este archivo si ya tenías el esquema: agrega o actualiza los campos de los módulos y sus adjuntos, incorpora el estado activo/suspendido de las cuentas, migra los roles Dueño de taller y Aprendiz a Técnico, habilita Colaborador, permite publicaciones sin el antiguo campo de contenido, actualiza la función de guardado y permite los formatos de medios en el bucket privado. También instala la función transaccional que limita a dos las sesiones simultáneas de cada cuenta Técnico; ejecútalo antes de publicar esta versión. Los tickets y las suscripciones se guardan en el estado de la aplicación, sin columnas adicionales. El acceso a los datos y medios se gestiona desde el backend.
3. En **Project Settings > API Keys > Secret keys**, crea o copia la **Secret key** (empieza con `sb_secret_`) y copia también el **Project URL**. La clave tiene privilegios elevados: no la coloques en `admin.js`, `app.js`, HTML, ni en una variable `VITE_*` o `NEXT_PUBLIC_*`. La antigua `service_role` también se admite si tu proyecto solo muestra esa.
4. Copia `.env.example` como `.env` en la raíz y reemplaza los valores de `SUPABASE_URL` y `SUPABASE_SECRET_KEY`. `.env` está excluido de Git. No compartas ni publiques esta clave.
5. Ejecuta `npm.cmd install` si aún no instalaste las dependencias, luego `npm.cmd start` y abre `http://localhost:3000`. En el primer inicio con Supabase vacío, el servidor copia el contenido de `data.json` si existe; de lo contrario, usa `data.seed.json`.
6. Visita `http://localhost:3000/admin.html`, crea la cuenta administradora inicial e inicia sesión. Desde el panel puedes crear Administradores, Colaboradores y Técnicos. El registro público de `/acceso.html` solo permite crear cuentas Técnico.
7. En el panel, crea publicaciones indicando marca, modelo, año y motor; agrega uno o varios módulos y adjunta hasta 10 archivos a cada módulo (50 por publicación). El diagrama o imagen sigue siendo opcional. Al editar, los archivos actuales se conservan; puedes añadir nuevos o quitar los que ya no correspondan. El bucket de medios es privado y el backend autoriza los enlaces según la sesión. Los usuarios autenticados pueden abrir o descargar los archivos; ningún sistema web puede impedir por completo que alguien los copie, fotografíe o guarde desde su navegador.
8. Para Vercel, configura `SUPABASE_URL` y `SUPABASE_SECRET_KEY` como variables de entorno privadas. Solo si todavía no existe una cuenta administradora, configura temporalmente `AUTOPRO_ADMIN_SETUP_TOKEN` para crearla de forma segura.

La autenticación y las sesiones se gestionan desde el backend Autopro; perfiles, roles y hashes de contraseña se almacenan en `autopro_usuarios`, y las sesiones persistentes de Vercel en `autopro_sesiones`. Supabase Auth no está activado en esta integración. Vercel requiere Supabase para que los datos, sesiones y medios sobrevivan entre ejecuciones. La Secret key solo se utiliza en el servidor. En un Supabase completamente vacío, la primera visita a la API carga `data.seed.json`; si encuentra usuarios o publicaciones sin un estado inicial, no reemplaza esos datos. En Vercel, imágenes y respaldos de importación tienen un límite de 4 MB por los límites de solicitudes de Functions; la exportación ZIP también está limitada a 4 MB.

## Despliegue en Vercel

### 1. Preparar GitHub

1. El remoto `origin` apunta a `https://github.com/camps01-stack/autopro.git`; la rama `main` está conectada al despliegue de producción.
2. Para publicar cambios futuros, revisa `git status --short`, agrega solo los archivos revisados, crea un commit y ejecuta `git push origin main`.
3. No subas `.env`, `data.json`, `uploads/`, respaldos ZIP ni `node_modules/`; `.gitignore` los excluye. `.env.example` debe conservar valores de muestra, nunca credenciales reales.

### 2. Preparar Supabase

1. Abre tu proyecto Supabase y entra en **SQL Editor > New query**.
2. Copia el contenido actualizado de `supabase/schema.sql` y ejecútalo antes del despliegue. Además de las tablas existentes, crea la tabla `autopro_sesiones` que Vercel necesita, la función transaccional para limitar las sesiones de Técnicos y los campos de latido que permiten mostrar actividad en línea; también agrega los adjuntos por módulo y permite sus tipos de archivo en Storage.
3. En **Project Settings > API Keys**, copia el **Project URL** y una **Secret key** (`sb_secret_...`). Si tu proyecto solo ofrece la clave antigua, también se acepta `service_role`.
4. No pegues la Secret key en archivos frontend, GitHub, chats ni en variables con prefijo `VITE_` o `NEXT_PUBLIC_`.

### 3. Importar el proyecto en Vercel

1. Entra en [Vercel](https://vercel.com/), elige **Add New > Project** y conecta GitHub.
2. Importa el repositorio de Autopro. Deja **Framework Preset** en **Other** y el directorio raíz como `./`.
3. No configures un comando de build ni una carpeta de salida: los archivos estáticos se sirven desde la raíz y `api/[...path].mjs` atiende las rutas del backend.
4. En **Environment Variables**, agrega `SUPABASE_URL` con el Project URL y `SUPABASE_SECRET_KEY` con la Secret key. Selecciona **Production**, **Preview** y **Development** según dónde quieras usarlas.
5. Si ya existe un administrador en Supabase, no necesitas una clave de configuración inicial. Si aún no existe, genera una clave aleatoria de al menos 32 caracteres (por ejemplo, con `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`), guárdala temporalmente en Vercel como `AUTOPRO_ADMIN_SETUP_TOKEN` y no la publiques.
6. Pulsa **Deploy**. Vercel usa Node.js 22.x según `package.json`. La primera compilación puede tardar unos minutos.

### 4. Comprobar y crear el primer administrador

1. Abre el dominio HTTPS asignado por Vercel y revisa `/api/health`; debe responder con estado `ok`.
2. Abre `/admin.html`. Si ya tienes administrador, inicia sesión con esa cuenta.
3. Si la instalación todavía no tiene administrador, crea uno desde esa pantalla usando el valor temporal de `AUTOPRO_ADMIN_SETUP_TOKEN`.
4. Después de crear la cuenta, elimina `AUTOPRO_ADMIN_SETUP_TOKEN` en **Vercel > Settings > Environment Variables** y vuelve a desplegar. Conserva solo `SUPABASE_URL` y `SUPABASE_SECRET_KEY`.
5. Desde el panel, el Administrador puede crear usuarios de cualquiera de los tres roles, subir y administrar publicaciones y responder tickets. El Colaborador puede subir publicaciones nuevas, crear cuentas Técnico y responder tickets. Los medios se guardan en el bucket privado de Supabase y se entregan mediante enlaces temporales solo a usuarios autenticados.

### 5. Cambios y límites

- Cada cambio que subas a la rama conectada de GitHub dispara un nuevo despliegue en Vercel.
- En Vercel, cada medio adjunto y cada archivo ZIP importado debe pesar como máximo 4 MB. El panel muestra el límite efectivo del hosting.
- La exportación de respaldo se limita a 4 MB en Vercel. Si el ZIP es mayor, usa las herramientas de exportación de Supabase para respaldar la base de datos y Storage.
- Mantén privados los respaldos locales: contienen datos de usuarios y hashes de contraseña.

Si una función da error al iniciar, revisa **Vercel > Project > Deployments > Functions/Logs** y confirma que las dos variables de Supabase estén configuradas para el entorno del despliegue.

## GitHub

El repositorio se preparó para publicarse como **público**, según tu elección. `data.json`, `uploads/`, `.env`, `.vercel/`, respaldos ZIP y archivos temporales están excluidos por `.gitignore`; `.env.example` contiene solo valores de muestra. `data.seed.json` sí se publica e incluye los datos de contacto que se mostrarán al crear una instalación nueva.

Antes de subir, revisa `git status --short` y confirma que no aparezcan `.env`, `data.json`, `uploads/` ni respaldos. No subas el ZIP de respaldo: contiene la configuración local y exportaciones privadas de Supabase, incluidos hashes de contraseña.

