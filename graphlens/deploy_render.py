"""Create (or find) the GraphLens API service on Render's free plan via the REST API.

    RENDER_API_KEY=... GEMINI_API_KEY=... python graphlens/deploy_render.py

Keys are read from the environment and sent only to api.render.com. Optional:
GROQ_API_KEY, LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY are passed through when set.
"""
import json
import os
import sys
import urllib.error
import urllib.request

API = "https://api.render.com/v1"
NAME = "graphlens-api"
REPO = "https://github.com/prafulla2121/graphlens"


def call(method: str, path: str, body: dict | None = None):
    req = urllib.request.Request(
        API + path,
        data=json.dumps(body).encode() if body is not None else None,
        method=method,
        headers={
            "Authorization": "Bearer " + os.environ["RENDER_API_KEY"],
            "Accept": "application/json",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        sys.exit(f"{method} {path}: HTTP {e.code} {e.read().decode()[:500]}")


def main() -> None:
    for s in call("GET", f"/services?name={NAME}&limit=20"):
        svc = s["service"]
        print("exists:", svc["id"], svc["serviceDetails"].get("url"))
        return
    owner = call("GET", "/owners?limit=1")[0]["owner"]["id"]
    env = [
        {"key": "GEMINI_API_KEY", "value": os.environ["GEMINI_API_KEY"]},
        {"key": "LIGHTRAG_API_KEY", "generateValue": True},
        {"key": "TOKEN_SECRET", "generateValue": True},
        {"key": "CORS_ORIGINS", "value": "https://graphlens-prafulla.vercel.app,http://localhost:5173"},
        {"key": "GRAPHLENS_DAILY_CAP", "value": "20"},
        {"key": "LANGFUSE_HOST", "value": os.getenv("LANGFUSE_HOST") or "https://cloud.langfuse.com"},
    ]
    env += [{"key": k, "value": os.environ[k]}
            for k in ("GROQ_API_KEY", "LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY") if os.getenv(k)]
    svc = call("POST", "/services", {
        "type": "web_service",
        "name": NAME,
        "ownerId": owner,
        "repo": REPO,
        "branch": "main",
        "autoDeploy": "yes",
        "envVars": env,
        "serviceDetails": {
            "runtime": "docker",
            "plan": "free",
            "region": "singapore",
            "healthCheckPath": "/health",
            "envSpecificDetails": {"dockerfilePath": "./Dockerfile.graphlens", "dockerContext": "."},
        },
    })["service"]
    print("created:", svc["id"], svc["serviceDetails"].get("url"))


if __name__ == "__main__":
    main()
