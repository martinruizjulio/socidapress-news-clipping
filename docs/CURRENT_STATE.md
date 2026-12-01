# CURRENT_STATE — SocidaPress

Initialized: 2026-10-04 for shared ChatGPT / Claude coordination.

The current default branch is authoritative. This file is a handoff summary, not a substitute for reading code and recent commits.

## Coordination state
Shared AI synchronization rules are recorded in `AGENTS.md`. Existing Lovable guidance and the documented separation between static frontend and public TanStack API routes were preserved. No application logic was intentionally changed by this initialization.

## Handoff rule
After meaningful changes, record the validated current state, important decisions, checks performed and pending work. Keep it concise; Git history is the detailed change log.

## 2026-12-01 — Buscar en OneDrive (Claude)
- Nuevo botón **Buscar en OneDrive** en «Nueva noticia». Abre la carpeta compartida configurada, permite navegar por subcarpetas y elegir un PDF o una imagen (PNG/JPG/WEBP/GIF/BMP). El PDF entra como si se hubiera arrastrado; la imagen pasa por el mismo flujo que una captura de pantalla.
- **Administración** (`/admin`): sección «Carpeta de OneDrive». El admin pega una vez el enlace «Cualquier persona · Puede ver» de la carpeta (`https://…sharepoint.com/…`). Se comprueba que abre una carpeta y se guarda cifrado; luego solo se muestra «Enlace configurado ✓» con *Cambiar* y *Borrar*.
- Servidor: ruta TanStack `src/routes/api/public/onedrive.ts` → `src/lib/onedrive.server.ts` (acciones `estado`, `guardar`/`borrar` solo admin, `listar`, `archivo`). Exige sesión y correo autorizado. Sigue el mismo mecanismo que sEMG_lab: sesión anónima sobre el enlace + API `/_api/v2.0` de SharePoint, redirecciones manuales sin salir de `*.sharepoint.com`, máximo 40 MB.
- Almacenamiento: tabla `onedrive_config` (una fila, RLS sin políticas, solo `service_role`). El enlace se cifra con AES-GCM y clave HKDF derivada de `ONEDRIVE_SECRET` o, si no existe, de `SUPABASE_SERVICE_ROLE_KEY`. Si esa clave cambia, basta con volver a guardar el enlace. La migración `20261201230000_onedrive.sql` ya está aplicada en la base de datos.
- Cliente: `src/lib/api-urls.ts` (`onedrive*`), componente `src/components/onedrive-picker.tsx`.
- Comprobaciones: `npm run build` y `tsc` sin errores; `bun test tests/onedrive.test.ts` (5 pruebas con SharePoint simulado: cifrado/manipulación, validación de URL, raíz + listado + subcarpeta + descarga, enlace revocado, URL de descarga externa). No se ha verificado todavía contra un OneDrive real en producción.
- Solo enlaces de OneDrive de trabajo/universidad (SharePoint). Los de OneDrive personal (`1drv.ms`, `onedrive.live.com`) no están soportados.
