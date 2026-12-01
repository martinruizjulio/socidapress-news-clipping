-- Carpeta de OneDrive/SharePoint desde la que buscar los PDF o imágenes
-- de las noticias. El administrador pega una sola vez el enlace de la
-- carpeta («Cualquier persona · Puede ver») en /admin. El enlace se guarda
-- cifrado (AES-GCM, clave derivada en el servidor) y nunca vuelve al
-- navegador: solo lo leen las funciones de servidor con la clave de
-- servicio, que también son las que listan la carpeta y descargan los
-- archivos.

CREATE TABLE IF NOT EXISTS public.onedrive_config (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  link_cifrado text NOT NULL,
  carpeta text NOT NULL DEFAULT '',
  guardado_por text,
  guardado_en timestamptz NOT NULL DEFAULT now()
);

GRANT ALL ON public.onedrive_config TO service_role;
REVOKE ALL ON public.onedrive_config FROM anon, authenticated;
ALTER TABLE public.onedrive_config ENABLE ROW LEVEL SECURITY;
-- Sin políticas para anon/authenticated: ningún navegador puede leerla.
