# ABash

ABash is a lightweight, memory-oriented, Bash-only Linux CLI AI assistant powered by Cloudflare Workers AI.

## Architecture

```mermaid
flowchart TD
    UI["CLI / Ink TUI"] --> Agent["Agent Runtime Loop"]
    Agent --> Profiler["System Profiler"]
    Agent --> Memory["SQLite FTS5 + Local Vector RAG"]
    Agent --> Compactor["Context Compactor"]
    Agent --> Skills["Lazy Skills Loader"]
    Agent --> Provider["Cloudflare Workers AI (Free-Tier Guarded)"]
    Agent --> Security["Bash AST & Capability Policy"]
    Security -->|Approved| Executor["Bash-Only Executor"]
    Security -->|Privileged| Privilege["sudo / pkexec Helper"]
```

## Quick Start

1. Configure Cloudflare credentials (stored in `gnome-keyring` or `0600` config):
   ```bash
   abash auth
   ```
   Or export environment variables:
   ```bash
   export CLOUDFLARE_ACCOUNT_ID="your_account_id"
   export CLOUDFLARE_API_TOKEN="your_api_token"
   ```
2. Verify setup:
   ```bash
   abash doctor
   ```

## Friendly Commands

| Command | Description |
| :--- | :--- |
| `abash` | Launch interactive Ink TUI |
| `abash start` | Start or resume the latest session |
| `abash stop` | Gracefully stop an active ABash process |
| `abash status` | Show runtime status, OS profile, and Neuron quota |
| `abash -p "<prompt>"` | Run a single prompt in headless mode |
| `abash resume [id]` | Resume a previous session |
| `abash sessions` | List, search, fork, delete, or export sessions |
| `abash memory` | List, search, delete, or export local memories |
| `abash permissions` | Inspect or reset capability permission rules |
| `abash settings` | View or change theme and model settings |
| `abash skills` | List built-in and user skills |
| `abash models` | List available Cloudflare Workers AI text models |

## Interactive TUI Shortcuts and Slash Commands

- `/permissions`, `/memory`, `/sessions`, `/settings`, `/model`, `/skills`
- `/compact`, `/clear`, `/usage`, `/theme`, `/help`, `/exit`
- `Ctrl+O`: Expand/collapse command output
- `Ctrl+C`: Cancel active request or exit
