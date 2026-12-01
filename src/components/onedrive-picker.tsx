import { useEffect, useState } from "react";
import { ChevronRight, Cloud, FileImage, FileText, Folder, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { onedriveArchivo, onedriveEstado, onedriveListar, type OneDriveItem } from "@/lib/api-urls";

type Nivel = { nombre: string; drive: string; id: string };

const tamaño = (b: number) =>
  b >= 1024 * 1024
    ? `${(b / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(b / 1024))} KB`;

// Botón «Buscar en OneDrive» + diálogo para navegar la carpeta configurada
// en Administración y elegir un PDF o una imagen.
export function OneDrivePicker({
  onElegido,
  deshabilitado,
}: {
  onElegido: (archivo: File) => void | Promise<void>;
  deshabilitado?: boolean;
}) {
  const [abierto, setAbierto] = useState(false);
  const [ruta, setRuta] = useState<Nivel[]>([]);
  const [items, setItems] = useState<OneDriveItem[]>([]);
  const [cargando, setCargando] = useState(false);
  const [descargando, setDescargando] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sinConfigurar, setSinConfigurar] = useState(false);

  const abrirNivel = async (drive = "", item = "", nuevaRuta?: Nivel[]) => {
    setCargando(true);
    setError(null);
    const r = await onedriveListar(drive, item);
    setCargando(false);
    if (!r.ok) {
      if ((r.error ?? "").includes("No hay ninguna carpeta")) setSinConfigurar(true);
      setError(
        r.error === "no-autenticado"
          ? "Tu sesión ha caducado. Vuelve a entrar."
          : r.error || "No se pudo abrir la carpeta de OneDrive.",
      );
      setItems([]);
      return;
    }
    const carpeta = r.carpeta as { nombre: string; id: string; drive: string };
    setItems(r.items ?? []);
    setRuta(nuevaRuta ?? [{ nombre: carpeta.nombre, drive: carpeta.drive, id: carpeta.id }]);
  };

  useEffect(() => {
    if (!abierto) return;
    setSinConfigurar(false);
    void (async () => {
      const e = await onedriveEstado();
      if (e.ok && !e.configurado) {
        setSinConfigurar(true);
        setError(null);
        setItems([]);
        setRuta([]);
        return;
      }
      await abrirNivel();
    })();
  }, [abierto]);

  const entrar = (it: OneDriveItem) =>
    abrirNivel(it.drive, it.id, [...ruta, { nombre: it.nombre, drive: it.drive, id: it.id }]);

  const irA = (i: number) => {
    const destino = ruta.slice(0, i + 1);
    if (i === 0) void abrirNivel("", "", destino);
    else void abrirNivel(destino[i].drive, destino[i].id, destino);
  };

  const elegir = async (it: OneDriveItem) => {
    setDescargando(it.id);
    setError(null);
    try {
      const archivo = await onedriveArchivo(it);
      setAbierto(false);
      await onElegido(archivo);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo descargar el archivo.");
    } finally {
      setDescargando(null);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="w-full gap-2"
        disabled={deshabilitado}
        onClick={() => setAbierto(true)}
      >
        <Cloud className="h-4 w-4" />
        Buscar en OneDrive
      </Button>

      <Dialog open={abierto} onOpenChange={(v) => !descargando && setAbierto(v)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Buscar en OneDrive</DialogTitle>
            <DialogDescription>
              Elige un PDF o una imagen de la carpeta compartida. Entra igual que si lo hubieras
              arrastrado.
            </DialogDescription>
          </DialogHeader>

          {ruta.length > 0 && (
            <nav className="flex flex-wrap items-center gap-1 text-sm">
              {ruta.map((n, i) => (
                <span key={`${n.id}-${i}`} className="flex items-center gap-1">
                  {i > 0 && <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
                  {i < ruta.length - 1 ? (
                    <button
                      type="button"
                      onClick={() => irA(i)}
                      className="text-primary hover:underline"
                      disabled={cargando || !!descargando}
                    >
                      {n.nombre}
                    </button>
                  ) : (
                    <span className="font-medium text-foreground">{n.nombre}</span>
                  )}
                </span>
              ))}
            </nav>
          )}

          {sinConfigurar ? (
            <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
              Todavía no hay ninguna carpeta de OneDrive configurada. El administrador puede pegar
              el enlace de la carpeta en <b>Administración</b>.
            </p>
          ) : (
            <div className="max-h-[55vh] overflow-y-auto rounded-md border border-border">
              {cargando ? (
                <div className="flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Abriendo carpeta…
                </div>
              ) : items.length === 0 && !error ? (
                <p className="p-6 text-center text-sm text-muted-foreground">
                  Esta carpeta no tiene PDF ni imágenes.
                </p>
              ) : (
                <ul className="divide-y divide-border">
                  {items.map((it) => {
                    const esPdf = it.nombre.toLowerCase().endsWith(".pdf");
                    const Icono = it.carpeta ? Folder : esPdf ? FileText : FileImage;
                    return (
                      <li key={it.id}>
                        <button
                          type="button"
                          disabled={!!descargando}
                          onClick={() => (it.carpeta ? void entrar(it) : void elegir(it))}
                          className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-muted/60 disabled:opacity-60"
                        >
                          <Icono
                            className={`h-4 w-4 shrink-0 ${it.carpeta ? "text-primary" : "text-muted-foreground"}`}
                          />
                          <span className="flex-1 truncate">{it.nombre}</span>
                          {descargando === it.id ? (
                            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                          ) : it.carpeta ? (
                            <ChevronRight className="h-4 w-4 text-muted-foreground" />
                          ) : (
                            <span className="text-xs text-muted-foreground">{tamaño(it.tam)}</span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {error && !sinConfigurar && <p className="text-sm text-destructive">{error}</p>}
        </DialogContent>
      </Dialog>
    </>
  );
}
