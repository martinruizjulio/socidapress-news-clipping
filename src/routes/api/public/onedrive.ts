import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/onedrive")({
  server: {
    handlers: {
      OPTIONS: async () => (await import("@/lib/api-publica.server")).preflight(),
      POST: async ({ request }) => {
        const api = await import("@/lib/api-publica.server");
        try {
          const { onedrive } = await import("@/lib/onedrive.server");
          return await onedrive(request, await request.json().catch(() => ({})));
        } catch (e) {
          console.error(e);
          return api.respuesta({ ok: false, error: "interno" }, 500);
        }
      },
    },
  },
});
