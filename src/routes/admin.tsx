import { createFileRoute } from "@tanstack/react-router";
import { ClientOnly } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AuthGate } from "@/components/auth-gate";
import { onedriveBorrar, onedriveEstado, onedriveGuardar } from "@/lib/api-urls";

export const Route = createFileRoute("/admin")({
  head: () => ({
    meta: [
      { title: "Administración · SocidaPress" },
      { name: "description", content: "Gestión de correos autorizados, periódicos y carpeta de OneDrive en SocidaPress." },
      { property: "og:title", content: "Administración · SocidaPress" },
      { property: "og:description", content: "Gestión de correos autorizados en SocidaPress." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: () => (
    <ClientOnly fallback={null}>
      <AuthGate soloAdmin>
        <Admin />
      </AuthGate>
    </ClientOnly>
  ),
});

type Fila = {
  email: string;
  is_admin: boolean;
  created_at: string;
  nombre: string | null;
  apellidos: string | null;
};

function Admin() {
  const [filas, setFilas] = useState<Fila[]>([]);
  const [nuevo, setNuevo] = useState("");
  const [nuevoNombre, setNuevoNombre] = useState("");
  const [nuevoApellidos, setNuevoApellidos] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Correo cuyo nombre/apellidos se está editando en la lista (null = ninguno).
  const [editandoEmail, setEditandoEmail] = useState<string | null>(null);
  const [editNombre, setEditNombre] = useState("");
  const [editApellidos, setEditApellidos] = useState("");

  const cargar = async () => {
    const { data } = await supabase.from("authorized_emails").select("*").order("email");
    setFilas(data ?? []);
  };
  useEffect(() => { void cargar(); }, []);

  // Periódicos disponibles en el selector "Periódico" de cada bloque.
  const [periodicos, setPeriodicos] = useState<string[]>([]);
  const [nuevoPeriodico, setNuevoPeriodico] = useState("");
  const [errorPeriodico, setErrorPeriodico] = useState<string | null>(null);

  const cargarPeriodicos = async () => {
    const { data } = await supabase.from("periodicos").select("nombre").order("nombre");
    setPeriodicos((data ?? []).map((p) => p.nombre as string));
  };
  useEffect(() => { void cargarPeriodicos(); }, []);

  const añadirPeriodico = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorPeriodico(null);
    const nombre = nuevoPeriodico.trim();
    if (!nombre) return;
    const { error } = await supabase.from("periodicos").insert({ nombre });
    if (error) {
      setErrorPeriodico(error.code === "23505" ? "Ese periódico ya está en la lista." : "No se pudo añadir.");
    } else {
      setNuevoPeriodico("");
      void cargarPeriodicos();
    }
  };

  const quitarPeriodico = async (nombre: string) => {
    if (!confirm(`¿Quitar "${nombre}" de la lista de periódicos?`)) return;
    await supabase.from("periodicos").delete().eq("nombre", nombre);
    void cargarPeriodicos();
  };

  const añadir = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const email = nuevo.trim().toLowerCase();
    const { error } = await supabase.from("authorized_emails").insert({
      email,
      nombre: nuevoNombre.trim() || null,
      apellidos: nuevoApellidos.trim() || null,
    });
    if (error) setError(error.code === "23505" ? "Ese correo ya está autorizado." : "No se pudo añadir.");
    else {
      setNuevo("");
      setNuevoNombre("");
      setNuevoApellidos("");
      void cargar();
    }
  };

  const quitar = async (email: string) => {
    if (!confirm(`¿Quitar acceso a ${email}?`)) return;
    await supabase.from("authorized_emails").delete().eq("email", email);
    void cargar();
  };

  const empezarEdicion = (f: Fila) => {
    setEditandoEmail(f.email);
    setEditNombre(f.nombre ?? "");
    setEditApellidos(f.apellidos ?? "");
  };

  const guardarEdicion = async (email: string) => {
    await supabase
      .from("authorized_emails")
      .update({ nombre: editNombre.trim() || null, apellidos: editApellidos.trim() || null })
      .eq("email", email);
    setEditandoEmail(null);
    void cargar();
  };

  return (
    <main className="mx-auto max-w-xl px-4 py-8">
      <OneDriveAdmin />

      <h1 className="text-2xl font-bold text-foreground">Correos autorizados</h1>
      <form onSubmit={añadir} className="mt-6 space-y-2">
        <input type="email" required value={nuevo} onChange={(e) => setNuevo(e.target.value)} placeholder="correo@ejemplo.es"
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
        <div className="flex gap-2">
          <input value={nuevoNombre} onChange={(e) => setNuevoNombre(e.target.value)} placeholder="Nombre"
            className="flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm" />
          <input value={nuevoApellidos} onChange={(e) => setNuevoApellidos(e.target.value)} placeholder="Apellidos"
            className="flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm" />
        </div>
        <button className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">Añadir</button>
      </form>
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      <ul className="mt-6 divide-y divide-border rounded-md border border-border">
        {filas.map((f) => (
          <li key={f.email} className="flex flex-col gap-2 px-4 py-3 text-sm">
            {editandoEmail === f.email ? (
              <div className="flex flex-wrap items-center gap-2">
                <input value={editNombre} onChange={(e) => setEditNombre(e.target.value)} placeholder="Nombre"
                  className="w-32 rounded-md border border-input bg-background px-2 py-1 text-sm" />
                <input value={editApellidos} onChange={(e) => setEditApellidos(e.target.value)} placeholder="Apellidos"
                  className="w-32 rounded-md border border-input bg-background px-2 py-1 text-sm" />
                <button onClick={() => guardarEdicion(f.email)} className="text-primary hover:underline">Guardar</button>
                <button onClick={() => setEditandoEmail(null)} className="text-muted-foreground hover:underline">Cancelar</button>
              </div>
            ) : (
              <div className="flex items-center justify-between">
                <span className="text-foreground">
                  {[f.nombre, f.apellidos].filter(Boolean).join(" ") || f.email}
                  <span className="ml-2 text-xs text-muted-foreground">{f.email}</span>
                  {f.is_admin && <span className="ml-2 text-xs text-muted-foreground">(administrador)</span>}
                </span>
                <div className="flex gap-3">
                  <button onClick={() => empezarEdicion(f)} className="text-muted-foreground hover:underline">Editar</button>
                  {!f.is_admin && (
                    <button onClick={() => quitar(f.email)} className="text-destructive hover:underline">Quitar</button>
                  )}
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>

      <h2 className="mt-10 text-xl font-bold text-foreground">Periódicos</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Lista que aparece en el selector "Periódico" al revisar o editar una noticia.
      </p>
      <form onSubmit={añadirPeriodico} className="mt-4 flex gap-2">
        <input
          value={nuevoPeriodico}
          onChange={(e) => setNuevoPeriodico(e.target.value)}
          placeholder="Nombre del periódico"
          className="flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
        <button className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          Añadir
        </button>
      </form>
      {errorPeriodico && <p className="mt-2 text-sm text-destructive">{errorPeriodico}</p>}
      <ul className="mt-4 divide-y divide-border rounded-md border border-border">
        {periodicos.map((p) => (
          <li key={p} className="flex items-center justify-between px-4 py-3 text-sm">
            <span className="text-foreground">{p}</span>
            <button onClick={() => quitarPeriodico(p)} className="text-destructive hover:underline">
              Quitar
            </button>
          </li>
        ))}
      </ul>
    </main>
  );
}

// Carpeta de OneDrive desde la que se buscan los PDF/imágenes. El enlace se
// guarda cifrado en el servidor y no vuelve a mostrarse.
function OneDriveAdmin() {
  const [estado, setEstado] = useState<{ configurado: boolean; carpeta: string } | null>(null);
  const [editando, setEditando] = useState(false);
  const [url, setUrl] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cargar = async () => {
    const r = await onedriveEstado();
    if (r.ok) setEstado({ configurado: !!r.configurado, carpeta: String(r.carpeta ?? "") });
    else setError(r.error || "No se pudo consultar la carpeta de OneDrive.");
  };
  useEffect(() => { void cargar(); }, []);

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setOcupado(true);
    const r = await onedriveGuardar(url.trim());
    setOcupado(false);
    if (!r.ok) {
      setError(r.error || "No se pudo guardar el enlace.");
      return;
    }
    setEstado({ configurado: true, carpeta: String(r.carpeta ?? "") });
    setUrl("");
    setEditando(false);
  };

  const borrar = async () => {
    if (!confirm("¿Borrar el enlace de la carpeta de OneDrive? Nadie podrá buscar archivos ahí hasta que guardes otro.")) return;
    setOcupado(true);
    const r = await onedriveBorrar();
    setOcupado(false);
    if (r.ok) setEstado({ configurado: false, carpeta: "" });
    else setError(r.error || "No se pudo borrar el enlace.");
  };

  const mostrarFormulario = editando || (estado && !estado.configurado);

  return (
    <section className="mb-10">
      <h1 className="text-2xl font-bold text-foreground">Carpeta de OneDrive</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Carpeta desde la que se pueden buscar los PDF o imágenes con el botón «Buscar en OneDrive». En
        OneDrive, pulsa <b>Compartir</b> sobre la carpeta, elige <b>Cualquier persona con el vínculo · Puede ver</b>{" "}
        y pega aquí el enlace. Se guarda cifrado en el servidor y no vuelve a mostrarse.
      </p>
      {estado === null && !error && <p className="mt-4 text-sm text-muted-foreground">Comprobando…</p>}
      {estado?.configurado && !editando && (
        <div className="mt-4 flex items-center justify-between rounded-md border border-border px-4 py-3 text-sm">
          <span className="text-foreground">
            Enlace configurado ✓{estado.carpeta && <span className="ml-2 text-muted-foreground">Carpeta: {estado.carpeta}</span>}
          </span>
          <div className="flex gap-3">
            <button onClick={() => setEditando(true)} className="text-muted-foreground hover:underline" disabled={ocupado}>Cambiar</button>
            <button onClick={borrar} className="text-destructive hover:underline" disabled={ocupado}>Borrar</button>
          </div>
        </div>
      )}
      {mostrarFormulario && (
        <form onSubmit={guardar} className="mt-4 space-y-2">
          <input type="url" required value={url} onChange={(e) => setUrl(e.target.value)}
            placeholder="https://…-my.sharepoint.com/:f:/g/personal/…"
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
          <div className="flex gap-2">
            <button disabled={ocupado} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
              {ocupado ? "Comprobando la carpeta…" : "Guardar enlace"}
            </button>
            {editando && (
              <button type="button" onClick={() => { setEditando(false); setUrl(""); setError(null); }}
                className="rounded-md px-4 py-2 text-sm text-muted-foreground hover:underline">Cancelar</button>
            )}
          </div>
        </form>
      )}
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
    </section>
  );
}
