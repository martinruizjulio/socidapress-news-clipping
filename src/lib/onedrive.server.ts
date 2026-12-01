// Importación desde una carpeta compartida de OneDrive / SharePoint.
//
// El administrador guarda una sola vez el enlace «Cualquier persona · Puede
// ver» de una carpeta. El enlace se cifra (AES-GCM) y se guarda en la tabla
// onedrive_config, que ningún navegador puede leer. Después la app lista esa
// carpeta (y sus subcarpetas) y descarga los archivos a través de este
// servidor, sin que el enlace salga nunca hacia el navegador.
//
// Mismo mecanismo que en sEMG_lab (sesión anónima sobre el enlace y API
// /_api/v2.0 de SharePoint), reescrito para este servidor (fetch + WebCrypto).
import { z } from "zod";
import { CORS, respuesta } from "@/lib/api-publica.server";

export const EXTENSIONES = [".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"];
const MAX_BYTES = 40 * 1024 * 1024;
const MAX_REDIRECCIONES = 10;
const SESION_TTL_MS = 15 * 60 * 1000;
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) SocidaPress";

// --------------------------------------------------------------------- validación
export function hostPermitido(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname.toLowerCase().endsWith(".sharepoint.com");
  } catch {
    return false;
  }
}

export function validarEnlace(url: string): string {
  const valor = (url ?? "").trim();
  if (!hostPermitido(valor)) {
    throw new ErrorOneDrive(
      "El enlace debe ser de OneDrive/SharePoint de la universidad (https://…sharepoint.com/…).",
      422,
    );
  }
  return valor;
}

export const esImportable = (nombre: string) => {
  const n = nombre.toLowerCase();
  return EXTENSIONES.some((e) => n.endsWith(e));
};

export function codificarShare(url: string): string {
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(url)));
  return "u!" + b64.replace(/=+$/, "").replace(/\//g, "_").replace(/\+/g, "-");
}

// https://host/personal/xxx/_layouts/15/onedrive.aspx?... -> https://host/personal/xxx
// https://host/:f:/g/personal/xxx/Ea... -> https://host/personal/xxx (o "" si no encaja)
export function sitioDesdeEnlace(enlace: string): string {
  const u = new URL(enlace);
  const m = /^\/:[a-z]:\/[a-z]\/(personal|sites|teams)\/([^/]+)\//i.exec(u.pathname);
  return m ? `https://${u.hostname}/${m[1]}/${m[2]}` : "";
}

export function sitioDesdeUrlFinal(urlFinal: string): string {
  const u = new URL(urlFinal);
  const partes = u.pathname.split("/").filter(Boolean);
  if (partes.length >= 2 && ["personal", "sites", "teams"].includes(partes[0].toLowerCase())) {
    return `https://${u.hostname}/${partes[0]}/${partes[1]}`;
  }
  return `https://${u.hostname}`;
}

export class ErrorOneDrive extends Error {
  constructor(
    message: string,
    public status = 502,
  ) {
    super(message);
  }
}

// --------------------------------------------------------------------- cifrado
async function clave(): Promise<CryptoKey> {
  const secreto = process.env.ONEDRIVE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secreto) throw new ErrorOneDrive("Falta la clave del servidor para cifrar el enlace.", 500);
  const base = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secreto),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode("socidapress-onedrive"),
      info: new TextEncoder().encode("enlace-carpeta-v1"),
    },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

const aB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const deB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function cifrar(texto: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      await clave(),
      new TextEncoder().encode(texto),
    ),
  );
  return `v1.${aB64(iv)}.${aB64(c)}`;
}

export async function descifrar(token: string): Promise<string> {
  const [v, iv, c] = token.split(".");
  if (v !== "v1" || !iv || !c) throw new Error("Dato cifrado no válido");
  const p = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: deB64(iv) },
    await clave(),
    deB64(c),
  );
  return new TextDecoder().decode(p);
}

