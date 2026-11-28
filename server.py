import json
import os
import threading
import uuid
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


ROOT = Path(__file__).resolve().parent
DATA_FILE = ROOT / "data.json"
DATA_LOCK = threading.Lock()


class AutoproHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def send_json(self, status, payload):
        content = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        if self.path == "/api/data":
            try:
                with DATA_LOCK:
                    data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
                self.send_json(200, data)
            except (OSError, json.JSONDecodeError) as error:
                print(f"No se pudo leer data.json: {error}")
                self.send_json(500, {"error": "No se pudo leer data.json."})
            return
        super().do_GET()

    def do_POST(self):
        if self.path != "/api/registros":
            self.send_json(404, {"error": "Ruta no encontrada."})
            return

        try:
            body_length = int(self.headers.get("Content-Length", "0"))
            if body_length <= 0 or body_length > 10_000:
                self.send_json(400, {"error": "El cuerpo de la solicitud está vacío o excede el tamaño permitido."})
                return
            registration = json.loads(self.rfile.read(body_length))
        except (ValueError, json.JSONDecodeError):
            self.send_json(400, {"error": "El cuerpo JSON está vacío o no es válido."})
            return

        if not isinstance(registration, dict):
            self.send_json(400, {"error": "El registro debe ser un objeto JSON."})
            return

        nombre = registration.get("nombre")
        telefono = registration.get("telefono")
        servicio = registration.get("servicio")
        if not all(isinstance(value, str) and value.strip() for value in (nombre, telefono, servicio)):
            self.send_json(400, {"error": "Nombre, teléfono y servicio son obligatorios."})
            return

        registro_guardado = {
            "id": str(uuid.uuid4()),
            "nombre": nombre.strip(),
            "telefono": telefono.strip(),
            "servicio": servicio.strip(),
            "fechaAgendamiento": datetime.now(timezone.utc).isoformat()
        }

        try:
            with DATA_LOCK:
                data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
                if not isinstance(data.get("registros"), list):
                    data["registros"] = []
                data["registros"].append(registro_guardado)
                DATA_FILE.write_text(
                    json.dumps(data, ensure_ascii=False, indent=2) + "\n",
                    encoding="utf-8"
                )
            self.send_json(201, {"registro": registro_guardado})
        except (OSError, json.JSONDecodeError) as error:
            print(f"No se pudo actualizar data.json: {error}")
            self.send_json(500, {"error": "No se pudo guardar el registro en data.json."})


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "3000"))
    server = ThreadingHTTPServer(("127.0.0.1", port), AutoproHandler)
    print(f"Autopro disponible en http://localhost:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor detenido.")
    finally:
        server.server_close()
