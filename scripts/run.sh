#!/bin/sh
# Start the Tarkib server (static app + /api/read-label).
# Needs: LLM_API_URL, LLM_API_KEY, LLM_MODEL (optional LLM_EXTRA_HEADERS) in the environment, or in a .env file at the repo root.
# Optional: PORT (default 8795), HOST (default 127.0.0.1), TARKIB_ROOT, TARKIB_LOG.
set -e
cd "$(dirname "$0")/.."
if [ -f .env ]; then
  set -a
  . ./.env
  set +a
fi
exec python3 -I server/serve.py