// --------------------------------------------------------------------- cliente SharePoint
type Item = {
  name: string;
  id: string;
  drive: string;
  size: number;
  isFolder: boolean;
  downloadUrl: string;
};

function parsearItem(raw: Record<string, unknown>): Item {
  const parent = (raw.parentReference ?? {}) as Record<string, unknown>;
  return {
    name: String(raw.name ?? ""),
    id: String(raw.id ?? ""),
    drive: String(parent.driveId ?? raw.driveId ?? ""),
    size: Number(raw.size ?? 0),
    isFolder: "folder" in raw,
    downloadUrl: String(raw["@content.downloadUrl"] ?? ""),
  };
}

export type Fetch = typeof fetch;

export class CarpetaCompartida {
  private cookies = new Map<string, string>();
  private sitio = "";
  private abiertaEn = 0;

  constructor(
    public readonly enlace: string,
    private readonly f: Fetch = (input, init) => fetch(input, init),
  ) {
    validarEnlace(enlace);
  }

  // Único punto de red. Sigue las redirecciones a mano para guardar las
  // cookies de la sesión anónima y no salir nunca de *.sharepoint.com.
  private async pedir(
    url: string,
    accept = "application/json",
  ): Promise<{ res: Response; url: string }> {
    let actual = url;
    for (let i = 0; i <= MAX_REDIRECCIONES; i++) {
      if (!hostPermitido(actual))
        throw new ErrorOneDrive("Destino no permitido fuera de SharePoint.", 422);
      const headers: Record<string, string> = { Accept: accept, "User-Agent": USER_AGENT };
      if (this.cookies.size)
        headers.Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
      let res: Response;
      try {
        res = await this.f(actual, { headers, redirect: "manual" });
      } catch (e) {
        throw new ErrorOneDrive(
          `No se pudo conectar con SharePoint (${new URL(actual).pathname.slice(0, 60)}): ${e instanceof Error ? e.message : String(e)}`,
          502,
        );
      }
      const setCookies =
        typeof res.headers.getSetCookie === "function"
          ? res.headers.getSetCookie()
          : (res.headers.get("set-cookie") ?? "").split(/,(?=\s*[^;,=\s]+=)/).filter(Boolean);
      for (const sc of setCookies) {
        const [par] = sc.split(";");
        const eq = par.indexOf("=");
        if (eq > 0) this.cookies.set(par.slice(0, eq).trim(), par.slice(eq + 1).trim());
      }
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        actual = new URL(res.headers.get("location")!, actual).toString();
        continue;
      }
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        throw new ErrorOneDrive(
          "OneDrive no permite abrir la carpeta: el enlace puede haber caducado o haberse revocado. Guarda uno nuevo en Administración.",
          409,
        );
      }
      if (!res.ok) throw new ErrorOneDrive(`OneDrive respondió con un error (${res.status}).`, 502);
      return { res, url: actual };
    }
    throw new ErrorOneDrive("Demasiadas redirecciones de OneDrive.", 502);
  }

  private async json(url: string): Promise<Record<string, unknown>> {
    const { res } = await this.pedir(url);
    const texto = await res.text();
    try {
      return JSON.parse(texto) as Record<string, unknown>;
    } catch {
      throw new ErrorOneDrive(
        `SharePoint devolvió una página en lugar de datos (${res.headers.get("content-type") ?? "sin tipo"}). ` +
          "Comprueba que el enlace es de «Cualquier persona con el vínculo». " +
          `Inicio: ${texto.replace(/\s+/g, " ").slice(0, 120)}`,
        502,
      );
    }
  }

  private async abrir() {
    if (this.sitio && Date.now() - this.abiertaEn < SESION_TTL_MS) return;
    this.cookies.clear();
    const { res, url } = await this.pedir(this.enlace, "text/html");
    await res.body?.cancel();
    this.sitio = sitioDesdeEnlace(this.enlace) || sitioDesdeUrlFinal(url);
    this.abiertaEn = Date.now();
  }

  private get base() {
    return `${this.sitio}/_api/v2.0/shares/${codificarShare(this.enlace)}/driveItem`;
  }

  private itemUrl(drive: string, item: string) {
    return `${this.sitio}/_api/v2.0/drives/${encodeURIComponent(drive)}/items/${encodeURIComponent(item)}`;
  }

  private async hijos(url: string): Promise<Item[]> {
    const items: Item[] = [];
    let siguiente = url;
    while (siguiente) {
      const pagina = await this.json(siguiente);
      for (const raw of (pagina.value as Record<string, unknown>[]) ?? [])
        items.push(parsearItem(raw));
      const next = String(pagina["@odata.nextLink"] ?? "");
      siguiente = next && hostPermitido(next) ? next : "";
    }
    return items;
  }

  async raiz(): Promise<Item> {
    await this.abrir();
    return parsearItem(await this.json(this.base));
  }

  async listar(drive = "", item = ""): Promise<{ carpeta: Item; items: Item[] }> {
    await this.abrir();
    let carpeta: Item;
    let items: Item[];
    if (drive && item) {
      carpeta = parsearItem(await this.json(this.itemUrl(drive, item)));
      items = await this.hijos(this.itemUrl(drive, item) + "/children");
    } else {
      carpeta = await this.raiz();
      items = await this.hijos(this.base + "/children");
    }
    for (const h of items) if (!h.drive) h.drive = carpeta.drive;
    items.sort(
      (a, b) =>
        Number(a.isFolder === false) - Number(b.isFolder === false) ||
        a.name.localeCompare(b.name, "es"),
    );
    return { carpeta, items };
  }

  async descargar(drive: string, item: string): Promise<{ nombre: string; datos: ArrayBuffer }> {
    await this.abrir();
    const meta = parsearItem(await this.json(this.itemUrl(drive, item)));
    if (meta.isFolder || !esImportable(meta.name))
      throw new ErrorOneDrive("Tipo de archivo no admitido.", 422);
    if (meta.size > MAX_BYTES)
      throw new ErrorOneDrive("Archivo demasiado grande (máximo 40 MB).", 422);
    if (!meta.downloadUrl || !hostPermitido(meta.downloadUrl)) {
      throw new ErrorOneDrive("SharePoint no devolvió un enlace de descarga.", 502);
    }
    const { res } = await this.pedir(meta.downloadUrl, "application/octet-stream");
    const datos = await res.arrayBuffer();
    if (datos.byteLength > MAX_BYTES)
      throw new ErrorOneDrive("Archivo demasiado grande (máximo 40 MB).", 422);
    return { nombre: meta.name, datos };
  }
}

