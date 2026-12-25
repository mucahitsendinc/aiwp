# Security / Güvenlik

Please report vulnerabilities privately via **GitHub → Security → Report a vulnerability** (not public issues).
Güvenlik açıklarını herkese açık issue yerine **GitHub → Security → Report a vulnerability** ile gizlice bildir.

Notes / Notlar:
- AIWP stores messages and settings locally (`com.aiwp.app` app‑data folder). API keys are stored in the local settings database; treat that folder as sensitive.
- The optional MCP server listens only on `127.0.0.1`, requires a bearer token and rejects browser requests (Origin header).
- AIWP is an unofficial WhatsApp client; using it may violate WhatsApp's Terms of Service.
