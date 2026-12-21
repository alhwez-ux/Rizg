"""Run the local ingest listener: python -m app.local_bridge"""

from __future__ import annotations

import uvicorn

from app.services.local_bridge import LOCAL_BRIDGE_HOST, LOCAL_BRIDGE_PORT


def main() -> None:
    uvicorn.run(
        "app.local_bridge_app:app",
        host=LOCAL_BRIDGE_HOST,
        port=LOCAL_BRIDGE_PORT,
        log_level="info",
    )


if __name__ == "__main__":
    main()