// Una sesión por enlace mientras viva la instancia del servidor.
let cache: CarpetaCompartida | null = null;

// --------------------------------------------------------------------- acceso y almacenamiento
async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

// La tabla onedrive_config aún no está en los tipos generados de Supabase.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SinTipos = { from: (t: string) => any };

type Usuario = { email: string; esAdmin: boolean };

async function usuario(request: Request): Promise<Usuario | Response> {
  const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (token.split(".").length !== 3) return respuesta({ ok: false, error: "no-autenticado" }, 401);
  const sb = await admin();
  const { data: u, error } = await sb.auth.getUser(token);
  const email = u?.user?.email?.toLowerCase();
  if (error || !email) return respuesta({ ok: false, error: "no-autenticado" }, 401);
  const { data: fila } = await sb
    .from("authorized_emails")
    .select("is_admin")
    .eq("email", email)
    .maybeSingle();
  if (!fila) return respuesta({ ok: false, error: "no-autorizado" }, 403);
  return { email, esAdmin: !!fila.is_admin };
}

async function leerConfig(): Promise<{ enlace: string; carpeta: string } | null> {
  const sb = await admin();
  // La tabla no está en los tipos generados: se consulta sin tipar.
  const { data } = await (sb as unknown as SinTipos)
    .from("onedrive_config")
    .select("link_cifrado, carpeta")
    .eq("id", 1)
    .maybeSingle();
  if (!data) return null;
  try {
    return { enlace: await descifrar(data.link_cifrado), carpeta: data.carpeta ?? "" };
  } catch {
    return null;
  }
}

