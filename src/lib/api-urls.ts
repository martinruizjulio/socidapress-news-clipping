import { supabase } from "@/integrations/supabase/client";

// Dirección fija donde se alojan las funciones (Lovable). Absoluta para que
// funcione igual cuando la app se sirve desde Apache. Se puede sobrescribir
// en el build con VITE_SOCIDAPRESS_API_BASE.
export const API_BASE: string =
  import.meta.env.VITE_SOCIDAPRESS_API_BASE ||
  "https://project--2991dd0e-6d43-4c76-bff9-038fb036e9cf.lovable.app";

export const URL_PEDIR_CODIGO = `${API_BASE}/api/public/request-login-code`;
export const URL_VERIFICAR_CODIGO = `${API_BASE}/api/public/verify-login-code`;
export const URL_OCR_CLAUDE = `${API_BASE}/api/public/ocr-claude`;

type Resp = { ok: boolean; error?: string; tokenHash?: string; texto?: string };

async function post(url: string, body: unknown, token?: string): Promise<Resp> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return (await res.json().catch(() => ({ ok: false, error: "interno" }))) as Resp;
}

export const pedirCodigo = (email: string) => post(URL_PEDIR_CODIGO, { email });
export const verificarCodigo = (email: string, code: string) => post(URL_VERIFICAR_CODIGO, { email, code });

// OCR con Claude usando la sesión actual
export async function ocrConClaude(imagen: string) {
  const { data } = await supabase.auth.getSession();
  return post(URL_OCR_CLAUDE, { imagen }, data.session?.access_token);
}

// ---------------------------------------------------------------- OneDrive
// El enlace de la carpeta solo lo conoce el servidor; aquí se pide el
// estado, el listado de una carpeta y la descarga de un archivo.
export const URL_ONEDRIVE = `${API_BASE}/api/public/onedrive`;

export type OneDriveItem = { nombre: string; id: string; drive: string; tam: number; carpeta: boolean };
export type OneDriveResp = {
  ok: boolean;
  error?: string;
  configurado?: boolean;
  carpeta?: string | { nombre: string; id: string; drive: string };
  items?: OneDriveItem[];
};

async function tokenActual() {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token;
}

async function onedrivePost(body: Record<string, unknown>): Promise<Response> {
  const token = await tokenActual();
  return fetch(URL_ONEDRIVE, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
}

async function onedriveJson(body: Record<string, unknown>): Promise<OneDriveResp> {
  try {
    const res = await onedrivePost(body);
    return (await res.json().catch(() => ({ ok: false, error: "Respuesta no válida del servidor." }))) as OneDriveResp;
  } catch {
    return { ok: false, error: "No se pudo conectar con el servidor." };
  }
}

export const onedriveEstado = () => onedriveJson({ accion: "estado" });
export const onedriveGuardar = (url: string) => onedriveJson({ accion: "guardar", url });
export const onedriveBorrar = () => onedriveJson({ accion: "borrar" });
export const onedriveListar = (drive = "", item = "") => onedriveJson({ accion: "listar", drive, item });

// Descarga un archivo de la carpeta y lo devuelve como File del navegador.
export async function onedriveArchivo(it: OneDriveItem): Promise<File> {
  const res = await onedrivePost({ accion: "archivo", drive: it.drive, item: it.id });
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(j.error || "No se pudo descargar el archivo de OneDrive.");
  }
  const nombre = decodeURIComponent(res.headers.get("X-Nombre-Archivo") || it.nombre);
  const blob = await res.blob();
  const ext = nombre.toLowerCase().split(".").pop() ?? "";
  const tipos: Record<string, string> = {
    pdf: "application/pdf",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif",
    bmp: "image/bmp",
  };
  return new File([blob], nombre, { type: tipos[ext] ?? "application/octet-stream" });
}
