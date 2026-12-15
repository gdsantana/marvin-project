import json
import os
import sys
from datetime import datetime
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import NAMESPACE_URL, uuid5
from zoneinfo import ZoneInfo


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def run():
    origin = os.environ["MARVIN_PLUGGY_ORIGIN"].rstrip("/")
    url = urlsplit(origin)
    if url.scheme != "https" or not url.hostname or url.username or url.path or url.query or url.fragment:
        raise ValueError("Origem Pluggy do Marvin inválida")

    token_file = Path(os.environ["MARVIN_PLUGGY_SYNC_TOKEN_FILE"])
    if token_file.stat().st_mode & 0o077:
        raise ValueError("Permissão do arquivo de credencial inválida")
    token = token_file.read_text().strip()
    if len(token) < 32 or any(character.isspace() for character in token):
        raise ValueError("Credencial de sincronização inválida")

    endpoint = origin + "/api/v1/pluggy/sync"
    day = datetime.now(ZoneInfo("America/Sao_Paulo")).date()
    request_id = str(uuid5(NAMESPACE_URL, f"{endpoint}/{day}"))
    request = Request(endpoint, json.dumps({"requestId": request_id}).encode(), {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }, method="POST")

    with build_opener(NoRedirect()).open(request, timeout=135) as response:
        content = response.read(4097)
    if len(content) > 4096:
        raise ValueError("Resposta excede o limite")
    payload = json.loads(content)
    data = payload.get("data") if isinstance(payload, dict) else None
    if payload.get("ok") is not True or not isinstance(data, dict):
        raise ValueError("Resposta inválida")
    status = data.get("status")
    pending = data.get("pending")
    if status not in {"succeeded", "partial", "paused", "in_progress"} or type(pending) is not int or pending < 0:
        raise ValueError("Não foi possível concluir a conferência")
    if status == "partial":
        print("Conferência parcial. Consulte o status da Pluggy no Marvin.", file=sys.stderr)
    print(json.dumps({"wakeAgent": pending > 0 and status in {"succeeded", "partial"}}))


if __name__ == "__main__":
    try:
        run()
    except HTTPError as error:
        print(f"Conferência Pluggy recusada pelo Marvin (HTTP {error.code}).", file=sys.stderr)
        sys.exit(1)
    except (KeyError, OSError, ValueError, TypeError, AttributeError):
        print("Conferência Pluggy indisponível. Confira o status e a configuração do job.", file=sys.stderr)
        sys.exit(1)