function cliente(enlace: string): CarpetaCompartida {
  if (!cache || cache.enlace !== enlace) cache = new CarpetaCompartida(enlace);
  return cache;
}

const esquema = z.discriminatedUnion("accion", [
  z.object({ accion: z.literal("estado") }),
  z.object({ accion: z.literal("guardar"), url: z.string().max(2000) }),
  z.object({ accion: z.literal("borrar") }),
  z.object({
    accion: z.literal("listar"),
    drive: z.string().max(500).default(""),
    item: z.string().max(500).default(""),
  }),
  z.object({
    accion: z.literal("archivo"),
    drive: z.string().min(1).max(500),
    item: z.string().min(1).max(500),
  }),
]);

const fallo = (e: unknown) => {
  if (e instanceof ErrorOneDrive) return respuesta({ ok: false, error: e.message }, e.status);
  console.error(e);
  return respuesta(
    {
      ok: false,
      error: `No se pudo conectar con OneDrive (${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}).`,
    },
    502,
  );
};

export async function onedrive(request: Request, body: unknown): Promise<Response> {
  const u = await usuario(request);
  if (u instanceof Response) return u;
  const p = esquema.safeParse(body);
  if (!p.success) return respuesta({ ok: false, error: "peticion" }, 400);
  const pet = p.data;

  try {
    if (pet.accion === "estado") {
      const cfg = await leerConfig();
      return respuesta({ ok: true, configurado: !!cfg, carpeta: cfg?.carpeta ?? "" });
    }

    if (pet.accion === "guardar" || pet.accion === "borrar") {
      if (!u.esAdmin)
        return respuesta(
          { ok: false, error: "Solo el administrador puede cambiar la carpeta." },
          403,
        );
      const sb = (await admin()) as unknown as SinTipos;
      if (pet.accion === "borrar") {
        await sb.from("onedrive_config").delete().eq("id", 1);
        cache = null;
        return respuesta({ ok: true, configurado: false, carpeta: "" });
      }
      const enlace = validarEnlace(pet.url);
      const c = new CarpetaCompartida(enlace);
      const raiz = await c.raiz();
      if (!raiz.isFolder)
        throw new ErrorOneDrive("El enlace debe ser de una carpeta, no de un archivo.", 422);
      const { error } = await sb.from("onedrive_config").upsert({
        id: 1,
        link_cifrado: await cifrar(enlace),
        carpeta: raiz.name,
        guardado_por: u.email,
        guardado_en: new Date().toISOString(),
      });
      if (error) {
        console.error(error);
        return respuesta({ ok: false, error: "No se pudo guardar el enlace." }, 500);
      }
      cache = c;
      return respuesta({ ok: true, configurado: true, carpeta: raiz.name });
    }

    const cfg = await leerConfig();
    if (!cfg)
      return respuesta(
        { ok: false, error: "No hay ninguna carpeta de OneDrive configurada." },
        404,
      );
    const c = cliente(cfg.enlace);

    if (pet.accion === "listar") {
      const { carpeta, items } = await c.listar(pet.drive, pet.item);
      return respuesta({
        ok: true,
        carpeta: { nombre: carpeta.name, id: carpeta.id, drive: carpeta.drive },
        items: items
          .filter((i) => i.isFolder || esImportable(i.name))
          .map((i) => ({
            nombre: i.name,
            id: i.id,
            drive: i.drive,
            tam: i.size,
            carpeta: i.isFolder,
          })),
      });
    }

    const { nombre, datos } = await c.descargar(pet.drive, pet.item);
    return new Response(datos, {
      status: 200,
      headers: {
        ...CORS,
        "Access-Control-Expose-Headers": "X-Nombre-Archivo",
        "Content-Type": "application/octet-stream",
        "X-Nombre-Archivo": encodeURIComponent(nombre),
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return fallo(e);
  }
}
