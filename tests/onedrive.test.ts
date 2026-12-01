import { expect, test } from "bun:test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "clave-de-prueba";
const m = await import("../src/lib/onedrive.server");

const SHARE = "https://ucv-my.sharepoint.com/:f:/g/personal/julio_ucv_es/EaBcD?e=xyz";
const SITE = "https://ucv-my.sharepoint.com/personal/julio_ucv_es";

function fakeFetch(opts: { revocado?: boolean; descargaExterna?: boolean } = {}) {
  const log: string[] = [];
  const f = (async (url: string, init: RequestInit) => {
    log.push(url);
    const h = new Headers(init.headers as HeadersInit);
    const conCookie = (h.get("cookie") ?? "").includes("FedAuth=abc");
    if (url === SHARE) {
      if (opts.revocado) return new Response("no", { status: 403 });
      return new Response(null, { status: 302, headers: { location: `${SITE}/_layouts/15/onedrive.aspx?id=x`, "set-cookie": "FedAuth=abc; path=/; secure" } });
    }
    if (url.startsWith(`${SITE}/_layouts/15/onedrive.aspx`)) return new Response("<html/>", { status: 200 });
    if (!conCookie && !url.includes("download.aspx")) return new Response("sin cookie", { status: 401 });
    const shareBase = `${SITE}/_api/v2.0/shares/${m.codificarShare(SHARE)}/driveItem`;
    const j = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
    if (url === shareBase) return j({ name: "Recortes", id: "root", folder: {}, parentReference: { driveId: "D1" } });
    if (url === shareBase + "/children")
      return j({ value: [
        { name: "zeta.pdf", id: "p1", size: 2048, file: {} },
        { name: "notas.docx", id: "x1", size: 10, file: {} },
        { name: "2026", id: "f1", folder: {} },
        { name: "captura.PNG", id: "i1", size: 5000, file: {} },
      ] });
    if (url === `${SITE}/_api/v2.0/drives/D1/items/f1`) return j({ name: "2026", id: "f1", folder: {}, parentReference: { driveId: "D1" } });
    if (url === `${SITE}/_api/v2.0/drives/D1/items/f1/children`) return j({ value: [{ name: "marca.pdf", id: "p2", size: 99, file: {}, parentReference: { driveId: "D1" } }] });
    if (url === `${SITE}/_api/v2.0/drives/D1/items/p2`)
      return j({ name: "marca.pdf", id: "p2", size: 4, file: {}, parentReference: { driveId: "D1" },
        "@content.downloadUrl": opts.descargaExterna ? "https://evil.example.com/x" : `${SITE}/_layouts/15/download.aspx?tempauth=t` });
    if (url.startsWith(`${SITE}/_layouts/15/download.aspx`)) return new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 });
    return new Response("?", { status: 404 });
  }) as unknown as typeof fetch;
  return { f, log };
}

test("cifrado ida y vuelta y manipulación", async () => {
  const t = await m.cifrar(SHARE);
  expect(t).not.toContain("sharepoint");
  expect(await m.descifrar(t)).toBe(SHARE);
  const partes = t.split(".");
  const roto = `${partes[0]}.${partes[1]}.${partes[2].slice(0, -4)}AAAA`;
  await expect(m.descifrar(roto)).rejects.toBeDefined();
});

test("validación de URL", () => {
  expect(() => m.validarEnlace("https://example.com/x")).toThrow();
  expect(() => m.validarEnlace("http://ucv-my.sharepoint.com/x")).toThrow();
  expect(m.validarEnlace(" " + SHARE + " ")).toBe(SHARE);
});

test("raíz, listado filtrable, subcarpeta y descarga", async () => {
  const { f } = fakeFetch();
  const c = new m.CarpetaCompartida(SHARE, f);
  const r = await c.raiz();
  expect(r.isFolder).toBe(true);
  expect(r.name).toBe("Recortes");
  const l = await c.listar();
  expect(l.items.map((i) => i.name)).toEqual(["2026", "captura.PNG", "notas.docx", "zeta.pdf"]);
  expect(l.items.filter((i) => i.isFolder || m.esImportable(i.name)).map((i) => i.name)).toEqual(["2026", "captura.PNG", "zeta.pdf"]);
  expect(l.items[0].drive).toBe("D1");
  const sub = await c.listar("D1", "f1");
  expect(sub.items[0].name).toBe("marca.pdf");
  const d = await c.descargar("D1", "p2");
  expect(d.nombre).toBe("marca.pdf");
  expect(new Uint8Array(d.datos)).toEqual(new Uint8Array([37, 80, 68, 70]));
});

test("enlace revocado da 409 con mensaje claro", async () => {
  const c = new m.CarpetaCompartida(SHARE, fakeFetch({ revocado: true }).f);
  try { await c.raiz(); throw new Error("no falló"); }
  catch (e) { expect(e).toBeInstanceOf(m.ErrorOneDrive); expect((e as m.ErrorOneDrive).status).toBe(409); }
});

test("no sigue una URL de descarga fuera de SharePoint", async () => {
  const { f, log } = fakeFetch({ descargaExterna: true });
  const c = new m.CarpetaCompartida(SHARE, f);
  await expect(c.descargar("D1", "p2")).rejects.toBeInstanceOf(m.ErrorOneDrive);
  expect(log.some((u) => u.includes("evil"))).toBe(false);
});

test("deduce el sitio desde el propio enlace", () => {
  expect(m.sitioDesdeEnlace("https://mailucv-my.sharepoint.com/:f:/g/personal/clara_ucv_es/EaB?e=1")).toBe(
    "https://mailucv-my.sharepoint.com/personal/clara_ucv_es",
  );
  expect(m.sitioDesdeEnlace("https://x.sharepoint.com/foo")).toBe("");
});

test("el fetch por defecto no depende de this (Cloudflare Workers)", async () => {
  const original = globalThis.fetch;
  let llamado = false;
  globalThis.fetch = function (this: unknown) {
    if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
    llamado = true;
    return Promise.resolve(new Response("no", { status: 403 }));
  } as unknown as typeof fetch;
  try {
    const c = new m.CarpetaCompartida(SHARE);
    await expect(c.raiz()).rejects.toBeInstanceOf(m.ErrorOneDrive);
    expect(llamado).toBe(true);
  } finally {
    globalThis.fetch = original;
  }
});
